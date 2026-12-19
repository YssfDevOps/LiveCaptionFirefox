# Instala el motor de subtítulos: intérprete propio, dependencias fijadas, modelo verificado y
# registro en Firefox. Es el único componente del proyecto que descarga algo.
# -Uninstall quita el registro en Firefox y los archivos descargados.
param([switch]$LargeV3, [switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$engine = Join-Path $root 'engine'
$registry = 'HKCU:\Software\Mozilla\NativeMessagingHosts\live_captions'

function Write-Step($text) { Write-Host "`n> $text" -ForegroundColor Cyan }

if ($Uninstall) {
    Remove-Item $registry -Recurse -Force -ErrorAction SilentlyContinue
    foreach ($folder in 'runtime', 'models', '.venv') {
        Remove-Item (Join-Path $engine $folder) -Recurse -Force -ErrorAction SilentlyContinue
    }
    Remove-Item (Join-Path $env:LOCALAPPDATA 'LiveCaptions') -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host 'Engine uninstalled. Also remove the add-on in Firefox (about:addons).'
    exit 0
}

$manifest = Get-Content (Join-Path $root 'third-party.json') -Raw -Encoding UTF8 | ConvertFrom-Json

if (-not (Get-Command nvidia-smi -ErrorAction SilentlyContinue)) {
    Write-Host 'No NVIDIA graphics card with a driver was found. The engine needs one.' -ForegroundColor Yellow
    exit 1
}

if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
    Write-Host 'uv (the Python installer the engine uses) is missing.'
    $answer = Read-Host 'Install it now with winget? (y/n)'
    if ($answer -notmatch '^[yYsS]') { exit 1 }
    winget install --id astral-sh.uv --exact --accept-source-agreements --accept-package-agreements
    if ($LASTEXITCODE -ne 0) { exit 1 }
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'User') + ';' + $env:Path
}

Write-Step "Engine's own Python"
$version = $manifest.python.version
$python = Join-Path $engine "runtime\cpython-$version-windows-x86_64-none\python.exe"
if (-not (Test-Path $python)) {
    uv python install $version --install-dir (Join-Path $engine 'runtime') --no-bin --no-registry
    if ($LASTEXITCODE -ne 0) { exit 1 }
}

Write-Step 'Libraries (about 1.5 GB the first time)'
uv sync --locked --project $engine --python $python
if ($LASTEXITCODE -ne 0) { exit 1 }

Write-Step 'Speech and voice separation models (1.7 GB the first time)'
foreach ($model in $manifest.models) {
    if ($model.optional -and -not $LargeV3) { continue }
    $dir = Join-Path $engine "models\$($model.name)"
    New-Item -ItemType Directory -Force $dir | Out-Null
    foreach ($file in $model.files.PSObject.Properties) {
        $target = Join-Path $dir $file.Name
        if (Test-Path $target) {
            if ((Get-FileHash $target -Algorithm SHA256).Hash -eq $file.Value) { continue }
            Remove-Item $target -Force
        }
        $partial = "$target.partial"
        Write-Host "Downloading $($model.name)/$($file.Name)"
        curl.exe --fail --location --silent --show-error --output $partial "$($model.source)/resolve/$($model.revision)/$($model.folder)$($file.Name)"
        if ($LASTEXITCODE -ne 0) { exit 1 }
        if ((Get-FileHash $partial -Algorithm SHA256).Hash -ne $file.Value) {
            Remove-Item $partial -Force
            Write-Host "SHA-256 of $($file.Name) does not match. File deleted."
            exit 1
        }
        Move-Item $partial $target
    }
}

Write-Step 'Registering with Firefox'
# Firefox solo arranca programas registrados aquí, y solo para el add-on que el registro permite.
New-Item -Path $registry -Force | Out-Null
Set-Item -Path $registry -Value (Join-Path $engine 'live_captions.json')

Write-Step 'First model load (can take a few minutes, only this time)'
# Windows revisa cada librería nueva la primera vez; mejor ahora que al ver el primer vídeo.
$env:PYTHONUTF8 = '1'
& (Join-Path $engine '.venv\Scripts\python.exe') -c "import sys; sys.path.insert(0, r'$engine'); from livecaptions.transcriber import Transcriber; Transcriber('large-v3-turbo'); from livecaptions.separation import Separator; Separator()"
if ($LASTEXITCODE -ne 0) {
    Write-Host 'The model could not be loaded on the graphics card.' -ForegroundColor Yellow
    exit 1
}

Write-Host "`nEngine installed. Now install the add-on in Firefox and switch captions on in a video tab." -ForegroundColor Green
