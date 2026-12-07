# Solo proyecto local aislado. Windows PowerShell 5.1 / PowerShell 7.
[CmdletBinding(SupportsShouldProcess)]
param(
    [ValidateSet('Verificar', 'Iniciar', 'Detener', 'Estado', 'Probar')]
    [string]$Accion = 'Verificar',
    [ValidateRange(15, 900)][int]$EsperaDockerSegundos = 180,
    [ValidateRange(15, 900)][int]$EsperaServiciosSegundos = 240,
    [switch]$AbrirDockerDesktop,
    [switch]$SinCompilar
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Ejecuta este archivo desde PowerShell en Windows.' }
$dockerCli = Get-Command 'docker.exe' -CommandType Application -ErrorAction SilentlyContinue |
    Select-Object -First 1
if ($null -eq $dockerCli) { throw 'Falta Docker Desktop. Ejecuta Herramientas-Lenovo.ps1.' }
$compose = Join-Path $PSScriptRoot 'compose.lab.yaml'
if (-not (Test-Path -LiteralPath $compose -PathType Leaf)) { throw 'Falta compose.lab.yaml junto al script.' }
$project = 'domigoo-lab'
$context = 'desktop-linux'
if ($Accion -in @('Iniciar', 'Detener') -and -not $PSCmdlet.ShouldProcess($project, $Accion)) {
    return
}

# Captura salidas internamente: compose config/diagnostico puede contener datos sensibles.
function Invoke-DockerSafe {
    param([string[]]$Arguments, [switch]$AllowFailure)
    $lines = @()
    try {
        $lines = @(& $dockerCli.Source @Arguments 2>$null)
        $ok = $LASTEXITCODE -eq 0
    }
    catch { $ok = $false }
    if (-not $ok -and -not $AllowFailure) {
        throw 'Docker no pudo completar el paso. Verifica Docker Desktop, espacio en disco y el estado del laboratorio.'
    }
    return @{ Ok = $ok; Text = ($lines -join "`n") }
}

function Test-DockerEngine {
    $reported = Invoke-DockerSafe -Arguments @('--context', $context, 'info', '--format', '{{.OSType}}') -AllowFailure
    return $reported.Ok -and $reported.Text.Trim() -eq 'linux'
}

function Get-DockerDesktopApplication {
    $paths = @()
    if ($env:ProgramFiles) { $paths += Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe' }
    if ($env:LOCALAPPDATA) { $paths += Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\Docker Desktop.exe' }
    return $paths | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
}

if ($Accion -eq 'Iniciar' -and $AbrirDockerDesktop -and -not (Test-DockerEngine)) {
    $desktopApp = Get-DockerDesktopApplication
    if (-not $desktopApp) { throw 'Abre Docker Desktop manualmente; no se encontro en las rutas de instalacion habituales.' }
    Start-Process -FilePath $desktopApp | Out-Null
}

$contextState = Invoke-DockerSafe -Arguments @('context', 'inspect', $context, '--format', '{{.Endpoints.docker.Host}}') -AllowFailure
$hostPipe = $contextState.Text.Trim()
if (-not $contextState.Ok -or $hostPipe -notmatch '^npipe:/{4}\./pipe/dockerDesktopLinuxEngine$') {
    throw 'El contexto desktop-linux no apunta al motor Linux local de Docker Desktop. Abre Docker Desktop y cambia a contenedores Linux; no se usara un Docker remoto.'
}

if ($Accion -eq 'Iniciar' -and $AbrirDockerDesktop) {
    $limit = [DateTime]::UtcNow.AddSeconds($EsperaDockerSegundos)
    while (-not (Test-DockerEngine)) {
        if ([DateTime]::UtcNow -ge $limit) { throw 'Docker Desktop no quedo listo. Abre la aplicacion, completa los avisos iniciales y reintenta.' }
        Start-Sleep -Seconds 4
    }
}
elseif (-not (Test-DockerEngine)) {
    throw 'El motor Linux local de Docker Desktop no responde. Abre la aplicacion y completa sus avisos antes de continuar.'
}

$null = Invoke-DockerSafe -Arguments @('--context', $context, 'compose', 'version')
$base = @('--context', $context, 'compose', '--project-name', $project, '--project-directory', $PSScriptRoot, '-f', $compose)

function Get-ObjectField {
    param($Object, [string]$Name)
    if ($null -eq $Object) { return $null }
    $field = $Object.PSObject.Properties[$Name]
    if ($null -eq $field) { return $null }
    return $field.Value
}

function Assert-LabConfig {
    # No utiliza un .env de la raiz ni el archivo Neon. Deshabilita el .env implicito
    # al invocar Compose y examina la configuracion final antes de iniciar.
    $configRaw = Invoke-DockerSafe -Arguments ($base + @('config', '--format', 'json'))
    try { $config = ConvertFrom-Json -InputObject $configRaw.Text -ErrorAction Stop }
    catch { throw 'No fue posible validar la configuracion efectiva de Compose.' }
    if ((Get-ObjectField $config 'name') -ne $project) { throw 'Compose no identifico el proyecto local esperado.' }
    $services = Get-ObjectField $config 'services'
    if ($null -eq (Get-ObjectField $services 'db')) { throw 'Falta PostGIS local; no se inicia el laboratorio.' }
    $portsExpected = @('18101', '18102', '18103')
    $networks = Get-ObjectField $config 'networks'
    foreach ($name in @('lab', 'lab-worker')) {
        if ((Get-ObjectField (Get-ObjectField $networks $name) 'internal') -ne $true) {
            throw 'Las redes de datos y trabajo deben seguir siendo internas.'
        }
    }
    foreach ($property in $services.PSObject.Properties) {
        $service = $property.Value
        $serviceName = $property.Name
        if ((Get-ObjectField $service 'network_mode') -eq 'host') {
            throw 'No se permite red host en el laboratorio.'
        }
        $ports = @(Get-ObjectField $service 'ports' | Where-Object { $null -ne $_ })
        $serviceNetworks = Get-ObjectField $service 'networks'
        if ($serviceName -eq 'gateway') {
            if ($ports.Count -ne 3 -or @($serviceNetworks.PSObject.Properties.Name).Count -ne 2 -or
                -not $serviceNetworks.PSObject.Properties['lab'] -or
                -not $serviceNetworks.PSObject.Properties['lab-ingress']) {
                throw 'El gateway debe tener tres puertos y las dos redes esperadas.'
            }
            $seenPorts = @()
            foreach ($port in $ports) {
                $published = [string](Get-ObjectField $port 'published')
                if ((Get-ObjectField $port 'host_ip') -ne '127.0.0.1' -or
                    $published -notin $portsExpected -or
                    [string](Get-ObjectField $port 'target') -ne $published -or
                    $published -in $seenPorts) {
                    throw 'El gateway solo puede publicar los tres puertos de loopback previstos.'
                }
                $seenPorts += $published
            }
        }
        elseif ($ports.Count -gt 0 -or $serviceNetworks.PSObject.Properties['lab-ingress']) {
            throw 'Solo el gateway puede publicar puertos o conectar con la red de entrada.'
        }
        $serviceEnv = Get-ObjectField $service 'environment'
        $dbUrl = Get-ObjectField $serviceEnv 'DATABASE_URL'
        if ($serviceName -in @('api', 'migrate', 'worker') -or $dbUrl) {
            $parsed = $null
            if (-not [Uri]::TryCreate([string]$dbUrl, [UriKind]::Absolute, [ref]$parsed) -or
                $parsed.Scheme -notin @('postgres', 'postgresql') -or $parsed.Host -ne 'db' -or
                $parsed.Port -ne 5432 -or $parsed.AbsolutePath -ne '/domigoo_lab' -or
                $parsed.Query -ne '?sslmode=disable' -or $parsed.Fragment) {
                throw 'No se puede iniciar: los servicios del laboratorio deben usar solo PostGIS interno (db).'
            }
        }
    }
    foreach ($name in @('api', 'web', 'admin', 'gateway')) {
        if ($null -eq (Get-ObjectField $services $name)) { throw 'Falta una interfaz local requerida.' }
    }
}

function Test-LabEndpoints {
    Add-Type -AssemblyName System.Net.Http
    $checks = [ordered]@{
        'API disponible' = 'http://127.0.0.1:18101/health'
        'API y PostGIS preparados' = 'http://127.0.0.1:18101/ready'
        'Web' = 'http://127.0.0.1:18102/'
        'Panel' = 'http://127.0.0.1:18103/'
    }
    foreach ($check in $checks.GetEnumerator()) {
        $http = New-Object Net.Http.HttpClientHandler
        $http.UseProxy = $false
        $http.AllowAutoRedirect = $false
        $client = New-Object Net.Http.HttpClient($http)
        $client.Timeout = [TimeSpan]::FromSeconds(12)
        $result = $null
        try {
            $result = $client.GetAsync($check.Value).GetAwaiter().GetResult()
            if ([int]$result.StatusCode -ne 200) { throw 'HTTP inesperado' }
        }
        catch { throw ('La comprobacion local no paso: ' + $check.Key + '. No se requiere acceso remoto.') }
        finally {
            if ($null -ne $result) { $result.Dispose() }
            $client.Dispose()
        }
        Write-Host ('[OK] ' + $check.Key)
    }
}

# Evitar carga automatica de cualquier dotenv o perfiles del shell. Restaurar en el mismo proceso.
$oldDotEnv = [Environment]::GetEnvironmentVariable('COMPOSE_DISABLE_ENV_FILE', 'Process')
$oldEnvFiles = [Environment]::GetEnvironmentVariable('COMPOSE_ENV_FILES', 'Process')
$oldProfiles = [Environment]::GetEnvironmentVariable('COMPOSE_PROFILES', 'Process')
try {
    [Environment]::SetEnvironmentVariable('COMPOSE_DISABLE_ENV_FILE', '1', 'Process')
    [Environment]::SetEnvironmentVariable('COMPOSE_ENV_FILES', $null, 'Process')
    [Environment]::SetEnvironmentVariable('COMPOSE_PROFILES', $null, 'Process')
    Assert-LabConfig
    switch ($Accion) {
        'Verificar' { Write-Host '[OK] Motor Linux local, Compose, puertos de loopback y PostGIS interno. No se inicio ningun servicio.' }
        'Iniciar' {
            # Limita el arranque que puede compilar para reducir el pico de memoria en WSL.
            $startArguments = if ($SinCompilar) {
                @('up', '--no-build')
            }
            else {
                @('--parallel', '1', 'up', '--build')
            }
            $null = Invoke-DockerSafe -Arguments ($base + $startArguments + @('--wait', '--wait-timeout', [string]$EsperaServiciosSegundos))
            Test-LabEndpoints
        }
        'Detener' {
            $null = Invoke-DockerSafe -Arguments ($base + @('stop'))
            Write-Host 'Laboratorio detenido. Los contenedores y volumenes se conservan.'
        }
        'Estado' {
            $state = Invoke-DockerSafe -Arguments ($base + @('ps', '--all', '--format', '{{.Name}} {{.State}} {{.Health}}'))
            Write-Host $state.Text
        }
        'Probar' { Test-LabEndpoints }
    }
}
finally {
    [Environment]::SetEnvironmentVariable('COMPOSE_DISABLE_ENV_FILE', $oldDotEnv, 'Process')
    [Environment]::SetEnvironmentVariable('COMPOSE_ENV_FILES', $oldEnvFiles, 'Process')
    [Environment]::SetEnvironmentVariable('COMPOSE_PROFILES', $oldProfiles, 'Process')
}
