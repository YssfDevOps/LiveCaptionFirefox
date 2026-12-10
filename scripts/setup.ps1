# Prepara el motor: intérprete propio, dependencias fijadas y modelos verificados.
# Es el único componente del proyecto que descarga algo.
param([switch]$LargeV3)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$engine = Join-Path $root 'engine'
$manifest = Get-Content (Join-Path $root 'third-party.json') -Raw -Encoding UTF8 | ConvertFrom-Json

if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
    Write-Host 'Falta uv. Instálalo con: winget install astral-sh.uv'
    exit 1
}

$version = $manifest.python.version
$python = Join-Path $engine "runtime\cpython-$version-windows-x86_64-none\python.exe"
if (-not (Test-Path $python)) {
    uv python install $version --install-dir (Join-Path $engine 'runtime') --no-bin --no-registry
    if ($LASTEXITCODE -ne 0) { exit 1 }
}
uv sync --locked --project $engine --python $python
if ($LASTEXITCODE -ne 0) { exit 1 }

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
Write-Host 'Motor preparado.'
