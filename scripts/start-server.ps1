<#
.SYNOPSIS
    Starts the Melodify FastAPI server continuously on a Windows home PC.
.DESCRIPTION
    Runs worker\.venv\Scripts\python.exe -m melodify.server, prevents Windows sleep
    via SetThreadExecutionState (unless -AllowSleep is set), logs timestamped
    stdout/stderr to .data\server.log, optionally enables Tailscale Funnel, and
    restarts with backoff on crash when -RestartOnCrash is specified.
#>
[CmdletBinding()]
param(
    [switch]$AllowSleep,
    [switch]$RestartOnCrash,
    [switch]$WithTailscaleFunnel,
    [int]$Port = 0
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$venvPython = Join-Path $repoRoot "worker\.venv\Scripts\python.exe"
$dataDir = Join-Path $repoRoot ".data"
$logFile = Join-Path $dataDir "server.log"

if (-not (Test-Path $venvPython)) {
    Write-Host "[ERROR] Python virtual environment not found at $venvPython" -ForegroundColor Red
    Write-Host "Run .\scripts\setup-home-pc.ps1 first." -ForegroundColor Yellow
    exit 1
}

if (-not (Test-Path $dataDir)) {
    New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
}

function Write-ServerLog {
    param([string]$Message)
    $stamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    $line = "[$stamp] $Message"
    Write-Host $line
    Add-Content -Path $logFile -Value $line -Encoding UTF8
}

$targetPort = 8000
if ($Port -gt 0) {
    $targetPort = $Port
    $env:MELODIFY_PORT = "$Port"
} elseif (-not [string]::IsNullOrWhiteSpace($env:MELODIFY_PORT)) {
    $parsedPort = 0
    if ([int]::TryParse($env:MELODIFY_PORT, [ref]$parsedPort) -and $parsedPort -gt 0) {
        $targetPort = $parsedPort
    }
}

if ($WithTailscaleFunnel) {
    $tsCmd = Get-Command tailscale -ErrorAction SilentlyContinue
    if ($null -eq $tsCmd) {
        Write-ServerLog "[WARN] Tailscale CLI not found in PATH; skipping Tailscale Funnel setup."
    } else {
        $prevErrPref = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        $tsStatus = & $tsCmd.Source status 2>&1
        $tsStatusExit = $LASTEXITCODE
        $ErrorActionPreference = $prevErrPref

        if ($tsStatusExit -ne 0) {
            Write-ServerLog "[WARN] 'tailscale status' returned exit code $tsStatusExit. Ensure Tailscale is logged in before starting Funnel."
        } else {
            Write-ServerLog "Tailscale connected. Running: tailscale funnel --bg $targetPort"
            $prevErrPref = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            $funnelOut = & $tsCmd.Source funnel --bg $targetPort 2>&1
            $funnelExit = $LASTEXITCODE
            $ErrorActionPreference = $prevErrPref
            foreach ($line in $funnelOut) {
                Write-ServerLog "[tailscale] $($line.ToString())"
            }
            if ($funnelExit -ne 0) {
                Write-ServerLog "[WARN] 'tailscale funnel --bg $targetPort' exited with code $funnelExit (check Tailscale Funnel ACLs)."
            }
        }
    }
}

$sleepDisabled = $false
if (-not $AllowSleep) {
    if (-not ("MelodifyPower" -as [type])) {
        Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class MelodifyPower {
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern uint SetThreadExecutionState(uint esFlags);

    public const uint ES_CONTINUOUS = 0x80000000;
    public const uint ES_SYSTEM_REQUIRED = 0x00000001;
}
"@
    }
    $state = [MelodifyPower]::SetThreadExecutionState(
        [uint32]([MelodifyPower]::ES_CONTINUOUS -bor [MelodifyPower]::ES_SYSTEM_REQUIRED)
    )
    if ($state -ne 0) {
        $sleepDisabled = $true
        Write-ServerLog "Windows sleep prevention enabled (ES_CONTINUOUS | ES_SYSTEM_REQUIRED)."
    } else {
        Write-ServerLog "[WARN] Failed to set SetThreadExecutionState; Windows may still sleep."
    }
} else {
    Write-ServerLog "Sleep prevention opted out (-AllowSleep)."
}

$backoffSeconds = 2
$maxBackoffSeconds = 30
$exitCode = 0

Push-Location $repoRoot
try {
    while ($true) {
        $startedAt = Get-Date
        Write-ServerLog "Starting Melodify server on port $targetPort (log: $logFile)..."

        $prevErrPref = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        & $venvPython -u -m melodify.server 2>&1 | ForEach-Object {
            $text = if ($null -ne $_) { $_.ToString() } else { "" }
            $stamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
            $formatted = "[$stamp] $text"
            Write-Host $formatted
            Add-Content -Path $logFile -Value $formatted -Encoding UTF8
        }
        $exitCode = $LASTEXITCODE
        $ErrorActionPreference = $prevErrPref

        $ranSeconds = ((Get-Date) - $startedAt).TotalSeconds
        Write-ServerLog "Melodify server exited with code $exitCode after $([math]::Round($ranSeconds, 1))s."

        if (-not $RestartOnCrash -or $exitCode -eq 0) {
            break
        }

        if ($ranSeconds -ge 60) {
            $backoffSeconds = 2
        }
        Write-ServerLog "Restarting in ${backoffSeconds}s (-RestartOnCrash)..."
        Start-Sleep -Seconds $backoffSeconds
        $backoffSeconds = [math]::Min($backoffSeconds * 2, $maxBackoffSeconds)
    }
} finally {
    Pop-Location
    if ($sleepDisabled) {
        [MelodifyPower]::SetThreadExecutionState([uint32][MelodifyPower]::ES_CONTINUOUS) | Out-Null
        Write-ServerLog "Restored normal Windows sleep policy."
    }
}

exit $exitCode
