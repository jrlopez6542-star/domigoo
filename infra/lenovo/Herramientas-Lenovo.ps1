# Windows PowerShell 5.1 / PowerShell 7 en Windows. Por defecto, solo lectura.
[CmdletBinding(SupportsShouldProcess)]
param([switch]$InstalarDockerDesktop)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Ejecuta este archivo desde PowerShell en Windows.' }

function Test-Command {
    param([string]$Name, [string[]]$Arguments)
    $command = Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($null -eq $command) {
        Write-Host ('[FALTA] ' + $Name)
        return $false
    }
    try {
        & $command.Source @Arguments 2>$null | Out-Null
        $ok = $LASTEXITCODE -eq 0
    }
    catch { $ok = $false }
    if ($ok) { Write-Host ('[OK] ' + $Name + ' ' + ($Arguments -join ' ')) }
    else { Write-Host ('[REVISAR] ' + $Name + ' ' + ($Arguments -join ' ')) }
    return $ok
}

$wslReady = Test-Command 'wsl.exe' @('--version')
$dockerCli = Test-Command 'docker.exe' @('--version')
$composeCli = Test-Command 'docker.exe' @('compose', 'version')
if (-not $wslReady) {
    Write-Host 'En una consola de administrador: wsl --install --no-distribution. Reinicia si se solicita y luego ejecuta wsl --update.'
}
if (-not $dockerCli -or -not $composeCli) {
    Write-Host 'Instala Docker Desktop para Windows con backend WSL 2, abre la aplicacion y completa su configuracion inicial.'
    Write-Host 'Guia oficial: https://docs.docker.com/desktop/setup/install/windows-install/'
    if ($InstalarDockerDesktop) {
        if (-not $wslReady) { throw 'Completa WSL 2 y el reinicio antes de instalar Docker Desktop.' }
        $winget = Get-Command 'winget.exe' -CommandType Application -ErrorAction SilentlyContinue |
            Select-Object -First 1
        if ($null -eq $winget) { throw 'winget no esta disponible. Usa el instalador oficial de Docker Desktop.' }
        if ($PSCmdlet.ShouldProcess('Docker Desktop (Docker.DockerDesktop)', 'Instalar con winget')) {
            & $winget.Source install --exact --id Docker.DockerDesktop --source winget
            if ($LASTEXITCODE -ne 0) { throw 'winget no confirmo la instalacion; revisa su resultado.' }
            Write-Host 'Abre Docker Desktop, acepta tu mismo las condiciones y verifica de nuevo. No cambiaremos ajustes ni reiniciaremos Windows.'
        }
    }
}
elseif ($wslReady) {
    Write-Host 'El siguiente paso es abrir Docker Desktop y ejecutar .\Domigoo-Lab.ps1 -Accion Iniciar.'
}
