<#
.SYNOPSIS
    One-command setup for running the Melodify worker on a Windows home PC (NVIDIA GPU or CPU fallback).
.DESCRIPTION
    Checks Python 3.11, ffmpeg, and optional Node.js/npm; creates worker\.venv;
    installs melodify[dev,gpu], basic-pitch==0.4.0 (--no-deps), PyTorch (CUDA or CPU),
    and melodify[sep]; initializes worker\.env from .env.example if missing;
    runs check_gpu.py and an optional 30-second Demucs separation benchmark;
    and prints Thai next steps for Tailscale Funnel + config.json.
#>
[CmdletBinding()]
param(
    [string]$CudaIndexUrl = "https://download.pytorch.org/whl/cu124",
    [string]$TorchVersion = "2.6.0",
    [switch]$SkipWebBuild,
    [switch]$RunBenchmark = $true,
    [switch]$SkipBenchmark
)

$ErrorActionPreference = "Stop"

function Write-Step {
    param([string]$Message)
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Write-Warn {
    param([string]$Message)
    Write-Host "[WARN] $Message" -ForegroundColor Yellow
}

function Resolve-Python311 {
    $pyLauncher = Get-Command py -ErrorAction SilentlyContinue
    if ($null -ne $pyLauncher) {
        & py -3.11 -c "import sys; raise SystemExit(0 if sys.version_info[:2] == (3, 11) else 1)" *> $null
        if ($LASTEXITCODE -eq 0) {
            return @{
                Exe = $pyLauncher.Source
                PrefixArgs = @("-3.11")
                Display = "py -3.11"
            }
        }
    }

    $pythonCmd = Get-Command python -ErrorAction SilentlyContinue
    if ($null -ne $pythonCmd) {
        & python -c "import sys; raise SystemExit(0 if sys.version_info[:2] == (3, 11) else 1)" *> $null
        if ($LASTEXITCODE -eq 0) {
            return @{
                Exe = $pythonCmd.Source
                PrefixArgs = @()
                Display = $pythonCmd.Source
            }
        }
    }

    return $null
}

function Invoke-Checked {
    param(
        [string]$Exe,
        [string[]]$Arguments,
        [string]$FailureMessage
    )
    & $Exe @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$FailureMessage (exit code: $LASTEXITCODE)"
    }
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$workerDir = Join-Path $repoRoot "worker"
$venvDir = Join-Path $workerDir ".venv"
$venvPython = Join-Path $venvDir "Scripts\python.exe"

if (-not (Test-Path (Join-Path $workerDir "pyproject.toml"))) {
    throw "Cannot find worker\pyproject.toml under $repoRoot"
}

Write-Step "1/8 Checking prerequisites (Python 3.11, ffmpeg, optional Node.js/npm)"

$pyInfo = Resolve-Python311
if ($null -eq $pyInfo) {
    Write-Host "[ERROR] Python 3.11 not found." -ForegroundColor Red
    Write-Host "Install Python 3.11 first:" -ForegroundColor Yellow
    Write-Host "  winget install Python.Python.3.11"
    Write-Host "Then reopen PowerShell and run this script again."
    exit 1
}
Write-Host "Python 3.11: $($pyInfo.Display)"

$ffmpegCmd = Get-Command ffmpeg -ErrorAction SilentlyContinue
if ($null -eq $ffmpegCmd) {
    Write-Warn "ffmpeg not found in PATH."
    Write-Host "Install ffmpeg with:" -ForegroundColor Yellow
    Write-Host "  winget install Gyan.FFmpeg" -ForegroundColor White
    Write-Host "After installing, open a new terminal window so PATH refreshes before starting the server."
} else {
    Write-Host "ffmpeg: $($ffmpegCmd.Source)"
}

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
$npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
if ($null -eq $npmCmd) {
    $npmCmd = Get-Command npm -ErrorAction SilentlyContinue
}
if ($null -eq $nodeCmd -or $null -eq $npmCmd) {
    Write-Host "Node.js/npm: not found (optional if this PC only runs the Python worker API)." -ForegroundColor DarkGray
} else {
    $nodeVer = & $nodeCmd.Source --version 2>$null
    Write-Host "Node.js: $nodeVer ($($npmCmd.Source))"
}

Write-Step "2/8 Creating worker\.venv if missing"
if (-not (Test-Path $venvPython)) {
    $venvArgs = @()
    $venvArgs += $pyInfo.PrefixArgs
    $venvArgs += @("-m", "venv", $venvDir)
    Invoke-Checked -Exe $pyInfo.Exe -Arguments $venvArgs -FailureMessage "Failed to create virtual environment at $venvDir"
    Write-Host "Created $venvDir"
} else {
    Write-Host "Using existing virtual environment: $venvDir"
}

Write-Step "3/8 Installing worker dependencies and basic-pitch"
Push-Location $workerDir
try {
    Invoke-Checked -Exe $venvPython -Arguments @("-m", "pip", "install", "--upgrade", "pip") -FailureMessage "Failed to upgrade pip"
    Invoke-Checked -Exe $venvPython -Arguments @("-m", "pip", "install", "-e", ".[dev,gpu]") -FailureMessage "Failed to install worker [dev,gpu]"
    Invoke-Checked -Exe $venvPython -Arguments @("-m", "pip", "install", "--no-deps", "basic-pitch==0.4.0") -FailureMessage "Failed to install basic-pitch==0.4.0"

    Write-Step "4/8 Detecting NVIDIA GPU and installing PyTorch + Demucs [sep]"
    $hasNvidiaGpu = $false
    $gpuSummary = ""
    $nvidiaSmi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
    if ($null -ne $nvidiaSmi) {
        $prevErrPref = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        $smiOut = & $nvidiaSmi.Source --query-gpu=name,memory.total --format=csv,noheader 2>$null
        $smiExit = $LASTEXITCODE
        $ErrorActionPreference = $prevErrPref
        if ($smiExit -eq 0 -and -not [string]::IsNullOrWhiteSpace(($smiOut -join ""))) {
            $hasNvidiaGpu = $true
            $gpuSummary = ($smiOut -join "; ").Trim()
        }
    }

    if ($hasNvidiaGpu) {
        Write-Host "NVIDIA GPU detected: $gpuSummary" -ForegroundColor Green
        Write-Host "Installing PyTorch + torchaudio CUDA wheel from: $CudaIndexUrl"
        Write-Host "(Note: default cu124 + 2.6.0 fits RTX 30/40 series reliably; for newer GPUs pass -CudaIndexUrl https://download.pytorch.org/whl/cu130 -TorchVersion 2.11.0)" -ForegroundColor DarkGray
        if (-not [string]::IsNullOrWhiteSpace($TorchVersion)) {
            $torchArgs = @("-m", "pip", "install", "torch==$TorchVersion", "torchaudio==$TorchVersion", "--index-url", $CudaIndexUrl)
        } else {
            $torchArgs = @("-m", "pip", "install", "torch", "torchaudio", "--index-url", $CudaIndexUrl)
        }
        Invoke-Checked -Exe $venvPython -Arguments $torchArgs -FailureMessage "Failed to install CUDA PyTorch + torchaudio"
    } else {
        Write-Warn "No NVIDIA GPU detected via nvidia-smi. Installing CPU PyTorch + torchaudio."
        if (-not [string]::IsNullOrWhiteSpace($TorchVersion)) {
            $cpuArgs = @("-m", "pip", "install", "torch==$TorchVersion", "torchaudio==$TorchVersion", "--index-url", "https://download.pytorch.org/whl/cpu")
        } else {
            $cpuArgs = @("-m", "pip", "install", "torch", "torchaudio", "--index-url", "https://download.pytorch.org/whl/cpu")
        }
        Invoke-Checked -Exe $venvPython -Arguments $cpuArgs -FailureMessage "Failed to install CPU PyTorch + torchaudio"
    }

    Invoke-Checked -Exe $venvPython -Arguments @("-m", "pip", "install", "-e", ".[sep]") -FailureMessage "Failed to install worker [sep]"
} finally {
    Pop-Location
}

Write-Step "5/8 Building web frontend (if Node.js/npm is installed)"
$webDir = Join-Path $repoRoot "web"
if ($SkipWebBuild) {
    Write-Host "Web build skipped (-SkipWebBuild)." -ForegroundColor DarkGray
} elseif ($null -ne $nodeCmd -and $null -ne $npmCmd -and (Test-Path (Join-Path $webDir "package.json"))) {
    Push-Location $webDir
    try {
        Invoke-Checked -Exe $npmCmd.Source -Arguments @("install") -FailureMessage "Failed to install web dependencies"
        Invoke-Checked -Exe $npmCmd.Source -Arguments @("run", "build") -FailureMessage "Failed to build web frontend"
    } finally {
        Pop-Location
    }
} else {
    Write-Host "Skipping web build (Node.js/npm not found; prebuilt web\dist can still be used if present)." -ForegroundColor DarkGray
}

Write-Step "5b/8 Installing React Native app (app\) dependencies and app\.env.local"
$appDir = Join-Path $repoRoot "app"
$appClientId = ""
$appEnvProd = Join-Path $appDir ".env.production"
if (Test-Path $appEnvProd) {
    $line = Get-Content $appEnvProd | Where-Object { $_ -match '^EXPO_PUBLIC_MELODIFY_GOOGLE_CLIENT_ID=' } | Select-Object -First 1
    if ($line) { $appClientId = ($line -split '=', 2)[1].Trim() }
}
if ($SkipWebBuild) {
    Write-Host "App install skipped (-SkipWebBuild)." -ForegroundColor DarkGray
} elseif ($null -ne $nodeCmd -and $null -ne $npmCmd -and (Test-Path (Join-Path $appDir "package.json"))) {
    Push-Location $appDir
    try {
        Invoke-Checked -Exe $npmCmd.Source -Arguments @("ci") -FailureMessage "Failed to install app dependencies (npm ci)"
    } finally {
        Pop-Location
    }
} else {
    Write-Host "Skipping app install (Node.js/npm not found)." -ForegroundColor DarkGray
}
$appEnvLocal = Join-Path $appDir ".env.local"
if (Test-Path $appEnvLocal) {
    Write-Host "Preserving existing app\.env.local."
} elseif (Test-Path (Join-Path $appDir "package.json")) {
    # localhost (not 127.0.0.1): the worker session cookie is SameSite=Lax, so the API
    # must be same-site with the Expo web page at http://localhost:8081.
    $appEnvLines = @(
        "EXPO_PUBLIC_MELODIFY_API_BASE=http://localhost:8000",
        "EXPO_PUBLIC_MELODIFY_GOOGLE_CLIENT_ID=$appClientId"
    )
    [System.IO.File]::WriteAllLines($appEnvLocal, [string[]]$appEnvLines, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "Created app\.env.local (API http://localhost:8000)" -ForegroundColor Green
}

function Set-EnvValueIfBlank {
    param([string]$Path, [string]$Key, [string]$Value)
    $lines = @(Get-Content $Path)
    $idx = -1
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match "^$Key=") { $idx = $i; break }
    }
    if ($idx -ge 0) {
        $current = ($lines[$idx] -split '=', 2)[1].Trim()
        if ($current -and $current -notmatch '^your-') { return }
        $lines[$idx] = "$Key=$Value"
    } else {
        $lines += "$Key=$Value"
    }
    [System.IO.File]::WriteAllLines($Path, [string[]]$lines, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "  set $Key in worker\.env"
}

Write-Step "6/8 Checking worker\.env"
$envExample = Join-Path $workerDir ".env.example"
$envFile = Join-Path $workerDir ".env"
if (Test-Path $envFile) {
    Write-Host "Preserving existing worker\.env (never overwriting secrets)."
} elseif (Test-Path $envExample) {
    Copy-Item -Path $envExample -Destination $envFile
    Write-Host "Created worker\.env from worker\.env.example" -ForegroundColor Green
} else {
    Write-Warn "worker\.env.example not found; skipping .env initialization."
}
if (Test-Path $envFile) {
    # Only fills blank/placeholder values; real values you already set are kept.
    if ($appClientId) { Set-EnvValueIfBlank -Path $envFile -Key "MELODIFY_GOOGLE_CLIENT_ID" -Value $appClientId }
    Set-EnvValueIfBlank -Path $envFile -Key "MELODIFY_CORS_ORIGINS" -Value "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8081,http://127.0.0.1:8081"
    $devLogin = Get-Content $envFile | Where-Object { $_ -match '^MELODIFY_DEV_LOGIN_EMAIL=\S' }
    if ($devLogin) {
        Write-Warn "worker\.env still sets MELODIFY_DEV_LOGIN_EMAIL (test account). Clear it to use real Google Sign-In only."
    }
    $domain = Get-Content $envFile | Where-Object { $_ -match '^MELODIFY_ALLOWED_DOMAIN=' } | Select-Object -First 1
    if ($domain) { Write-Host "  $domain  (ใช้ * ถ้าจะล็อกอินด้วย Gmail ส่วนตัว)" }
}

Write-Step "7/8 Verifying ONNX Runtime & PyTorch GPU providers"
$checkGpuScript = Join-Path $workerDir "scripts\check_gpu.py"
if (Test-Path $checkGpuScript) {
    & $venvPython $checkGpuScript
    if ($LASTEXITCODE -ne 0) {
        Write-Warn "check_gpu.py exited with code $LASTEXITCODE"
    }
} else {
    Write-Warn "Missing $checkGpuScript"
}

& $venvPython -c "import torch; print('PyTorch', torch.__version__, 'CUDA available:', torch.cuda.is_available(), torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU')"
if ($LASTEXITCODE -ne 0) {
    Write-Warn "Could not query PyTorch CUDA status."
}

Write-Step "8/8 Demucs 30s synthetic benchmark"
$benchSnippet = "import time, numpy as np, torch; from melodify.separate import demucs_stems; dev = 'cuda' if torch.cuda.is_available() else 'cpu'; rng = np.random.default_rng(0); audio = (rng.standard_normal((2, 44100 * 30)) * 0.05).astype(np.float32); t0 = time.perf_counter(); demucs_stems(audio, 'htdemucs_6s', device=dev); print(f'Demucs htdemucs_6s 30s on {dev}: {time.perf_counter() - t0:.2f}s')"
Write-Host "Manual benchmark command:" -ForegroundColor DarkGray
Write-Host "  `"$venvPython`" -c `"$benchSnippet`"" -ForegroundColor DarkGray

if ($RunBenchmark -and (-not $SkipBenchmark)) {
    Write-Host "Running synthetic 30s WAV Demucs benchmark (first run downloads htdemucs_6s weights)..."
    & $venvPython -c $benchSnippet
    if ($LASTEXITCODE -ne 0) {
        Write-Warn "Demucs benchmark failed or was interrupted (exit code: $LASTEXITCODE). You can re-run the command above later."
    }
} else {
    Write-Host "Benchmark skipped (-SkipBenchmark)." -ForegroundColor DarkGray
}

Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host "ติดตั้งเสร็จแล้ว! ขั้นตอนถัดไป (Next Steps)" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
Write-Host "1. ตรวจไฟล์ worker\.env:"
Write-Host "   - MELODIFY_GOOGLE_CLIENT_ID ต้องตรงกับ app\.env.production (สคริปต์เติมให้แล้วถ้าว่าง)"
Write-Host "   - MELODIFY_ALLOWED_DOMAIN=*  ถ้าจะล็อกอินด้วย Gmail ส่วนตัว"
Write-Host "   - MELODIFY_DEV_LOGIN_EMAIL=  (เว้นว่าง: ใช้ Google จริงเท่านั้น)"
Write-Host "   - MELODIFY_PRIORITY_EMAILS=<อีเมลของคุณ, อีเมลทีมงาน>"
Write-Host "   - MELODIFY_CORS_ORIGINS ต้องมี http://localhost:8081 และ origin ของหน้าเว็บจริง"
Write-Host "   (หากใช้การ์ดจอ 8 GB เช่น RTX 3050 สามารถลองปรับ MELODIFY_WORKERS=2 ได้)"
Write-Host ""
Write-Host "1b. Google Cloud Console > Credentials > OAuth Client (Web) > Authorized JavaScript origins:"
Write-Host "   เพิ่ม http://localhost:8081  (ไม่งั้นปุ่ม Google จะขึ้น origin_mismatch)" -ForegroundColor Cyan
Write-Host "   จากนั้นดับเบิลคลิก start-melodify.bat แล้วเลือก 6 (เปิด API + แอปพร้อมกัน)"
Write-Host ""
Write-Host "2. เปิด Tailscale Funnel ชี้มาที่พอร์ต 8000:"
Write-Host "   tailscale funnel 8000" -ForegroundColor Cyan
Write-Host "   (หรือรันพร้อมเซิร์ฟเวอร์ด้วย .\scripts\start-server.ps1 -WithTailscaleFunnel -RestartOnCrash)"
Write-Host ""
Write-Host "3. คัดลอก URL ที่ได้ เช่น https://<machine>.<tailnet>.ts.net"
Write-Host "   ไปใส่ใน web\dist\config.json (แก้แล้วใช้ได้ทันที ไม่ต้อง rebuild JS!):"
Write-Host '   {"apiBase": "https://<machine>.<tailnet>.ts.net", "googleClientId": "<Client ID>", "feedbackUrl": ""}' -ForegroundColor Cyan
Write-Host "   (ถ้ายังไม่มี web\dist ให้รัน cd web; npm.cmd install; npm.cmd run build หรือแก้ใน web\public\config.json ก่อน build)"
Write-Host ""
Write-Host "4. (ตัวเลือก) ตั้งให้เปิดเซิร์ฟเวอร์อัตโนมัติเมื่อเปิดเครื่อง:"
Write-Host "   .\scripts\install-autostart.ps1 -DryRun"
Write-Host "   .\scripts\install-autostart.ps1 -Apply"
