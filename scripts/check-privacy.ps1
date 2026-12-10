# Arranca el motor, le hace transcribir voz por los altavoces y comprueba que solo habla con
# 127.0.0.1 y no deja archivos. Cierra antes el motor si lo tienes abierto.
param([switch]$ExpectFirewall)
$engine = Join-Path (Split-Path -Parent $PSScriptRoot) 'engine'
$python = Join-Path $engine '.venv\Scripts\python.exe'
if (-not (Test-Path $python)) {
    Write-Host 'El motor no está instalado. Ejecuta antes scripts\setup.ps1'
    exit 1
}
$env:PYTHONUTF8 = '1'
Push-Location $engine
try {
    if ($ExpectFirewall) { & $python -m tools.privacy --expect-firewall } else { & $python -m tools.privacy }
    exit $LASTEXITCODE
} finally { Pop-Location }
