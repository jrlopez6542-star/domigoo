# Local-only logical backups for the synthetic DOMIGOO lab (PowerShell 7).
[CmdletBinding()]
param(
 [ValidateSet('Respaldo','RestaurarPrueba','Prueba')][string]$Accion='Prueba',
 [ValidateSet('domigoo-lab','domigoo-local003')][string]$Proyecto='domigoo-local003',
 [string]$Salida=(Join-Path $HOME 'DOMIGOO-Copias-Sinteticas'),
 [string]$Paquete
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if ($PSVersionTable.PSVersion.Major -lt 7 -or $env:OS -ne 'Windows_NT'){throw 'PowerShell 7 para Windows es obligatorio.'}
if($env:DOCKER_HOST -or $env:DOCKER_CONTEXT -or $env:DOCKER_TLS_VERIFY -or $env:DOCKER_CERT_PATH){throw 'Desactiva la redireccion de Docker; solo se admite Docker Desktop local.'}
$client=(Get-Command docker.exe -CommandType Application -ErrorAction Stop|Select-Object -First 1).Source
$ctx='desktop-linux'
function D([string[]]$Arguments){
 $lines=@(& $client --context $ctx @Arguments 2>&1)
 if($LASTEXITCODE -ne 0){throw ('Docker local fallo: ' + ($Arguments[0..([Math]::Min(1,$Arguments.Count-1))] -join ' '))}
 return ($lines -join "`n")
}
$hostPipe=(D @('context','inspect',$ctx,'--format','{{.Endpoints.docker.Host}}')).Trim()
if($hostPipe -notmatch '^npipe:/{4}\./pipe/dockerDesktopLinuxEngine$'){throw 'Contexto Docker Desktop Linux inesperado.'}
if((D @('info','--format','{{.OSType}}')).Trim() -ne 'linux'){throw 'Se requiere Docker Linux local.'}
$image='postgis/postgis:17-3.5@sha256:01a6a70e41e6c4467c8f55f6063555ed72db2d6662cd0d571040d42eadaeb6f6'
$imageId=(D @('image','inspect','--format','{{.Id}}',$image)).Trim()
if($imageId -notmatch '^sha256:[a-f0-9]{64}$'){throw 'No se confirmo la imagen PostGIS fijada. No se descarga automaticamente.'}
$scope='domigoo-postgis-sintetico-v1'
$owner=[Guid]::NewGuid().ToString('N')
$created=[Collections.Generic.List[string]]::new()
$resultPath=$null

# Streams binary stdin/stdout directly without PowerShell text conversion.
function DBinary([string[]]$BinaryArguments,[string]$InputFile,[string]$OutputFile){
 $start=[Diagnostics.ProcessStartInfo]::new($client)
 $start.UseShellExecute=$false; $start.CreateNoWindow=$true
 $start.RedirectStandardInput=[bool]$InputFile
 $start.RedirectStandardOutput=$true; $start.RedirectStandardError=$true
 foreach($part in (@('--context',$ctx)+$BinaryArguments)){[void]$start.ArgumentList.Add($part)}
 $p=[Diagnostics.Process]::new(); $p.StartInfo=$start
 $source=$null; $dest=$null
 try{
  if($InputFile){$source=[IO.File]::OpenRead($InputFile)}
  if($OutputFile){$dest=[IO.File]::Open($OutputFile,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)}
  if(-not $p.Start()){throw 'No se pudo iniciar docker.exe.'}
  $errors=$p.StandardError.ReadToEndAsync()
  $target=if($dest){$dest}else{[IO.Stream]::Null}
  $output=$p.StandardOutput.BaseStream.CopyToAsync($target)
  if($source){
   try{$source.CopyTo($p.StandardInput.BaseStream)}finally{$p.StandardInput.Close()}
  }
  [void]$output.GetAwaiter().GetResult(); $null=$errors.GetAwaiter().GetResult()
  $p.WaitForExit()
  if($p.ExitCode -ne 0){throw 'Fallo el flujo binario de PostgreSQL; no se valida esta copia.'}
 } finally {
  if($source){$source.Dispose()}; if($dest){$dest.Dispose()}; $p.Dispose()
 }
}
function Read-Prop($Obj,[string]$Name){
 if($null -ne $Obj -and $Obj.PSObject.Properties[$Name]){return $Obj.PSObject.Properties[$Name].Value}
 return $null
}
function Find-LabDB([string]$Project){
 $ids=@((D @('ps','--filter',"label=com.docker.compose.project=$Project",'--filter','label=com.docker.compose.service=db','--format','{{.ID}}')) -split '\s+'|Where-Object {$_})
 if($ids.Count -ne 1 -or $ids[0] -notmatch '^[0-9a-f]{12,64}$'){throw 'Se requiere una sola base del laboratorio seleccionado en ejecucion.'}
 $id=$ids[0]; $met=@(D @('inspect',$id)|ConvertFrom-Json)[0]
 if($met.Image -ne $imageId) {throw 'Imagen de base distinta del PostGIS fijado.'}
 $ev=@($met.Config.Env)
 foreach($required in @('POSTGRES_DB=domigoo_lab','POSTGRES_USER=domigoo_lab','POSTGRES_PASSWORD=domigoo-lab-synthetic-only')){
  if($ev -notcontains $required){throw 'No corresponde al perfil sintetico del laboratorio.'}
 }
 if($met.HostConfig.Privileged -or $met.HostConfig.NetworkMode -eq 'host' -or (Read-Prop $met.HostConfig.PortBindings '5432/tcp')){throw 'La base no esta aislada.'}
 foreach($key in @($met.NetworkSettings.Networks.PSObject.Properties.Name)){
  if($key -notin @("${Project}_lab","${Project}_lab-worker")){throw 'Red de base distinta de las autorizadas.'}
  $nw=@(D @('network','inspect',$key)|ConvertFrom-Json)[0]
  if(-not $nw.Internal -or (Read-Prop $nw.Labels 'com.docker.compose.project') -ne $Project){throw 'La red de la base no es el laboratorio interno.'}
 }
 return $id
}
function New-Sandbox([string]$role){
 $name="domigoo-p1p6-$role-"+$owner.Substring(0,12)
 $null=D @('run','--pull','never','--detach','--name',$name,'--label',"org.domigoo.backup-owner=$owner",
    '--network','none','--memory','768m','--cpus','0.8','--pids-limit','96',
    '--tmpfs','/var/lib/postgresql/data:rw,nosuid,nodev,size=640m',
    '--env','POSTGRES_DB=domigoo_lab','--env','POSTGRES_USER=domigoo_lab',
    '--env','POSTGRES_PASSWORD=domigoo-lab-synthetic-only',$image)
 $created.Add($name)
 $ok=$false
 for($i=0;$i -lt 80;$i++){
  try{
   $status=D @('exec',$name,'pg_isready','-h','127.0.0.1','-d','domigoo_lab','-U','domigoo_lab')
   if($status -match 'accepting connections'){$ok=$true;break}
  }catch{}
  Start-Sleep -Milliseconds 500
 }
 if(-not $ok){throw 'La instancia PostGIS aislada no arranco.'}
 return $name
}
function Sql([string]$id,[string]$statement){
 return (D @('exec',$id,'psql','-X','-A','-t','-v','ON_ERROR_STOP=1','-h','/var/run/postgresql','-U','domigoo_lab','-d','domigoo_lab','-c',$statement)).Trim()
}
function Backup([string]$id,[string]$source){
 $base=[IO.Path]::GetFullPath($Salida)
 [void](New-Item -Path $base -ItemType Directory -Force)
 $folder=Join-Path $base ('domigoo-'+[DateTime]::UtcNow.ToString('yyyyMMdd-HHmmssZ')+'-'+$owner.Substring(0,8))
 [void](New-Item -Path $folder -ItemType Directory)
 $partial=Join-Path $folder 'base.dump.partial'
 $db=Join-Path $folder 'base.dump'
 DBinary @('exec',$id,'pg_dump','-h','/var/run/postgresql','-U','domigoo_lab','-d','domigoo_lab','-Fc','--no-owner','--no-privileges','--lock-wait-timeout=5s') '' $partial
 $size=(Get-Item -LiteralPath $partial).Length
 if($size -lt 32){throw 'La copia no contiene un archivo de Postgres valido.'}
 DBinary @('exec','-i',$id,'pg_restore','--list') $partial ''
 $sum=(Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash.ToLowerInvariant()
 Move-Item -LiteralPath $partial -Destination $db
 [ordered]@{scope=$scope;source=$source;database='domigoo_lab';format='pg_dump-custom';createdAtUtc=[DateTime]::UtcNow.ToString('o');image=$image;size=$size;sha256=$sum}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $folder 'manifest.json') -Encoding utf8NoBOM
 return $folder
}
function Restore-Test([string]$locator){
 if(-not $locator){throw 'Indica -Paquete con la carpeta creada por Respaldo o Prueba.'}
 $folder=(Resolve-Path -LiteralPath $locator).ProviderPath
 $m=Get-Content -LiteralPath (Join-Path $folder 'manifest.json') -Raw|ConvertFrom-Json
 $dump=Join-Path $folder 'base.dump'
 $item=Get-Item -LiteralPath $dump
 if($m.scope -ne $scope -or $m.database -ne 'domigoo_lab' -or $m.format -ne 'pg_dump-custom' -or $m.image -ne $image -or $m.source -notin @('domigoo-lab','domigoo-local003','fixture-sintetico') -or $m.sha256 -notmatch '^[a-f0-9]{64}$' -or $item.Length -ne $m.size -or (Get-FileHash -LiteralPath $dump -Algorithm SHA256).Hash.ToLowerInvariant() -ne $m.sha256){throw 'Manifiesto, alcance, tamano o SHA256 invalidos.'}
 $target=New-Sandbox 'restore'
 DBinary @('exec','-i',$target,'pg_restore','--list') $dump ''
 # Use a new empty validation DB; never replace or merge an existing database.
 $null=D @('exec',$target,'createdb','-h','/var/run/postgresql','-U','domigoo_lab','-T','template0','domigoo_restore_validation')
 DBinary @('exec','-i',$target,'pg_restore','-h','/var/run/postgresql','-U','domigoo_lab','-d','domigoo_restore_validation','--exit-on-error','--single-transaction','--no-owner','--no-privileges') $dump ''
 $restored=(D @('exec',$target,'psql','-X','-A','-t','-v','ON_ERROR_STOP=1','-h','/var/run/postgresql','-U','domigoo_lab','-d','domigoo_restore_validation','-c','SELECT postgis_lib_version();')).Trim()
 if($restored -notmatch '^3\.5(?:\.|$)'){throw 'PostGIS no se valido despues de restaurar.'}
 if($m.source -eq 'fixture-sintetico'){
  $query="SELECT payload||'|'||ST_AsText(punto)||'|'||encode(blob,'hex') FROM portable_backup_fixture WHERE id=1;"
  $check=(D @('exec',$target,'psql','-X','-A','-t','-v','ON_ERROR_STOP=1','-h','/var/run/postgresql','-U','domigoo_lab','-d','domigoo_restore_validation','-c',$query)).Trim()
  if($check -ne 'fixture-domigoo-sin-pii|POINT(-73.91 4.96)|0001ff'){throw 'Los datos sinteticos, la geometria o el binario no coinciden.'}
 } else {
  $check=(D @('exec',$target,'psql','-X','-A','-t','-v','ON_ERROR_STOP=1','-h','/var/run/postgresql','-U','domigoo_lab','-d','domigoo_restore_validation','-c',"SELECT (to_regclass('public._prisma_migrations') IS NOT NULL)::int;")).Trim()
  if($check -ne '1'){throw 'La copia restaurada no contiene el registro de migraciones DOMIGOO.'}
 }
 [ordered]@{restaurada=$true;postgis=$restored;bytes=[long]$m.size;sha256=$m.sha256;origen=$m.source;destino='PostGIS desechable sin red';paquete=$folder}
}
try {
 switch($Accion){
  'Prueba' {
   $fixture=New-Sandbox 'fixture'
   $null=Sql $fixture "CREATE EXTENSION IF NOT EXISTS postgis; CREATE TABLE portable_backup_fixture(id integer PRIMARY KEY,payload text,punto geometry(Point,4326),blob bytea); INSERT INTO portable_backup_fixture VALUES (1,'fixture-domigoo-sin-pii', ST_SetSRID(ST_Point(-73.91,4.96),4326),decode('0001ff','hex'));"
   $watch=[Diagnostics.Stopwatch]::StartNew()
   $resultPath=Backup $fixture 'fixture-sintetico'
   $m=Restore-Test $resultPath
   $watch.Stop();$m['segundosPrueba']=[Math]::Round($watch.Elapsed.TotalSeconds,2)
   $m|ConvertTo-Json -Compress
  }
  'Respaldo' { $resultPath=Backup (Find-LabDB $Proyecto) $Proyecto; $resultPath }
  'RestaurarPrueba' { Restore-Test $Paquete|ConvertTo-Json -Compress }
 }
} finally {
 foreach($name in $created){
  try {
   $claim=(D @('inspect','--format','{{index .Config.Labels "org.domigoo.backup-owner"}}',$name)).Trim()
   if($claim -eq $owner){$null=D @('rm','--force',$name)}
  } catch { Write-Warning "No se pudo retirar el contenedor desechable propio: $name" }
 }
}
