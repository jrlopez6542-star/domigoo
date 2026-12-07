# Docker Desktop local. Never starts Vercel, Neon, a tunnel, a DNS update, or public ingress.
[CmdletBinding(SupportsShouldProcess)]
param(
 [ValidateSet('Verificar','Iniciar','Probar','Estado','Recuperar','Detener','Monitor')][string]$Accion='Verificar',
 [ValidateRange(20,900)][int]$Espera=300,
 [ValidateRange(1,120)][int]$Muestras=12,
 [ValidateRange(3,120)][int]$Intervalo=10,
 [switch]$SinCompilar
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if($env:OS -ne 'Windows_NT'){throw 'Ejecuta este lanzador desde PowerShell en Windows.'}
$lenovo=Split-Path -Parent $PSScriptRoot
$base=Join-Path $lenovo 'compose.lab.yaml'
$edge=Join-Path $lenovo 'edge/compose.edge-lab.yaml'
$docker=(Get-Command docker.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$project='domigoo-local003'; $context='desktop-linux'
function Invoke-Docker([string[]]$Cli,[switch]$Live) {
 if($Live){ & $docker @Cli; if($LASTEXITCODE -ne 0){throw 'Docker no completo la operacion local.'}; return }
 try { $output=(& $docker @Cli 2>&1 | Out-String); $lines=@($output.TrimEnd()); $ok=$LASTEXITCODE -eq 0 } catch { $ok=$false; $lines=@($_.Exception.Message) }
 if(-not $ok){throw 'Docker local no respondio o la operacion fue rechazada. Abre Docker Desktop y verifica Docker Compose.'}
 return ($lines -join "`n")
}
function Prop($Object,[string]$Name) {
 if($null -ne $Object -and $null -ne $Object.PSObject.Properties[$Name]){return $Object.PSObject.Properties[$Name].Value}
 return $null
}
if(-not(Test-Path -LiteralPath $base -PathType Leaf) -or -not(Test-Path -LiteralPath $edge -PathType Leaf)){throw 'Faltan los dos YAML: aplica el ZIP sobre la raiz de INFRA-LOCAL-002-R2.'}
if($env:DOCKER_HOST -or $env:DOCKER_CONTEXT -or $env:DOCKER_TLS_VERIFY -or $env:DOCKER_CERT_PATH){throw 'Quita las variables de redireccion de Docker en esta consola antes de continuar.'}
$pipe=(Invoke-Docker @('context','inspect',$context,'--format','{{.Endpoints.docker.Host}}')).Trim()
if($pipe -notmatch '^npipe:/{4}\./pipe/dockerDesktopLinuxEngine$'){throw 'Se requiere el contexto Linux local de Docker Desktop; no se usara un motor remoto.'}
if((Invoke-Docker @('--context',$context,'info','--format','{{.OSType}}')).Trim() -ne 'linux'){throw 'Docker Desktop debe estar en contenedores Linux.'}
$fixed=@('--context',$context,'compose','--project-name',$project,'--project-directory',$lenovo,'-f',$base,'-f',$edge)
$names=@('COMPOSE_DISABLE_ENV_FILE','COMPOSE_ENV_FILES','COMPOSE_PROFILES','COMPOSE_FILE','COMPOSE_PROJECT_NAME','COMPOSE_PARALLEL_LIMIT')
$saved=@{}; foreach($n in $names){$saved[$n]=[Environment]::GetEnvironmentVariable($n,'Process'); [Environment]::SetEnvironmentVariable($n,$null,'Process')}
$env:COMPOSE_DISABLE_ENV_FILE='1'
$env:COMPOSE_PARALLEL_LIMIT='1'
try {
 $cfg=Invoke-Docker ($fixed+@('config','--format','json')) | ConvertFrom-Json
 if($cfg.name -ne $project){throw 'Nombre de proyecto inesperado.'}
 $expected=@('db','migrate','api','web','admin','worker','edge')
 if(@(Compare-Object ($expected|Sort-Object) ($cfg.services.PSObject.Properties.Name|Sort-Object)).Count){throw 'Conjunto de servicios inesperado; se bloqueo el arranque.'}
 foreach($n in @('lab','lab-worker','edge-lab')){if((Prop (Prop $cfg.networks $n) 'internal') -ne $true){throw 'Una red privada dejo de ser interna.'}}
 foreach($service in $cfg.services.PSObject.Properties) {
  $name=$service.Name;$s=$service.Value
  $ports=@((Prop $s 'ports') | Where-Object {$null -ne $_})
  if((Prop $s 'privileged') -or (Prop $s 'network_mode') -or (Prop $s 'pid') -eq 'host'){throw 'Configuracion de contenedor insegura.'}
  if($name -eq 'edge'){
   if($ports.Count -ne 1 -or $ports[0].host_ip -ne '127.0.0.1' -or [string]$ports[0].published -ne '18443' -or $ports[0].target -ne 8443 -or $ports[0].protocol -ne 'tcp'){throw 'Caddy ya no esta limitado a loopback.'}
   if(@(Compare-Object @('edge-ingress','edge-lab') @($s.networks.PSObject.Properties.Name|Sort-Object)).Count){throw 'Caddy tiene redes inesperadas.'}
  } else {
   if($ports.Count){throw 'Solo Caddy puede publicar un puerto local.'}
   if((Prop $s.networks 'edge-ingress') -or ($name -ne 'web' -and (Prop $s.networks 'edge-lab'))){throw 'Servicio interno en una red que no le corresponde.'}
  }
  $dburl=Prop (Prop $s 'environment') 'DATABASE_URL'
  if($name -in @('api','migrate','worker') -or $dburl){
   $u=$null
   if(-not [Uri]::TryCreate([string]$dburl,[UriKind]::Absolute,[ref]$u) -or $u.Scheme -ne 'postgresql' -or $u.Host -ne 'db' -or $u.Port -ne 5432 -or $u.AbsolutePath -ne '/domigoo_lab' -or $u.Query -ne '?sslmode=disable' -or $u.Fragment){throw 'Solo se acepta PostGIS local y sintetico en db.'}
  }
 }
 foreach($n in @('api','worker')){
  if([string](Prop (Prop $cfg.services.$n 'environment') 'DOMIGOO_EXTERNAL_CLOCKS') -ne '1'){throw 'Debe haber un solo programador separado.'}
  foreach($flag in @('BILLING_ENABLED','RESEND_ENABLED')){
   if([string](Prop (Prop $cfg.services.$n 'environment') $flag) -ne 'false'){throw 'Pagos y correo deben seguir deshabilitados.'}
  }
 }
 if((Prop $cfg.services.worker 'container_name') -ne 'domigoo-local003-lab-worker'){throw 'Nombre de programador no aislado.'}
 foreach($volume in $cfg.volumes.PSObject.Properties){
  if((Prop $volume.Value 'external') -or [string](Prop $volume.Value 'name') -notlike 'domigoo-local003_*'){throw 'No se reutilizan volumenes ajenos.'}
 }
 if($Accion -eq 'Verificar'){ 'OK: puerto 127.0.0.1:18443, PostGIS interno y un programador; no se realizaron cambios.';return }
 if($Accion -eq 'Estado'){ Invoke-Docker ($fixed+@('ps','--all')) -Live;return }
 function Test-Edge {
  $certDir=Join-Path ([IO.Path]::GetTempPath()) ('domigoo-ca-'+[Guid]::NewGuid().ToString('N'))
  [void](New-Item -ItemType Directory -Path $certDir)
  $ca=Join-Path $certDir 'root.crt'
  try{
   $null=Invoke-Docker ($fixed+@('cp','edge:/data/caddy/pki/authorities/local/root.crt',$ca))
   $node=(Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
   $probe=Join-Path $lenovo 'edge/probar-tls-windows.mjs'
   $probeOutcome=(& $node $probe $ca 2>&1 | Out-String).Trim()
   if($LASTEXITCODE -ne 0){throw 'La web no se verifico por TLS con la CA local del laboratorio.'}
   $result=$probeOutcome|ConvertFrom-Json
   if($result.web -ne 200 -or $result.directory -ne 200 -or @($result.blocked.PSObject.Properties|Where-Object Value -ne 404).Count){throw 'No se verificaron rutas web o privadas.'}
  } finally {if(Test-Path -LiteralPath $ca){Remove-Item -LiteralPath $ca};[IO.Directory]::Delete($certDir)}
 }
 if($Accion -eq 'Probar'){ Test-Edge; 'OK: TLS verificado y tres rutas privadas bloqueadas; solo datos ficticios.';return }
 if($Accion -eq 'Monitor'){
  for($i=1;$i -le $Muestras;$i++){
   $sw=[Diagnostics.Stopwatch]::StartNew();$ok=$true;try{Test-Edge}catch{$ok=$false};$sw.Stop()
   $idsRaw=Invoke-Docker ($fixed+@('ps','-q'))
   $ids=@($idsRaw -split '\r?\n' | Where-Object {$_ -match '^[a-f0-9]{12,64}$'})
   $stats=if($ids.Count){Invoke-Docker (@('--context',$context,'stats','--no-stream','--format','{{.Name}} {{.CPUPerc}} {{.MemUsage}} {{.NetIO}} {{.BlockIO}}')+$ids)}else{''}
   $os=Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
   $cpu=@(Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue | ForEach-Object {$_.LoadPercentage})
   $disk=Get-PSDrive -Name ($env:SystemDrive.TrimEnd(':')) -ErrorAction SilentlyContinue
   $ms=$null;try{$zones=@(Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop);if($zones.Count){$ms=@($zones|ForEach-Object {[Math]::Round($_.CurrentTemperature/10-273.15,1)})}}catch{}
   $alerts=@()
   if(-not $ok){$alerts+='TLS_LAB_NO_RESPONDE'}
   if(@($cpu|Where-Object {$_ -ge 85}).Count){$alerts+='CPU_HOST_MUESTRA_ALTA_85_PCT'}
   if($os -and $os.FreePhysicalMemory -lt 2*1024*1024){$alerts+='RAM_LIBRE_MENOR_2_GIB'}
   if($disk -and $disk.Free -lt 20GB){$alerts+='DISCO_LIBRE_MENOR_20_GIB'}
   [ordered]@{utc=[DateTime]::UtcNow.ToString('o');tlsLabOk=$ok;sondaCompletaMs=$sw.ElapsedMilliseconds;cpuPct=$cpu;ramLibreMiB=if($os){[Math]::Floor($os.FreePhysicalMemory/1024)}else{$null};discoLibreGiB=if($disk){[Math]::Round($disk.Free/1GB,2)}else{$null};zonasAcpiC=$ms;notaTemperatura='ACPI opcional, no equivale a CPU package';contenedores=$stats;avisos=$alerts} | ConvertTo-Json -Compress
   if($i -lt $Muestras){Start-Sleep -Seconds $Intervalo}
  }
  return
 }
 if($Accion -eq 'Detener'){if($PSCmdlet.ShouldProcess($project,'Detener sin eliminar volumenes')){Invoke-Docker ($fixed+@('stop')) -Live};return}
 if($Accion -eq 'Recuperar'){
  try{Test-Edge;'El laboratorio ya esta listo; no se reinicio nada.';return}catch{}
  $SinCompilar=$true
 }
 if($PSCmdlet.ShouldProcess($project,'Reconciliar solo el laboratorio sintetico')){
  if(-not $SinCompilar){
   $env:COMPOSE_PARALLEL_LIMIT='1'
   Invoke-Docker ($fixed+@('build','migrate','api','web','admin')) -Live
   Invoke-Docker ($fixed+@('pull','db','edge')) -Live
  }
  Invoke-Docker ($fixed+@('up','-d','--no-build','--pull','never','--wait','--wait-timeout',[string]$Espera)) -Live
  Test-Edge
  'OK: https://localhost:18443/cliente/pedir, solo en el Lenovo y sin acceso publico.'
 }
} finally {foreach($n in $names){[Environment]::SetEnvironmentVariable($n,$saved[$n],'Process')}}
