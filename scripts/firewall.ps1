# Bloquea con el Firewall de Windows cualquier conexión de salida del motor.
# Ejecútalo una vez como administrador. -Remove quita la regla.
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$rule = 'LiveCaptions engine (block outbound)'
$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content (Join-Path $root 'third-party.json') -Raw -Encoding UTF8 | ConvertFrom-Json).python.version
$python = Join-Path $root "engine\runtime\cpython-$version-windows-x86_64-none\python.exe"

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
    Write-Host 'Hace falta PowerShell como administrador: clic derecho en PowerShell, "Ejecutar como administrador".'
    exit 1
}

netsh advfirewall firewall delete rule name="$rule" | Out-Null
if ($Remove) {
    Write-Host 'Regla eliminada.'
    exit 0
}
if (-not (Test-Path $python)) {
    Write-Host 'El motor no está instalado. Ejecuta antes scripts\setup.ps1'
    exit 1
}
# Es el intérprete propio del motor: ningún otro programa del PC lo usa.
netsh advfirewall firewall add rule name="$rule" dir=out action=block program="$python" enable=yes | Out-Null
if ($LASTEXITCODE -ne 0) { exit 1 }
Write-Host "Regla creada: el motor ya no puede conectarse a internet."
Write-Host 'Compruébalo con: scripts\check-privacy.ps1 -ExpectFirewall'
