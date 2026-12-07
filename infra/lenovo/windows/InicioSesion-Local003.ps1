<#
Candidato de inicio al iniciar sesión, no instala una tarea ni modifica Windows.
Un propietario puede seleccionar manualmente este archivo como acción de su usuario,
después de verificar el arranque local. No deshabilita suspensión.
#>
[CmdletBinding()]
param([ValidateRange(20,600)][int]$EsperaDocker=180)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if($env:OS -ne 'Windows_NT'){throw 'Se requiere Windows.'}
if($env:DOCKER_HOST -or $env:DOCKER_CONTEXT -or $env:DOCKER_TLS_VERIFY -or $env:DOCKER_CERT_PATH){throw 'Contexto Docker ambiguo; no se inicia.'}
$docker=(Get-Command docker.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$pipe=(& $docker context inspect desktop-linux --format '{{.Endpoints.docker.Host}}' 2>$null | Out-String).Trim()
if($LASTEXITCODE -ne 0 -or $pipe -notmatch '^npipe:/{4}\./pipe/dockerDesktopLinuxEngine$'){throw 'Motor Linux local no confirmado.'}
$deadline=[DateTime]::UtcNow.AddSeconds($EsperaDocker)
do {
 $kind="";
 try { $kind=(& $docker --context desktop-linux info --format '{{.OSType}}' 2>$null | Out-String).Trim(); if($LASTEXITCODE -eq 0 -and $kind -eq 'linux'){& (Join-Path $PSScriptRoot 'Operar-Local003.ps1') -Accion Recuperar -Confirm:$false;return} } catch {if($kind -eq 'linux'){throw}}
 Start-Sleep -Seconds 4
}while([DateTime]::UtcNow -lt $deadline)
throw 'Docker Desktop no quedo listo despues del inicio de sesion. No se modifico Windows ni se uso otro motor.'
