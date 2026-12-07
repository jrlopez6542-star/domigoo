# Opcional. Arranca solo al INICIAR SESION el usuario actual; no es un servicio de Windows.
# Usar despues del primer inicio manual exitoso de Domigoo-Lab.ps1.
[CmdletBinding(SupportsShouldProcess)]
param(
    [ValidateSet('Consultar', 'Registrar', 'Quitar')]
    [string]$Accion = 'Consultar',
    [switch]$ArrancarEnBateria
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Ejecuta este archivo desde PowerShell en Windows.' }

$user = [Security.Principal.WindowsIdentity]::GetCurrent()
$sid = $user.User.Value
$taskName = 'DOMIGOO Lab - ' + $sid
$existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue

switch ($Accion) {
    'Consultar' {
        if (-not $existing) {
            Write-Host 'No se ha registrado el inicio de DOMIGOO Lab para esta cuenta.'
            return
        }
        $info = Get-ScheduledTaskInfo -TaskName $taskName
        Write-Host ('Estado: ' + $existing.State + '; resultado de la ultima ejecucion: ' + $info.LastTaskResult)
        return
    }
    'Registrar' {
        if ($existing) {
            throw 'La tarea ya existe. Consulta su estado o usa Quitar antes de volver a registrarla.'
        }
        $scriptPath = Join-Path $PSScriptRoot 'Domigoo-Lab.ps1'
        if (-not (Test-Path -LiteralPath $scriptPath -PathType Leaf)) { throw 'Falta Domigoo-Lab.ps1.' }
        # No registrar desde una red, UNC, disco externo ni ruta que pueda cambiar al iniciar sesion.
        $drive = [IO.Path]::GetPathRoot($scriptPath)
        if ($drive -notmatch '^[A-Za-z]:\\$' -or ([IO.DriveInfo]::new($drive)).DriveType -ne 'Fixed') {
            throw 'Coloca el repositorio en una ruta fija local de Windows antes de registrar la tarea.'
        }
        $powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        if (-not (Test-Path -LiteralPath $powershell -PathType Leaf)) { throw 'No se encontro Windows PowerShell.' }
        $arguments = '-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "' + $scriptPath + '" -Accion Iniciar -AbrirDockerDesktop -SinCompilar'
        if ($PSCmdlet.ShouldProcess($taskName, 'Registrar inicio de sesion interactivo con permisos normales')) {
            $taskAction = New-ScheduledTaskAction -Execute $powershell -Argument $arguments -WorkingDirectory $PSScriptRoot
            $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user.Name
            $principal = New-ScheduledTaskPrincipal -UserId $user.Name -LogonType Interactive -RunLevel Limited
            $settingsOptions = @{
                StartWhenAvailable = $true
                MultipleInstances = 'IgnoreNew'
                ExecutionTimeLimit = New-TimeSpan -Minutes 15
            }
            if ($ArrancarEnBateria) {
                $settingsOptions.AllowStartIfOnBatteries = $true
                $settingsOptions.DontStopIfGoingOnBatteries = $true
            }
            $settings = New-ScheduledTaskSettingsSet @settingsOptions
            Register-ScheduledTask -TaskName $taskName -Action $taskAction -Trigger $trigger -Principal $principal -Settings $settings | Out-Null
            Write-Host 'Tarea registrada para el proximo inicio de sesion de esta cuenta. No se inicio Docker ni DOMIGOO ahora.'
        }
        return
    }
    'Quitar' {
        if ($existing -and $PSCmdlet.ShouldProcess($taskName, 'Quitar la tarea de inicio de sesion')) {
            Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
            Write-Host 'Tarea quitada. No se detuvieron contenedores ni se borraron datos.'
        }
    }
}
