<#
.SYNOPSIS
    Registers or removes a Windows Scheduled Task to auto-start Melodify at user logon.
.DESCRIPTION
    Creates (or with -Uninstall removes) the 'MelodifyWorker' scheduled task for
    the current Windows user (AtLogOn) running scripts\start-server.ps1 -RestartOnCrash.
    Safe by default: prints the exact Register-ScheduledTask and schtasks commands
    without modifying the system unless -Apply is passed.
#>
[CmdletBinding()]
param(
    [string]$TaskName = "MelodifyWorker",
    [switch]$WithTailscaleFunnel,
    [switch]$AllowSleep,
    [switch]$Uninstall,
    [switch]$DryRun,
    [switch]$Apply
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$startScript = Join-Path $PSScriptRoot "start-server.ps1"
if (-not (Test-Path $startScript)) {
    throw "Cannot find $startScript"
}

$currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name

$scriptFlags = @("-RestartOnCrash")
if ($WithTailscaleFunnel) {
    $scriptFlags += "-WithTailscaleFunnel"
}
if ($AllowSleep) {
    $scriptFlags += "-AllowSleep"
}
$joinedScriptFlags = $scriptFlags -join " "
$taskArguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$startScript`" $joinedScriptFlags"
$psExe = "powershell.exe"

if ($Uninstall) {
    $psCmdPreview = "Unregister-ScheduledTask -TaskName `"$TaskName`" -Confirm:`$false"
    $schtasksPreview = "schtasks.exe /Delete /TN `"$TaskName`" /F"

    if ($DryRun -or (-not $Apply)) {
        Write-Host "[DryRun] No changes made. Commands to remove scheduled task '$TaskName':" -ForegroundColor Yellow
        Write-Host "  PowerShell: $psCmdPreview" -ForegroundColor Cyan
        Write-Host "  schtasks  : $schtasksPreview" -ForegroundColor DarkGray
        if (-not $DryRun) {
            Write-Host "Pass -Apply to actually remove the task." -ForegroundColor Yellow
        }
        exit 0
    }

    $existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($null -eq $existing) {
        Write-Host "Scheduled task '$TaskName' does not exist." -ForegroundColor DarkGray
        exit 0
    }
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "Removed scheduled task '$TaskName'." -ForegroundColor Green
    exit 0
}

$psPreviewLines = @(
    "`$action = New-ScheduledTaskAction -Execute `"$psExe`" -Argument '$taskArguments' -WorkingDirectory `"$repoRoot`"",
    "`$trigger = New-ScheduledTaskTrigger -AtLogOn -User `"$currentUser`"",
    "`$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)",
    "`$principal = New-ScheduledTaskPrincipal -UserId `"$currentUser`" -LogonType Interactive -RunLevel Limited",
    "Register-ScheduledTask -TaskName `"$TaskName`" -Action `$action -Trigger `$trigger -Settings `$settings -Principal `$principal -Force"
)
$schtasksCreatePreview = "schtasks.exe /Create /TN `"$TaskName`" /SC ONLOGON /TR `"`"$psExe`" $taskArguments`" /F"

if ($DryRun -or (-not $Apply)) {
    Write-Host "[DryRun] No changes made. Scheduled task configuration for '$TaskName':" -ForegroundColor Yellow
    Write-Host "  User      : $currentUser"
    Write-Host "  Trigger   : AtLogOn"
    Write-Host "  Execute   : $psExe"
    Write-Host "  Arguments : $taskArguments"
    Write-Host "  WorkDir   : $repoRoot"
    Write-Host ""
    Write-Host "Equivalent PowerShell commands:" -ForegroundColor Cyan
    foreach ($line in $psPreviewLines) {
        Write-Host "  $line" -ForegroundColor Cyan
    }
    Write-Host ""
    Write-Host "Equivalent schtasks command:" -ForegroundColor DarkGray
    Write-Host "  $schtasksCreatePreview" -ForegroundColor DarkGray
    if (-not $DryRun) {
        Write-Host ""
        Write-Host "Pass -Apply to register this scheduled task, or -Uninstall -Apply to remove it." -ForegroundColor Yellow
    }
    exit 0
}

$action = New-ScheduledTaskAction -Execute $psExe -Argument $taskArguments -WorkingDirectory $repoRoot
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $currentUser
$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId $currentUser -LogonType Interactive -RunLevel Limited

Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $action `
    -Trigger $trigger `
    -Settings $settings `
    -Principal $principal `
    -Description "Auto-start Melodify worker API server on user logon" `
    -Force | Out-Null

Write-Host "Registered scheduled task '$TaskName' for $currentUser (AtLogOn)." -ForegroundColor Green
Write-Host "Logs will be written to: $(Join-Path $repoRoot '.data\server.log')"
Write-Host "To remove later: .\scripts\install-autostart.ps1 -Uninstall -Apply"
