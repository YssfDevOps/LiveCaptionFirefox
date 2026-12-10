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
    Write-Host 'Motor desinstalado. Quita también el add-on en Firefox (about:addons).'
    exit 0
}

$manifest = Get-Content (Join-Path $root 'third-party.json') -Raw -Encoding UTF8 | ConvertFrom-Json

if (-not (Get-Command nvidia-smi -ErrorAction SilentlyContinue)) {
    Write-Host 'No se encuentra una tarjeta NVIDIA con su driver. El motor la necesita.' -ForegroundColor Yellow
    exit 1
}

if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
    Write-Host 'Falta uv, el instalador de Python que usa el motor.'
    $answer = Read-Host '¿Instalarlo ahora con winget? (s/n)'
    if ($answer -notmatch '^[sS]') { exit 1 }
    winget install --id astral-sh.uv --exact --accept-source-agreements --accept-package-agreements
    if ($LASTEXITCODE -ne 0) { exit 1 }
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'User') + ';' + $env:Path
}

Write-Step 'Python propio del motor'
$version = $manifest.python.version
$python = Join-Path $engine "runtime\cpython-$version-windows-x86_64-none\python.exe"
if (-not (Test-Path $python)) {
    uv python install $version --install-dir (Join-Path $engine 'runtime') --no-bin --no-registry
    if ($LASTEXITCODE -ne 0) { exit 1 }
}

Write-Step 'Librerías (unos 1,5 GB la primera vez)'
uv sync --locked --project $engine --python $python
if ($LASTEXITCODE -ne 0) { exit 1 }

Write-Step 'Modelo de transcripción (1,6 GB la primera vez)'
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
        Write-Host "Descargando $($model.name)/$($file.Name)"
        curl.exe --fail --location --silent --show-error --output $partial "$($model.source)/resolve/$($model.revision)/$($file.Name)"
        if ($LASTEXITCODE -ne 0) { exit 1 }
        if ((Get-FileHash $partial -Algorithm SHA256).Hash -ne $file.Value) {
            Remove-Item $partial -Force
            Write-Host "El SHA-256 de $($file.Name) no coincide. Archivo borrado."
            exit 1
        }
        Move-Item $partial $target
    }
}

Write-Step 'Registro en Firefox'
# Firefox solo arranca programas registrados aquí, y solo para el add-on que el registro permite.
New-Item -Path $registry -Force | Out-Null
Set-Item -Path $registry -Value (Join-Path $engine 'live_captions.json')

Write-Step 'Primera carga del modelo (puede tardar unos minutos solo esta vez)'
# Windows revisa cada librería nueva la primera vez; mejor ahora que al ver el primer vídeo.
$env:PYTHONUTF8 = '1'
& (Join-Path $engine '.venv\Scripts\python.exe') -c "import sys; sys.path.insert(0, r'$engine'); from livecaptions.transcriber import Transcriber; Transcriber('large-v3-turbo')"
if ($LASTEXITCODE -ne 0) {
    Write-Host 'El modelo no se pudo cargar en la tarjeta gráfica.' -ForegroundColor Yellow
    exit 1
}

Write-Host "`nMotor instalado. Instala el add-on en Firefox y activa los subtítulos en la pestaña del vídeo." -ForegroundColor Green
