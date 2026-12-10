# Arranca el motor de subtítulos. -CopyToken copia el token al portapapeles para el add-on.
param([switch]$CopyToken)
$ErrorActionPreference = 'Stop'
$engine = Join-Path (Split-Path -Parent $PSScriptRoot) 'engine'
$python = Join-Path $engine '.venv\Scripts\python.exe'
if (-not (Test-Path $python)) {
    Write-Host 'El motor no está instalado. Ejecuta antes scripts\setup.ps1'
    exit 1
}
$env:PYTHONUTF8 = '1'
if ($CopyToken) {
    & $python -c "import sys; sys.path.insert(0, r'$engine'); from livecaptions.config import load_token; print(load_token(), end='')" | Set-Clipboard
    Write-Host 'Token copiado. Pégalo en las opciones del add-on.'
    exit 0
}
Push-Location $engine
try { & $python -m livecaptions; exit $LASTEXITCODE } finally { Pop-Location }
