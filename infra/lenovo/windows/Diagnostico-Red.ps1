[CmdletBinding()]
param(
 [string]$WanIpv4='', [string]$SalidaIpv4='',
 [ValidateRange(0,10000)][double]$SubidaMbps=0,
 [ValidateRange(3,40)][int]$Muestras=8,
 [switch]$SondasExternas, [switch]$ConsultarIpv4Publica,
 [switch]$MostrarIpsLocalmente, [switch]$SoloClasificar
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
function Parse-V4([string]$Value) {
 if(-not $Value){return $null}
 $parsed=$null
 if($Value -notmatch '^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$' -or -not [Net.IPAddress]::TryParse($Value,[ref]$parsed) -or $parsed.AddressFamily -ne 'InterNetwork'){throw 'Ingrese una IPv4 valida en la consola local.'}
 return $parsed
}
function Class-V4($Address) {
 if($null -eq $Address){return 'NO_INFORMADA'}
 $b=$Address.GetAddressBytes()
 if($b[0] -eq 100 -and $b[1] -ge 64 -and $b[1] -le 127){return 'COMPARTIDA_RFC6598'}
 if($b[0] -eq 10 -or ($b[0] -eq 172 -and $b[1] -ge 16 -and $b[1] -le 31) -or ($b[0] -eq 192 -and $b[1] -eq 168)){return 'PRIVADA_RFC1918'}
 if($b[0] -in @(0,127) -or $b[0] -ge 224 -or ($b[0] -eq 169 -and $b[1] -eq 254) -or ($b[0] -eq 192 -and $b[1] -eq 0 -and $b[2] -in @(0,2)) -or ($b[0] -eq 198 -and $b[1] -in @(18,19)) -or ($b[0] -eq 198 -and $b[1] -eq 51 -and $b[2] -eq 100) -or ($b[0] -eq 203 -and $b[1] -eq 0 -and $b[2] -eq 113)){return 'ESPECIAL_NO_USAR'}
 return 'CANDIDATA_PUBLICA'
}
function Measure-Ping([string]$Target,[string]$Label) {
 if(-not $Target){return [ordered]@{ objetivo=$Label; estado='NO_DISPONIBLE' }}
 $ping=[Net.NetworkInformation.Ping]::new(); $times=@(); $delta=@(); $previous=$null
 try {
  for($i=0;$i -lt $Muestras;$i++) {
   try { $r=$ping.Send($Target,800); if($r.Status -eq 'Success') { $t=[double]$r.RoundtripTime; $times+= $t; if($null -ne $previous){$delta+= [Math]::Abs($t-$previous)}; $previous=$t } else {$previous=$null} } catch {$previous=$null}
   if($i+1 -lt $Muestras){Start-Sleep -Milliseconds 200}
  }
 } finally {$ping.Dispose()}
 $ordered=@($times | Sort-Object); $p50=$null; $p95=$null; $jitter=$null
 if($ordered.Count){$p50=$ordered[[int][Math]::Ceiling(.50*$ordered.Count)-1];$p95=$ordered[[int][Math]::Ceiling(.95*$ordered.Count)-1]}
 if($delta.Count){$jitter=[Math]::Round(($delta | Measure-Object -Average).Average,2)}
 return [ordered]@{objetivo=$Label; enviadas=$Muestras; recibidas=$ordered.Count; perdidaPct=[Math]::Round(100*($Muestras-$ordered.Count)/$Muestras,1); p50Ms=$p50; p95Ms=$p95; jitterAbsMedioMs=$jitter}
}
$wan=Parse-V4 $WanIpv4
$out=Parse-V4 $SalidaIpv4
$origenSalida=if($out){'MANUAL'}else{'NO_MEDIDA'}
if($ConsultarIpv4Publica){
 if($SoloClasificar -or $out){throw 'Use consulta publica separada de SoloClasificar y de SalidaIpv4 manual.'}
 # HTTPS, sin token ni nombre de proyecto. Solo el proveedor ve la IP de origen.
 $wcClient=[System.Net.Http.HttpClientHandler]::new()
 $wcClient.AllowAutoRedirect=$false; $wcClient.UseProxy=$false
 $http=[System.Net.Http.HttpClient]::new($wcClient)
 try {
  $http.Timeout=[TimeSpan]::FromSeconds(6)
  try {
   $trace=($http.GetStringAsync('https://1.1.1.1/cdn-cgi/trace').GetAwaiter().GetResult() -split "`n")
   $line=$trace | Where-Object {$_ -match '^ip='} | Select-Object -First 1
   if($line){$out=Parse-V4 ($line.Substring(3).Trim());$origenSalida='CLOUDFLARE_IPV4_DIRECTA'}
  } catch {$origenSalida='NO_MEDIDA_ERROR_HTTPS'}
 } finally {$http.Dispose()}
}
$wc=Class-V4 $wan; $oc=Class-V4 $out
$interpretation=switch($wc){
 'COMPARTIDA_RFC6598' {'Indicio fuerte de CGNAT en la WAN; confirmar con el operador.'}
 'PRIVADA_RFC1918' {'Hay NAT superior; puede ser doble NAT local o NAT del operador. No se puede distinguir aqui.'}
 'CANDIDATA_PUBLICA' { if($oc -eq 'CANDIDATA_PUBLICA'){if($wan.Equals($out)){'WAN y salida coinciden. No prueba entrada, puerto, estabilidad ni ausencia de filtros.'}else{'WAN y salida difieren: puede haber NAT superior, VPN o rutas distintas; no concluyente.'}}else{'WAN candidata publica; falta salida comparable, sin VPN.'} }
 default {'No concluyente: falta direccion WAN util observada manualmente.'}
}
$v6='NO_MEDIDA'; $samples=@(); $ports=@(); $ips=@(); $ipv4gw=''; $docker='NO_MEDIDO'; $wsl='NO_MEDIDO'; $ipv4local=0
if(-not $SoloClasificar){
 if($env:OS -ne 'Windows_NT'){throw 'Para medir, ejecute en Windows; SoloClasificar es portable.'}
 $adapters=@(Get-NetIPConfiguration -ErrorAction Stop | Where-Object {$_.NetAdapter -and $_.NetAdapter.Status -eq 'Up'})
 $gw=$adapters | Where-Object {$_.IPv4DefaultGateway} | Select-Object -First 1
 if($gw){$ipv4gw=@($gw.IPv4DefaultGateway)[0].NextHop; $ips=@($gw.IPv4Address | ForEach-Object {$_.IPAddress}); $ipv4local=$ips.Count}
 $samples+=Measure-Ping $ipv4gw 'PUERTA_LOCAL_IPV4'
 $v6route=@($adapters|Where-Object {$_.IPv6DefaultGateway})
 $globalV6=$false
 foreach($a in $v6route){foreach($row in @($a.IPv6Address)){if($null -eq $row){continue};$ip=$null;if([Net.IPAddress]::TryParse($row.IPAddress,[ref]$ip) -and $ip.AddressFamily -eq 'InterNetworkV6' -and (($ip.GetAddressBytes()[0] -band 0xe0) -eq 0x20) -and $row.IPAddress -notmatch '^2001:0?db8:'){$globalV6=$true}}}
 $v6=if($globalV6){'GLOBAL_CONFIGURADA_CON_RUTA_NO_PRUEBA_ENTRADA'}elseif($v6route.Count){'RUTA_SIN_GLOBAL_OBSERVADA'}else{'SIN_RUTA_PREDETERMINADA_OBSERVADA'}
 if($SondasExternas){$samples+=Measure-Ping '1.1.1.1' 'EXTERNA_IPV4_ICMP';if($globalV6){$samples+=Measure-Ping '2606:4700:4700::1111' 'EXTERNA_IPV6_ICMP'}}
 $ports=@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object {$_.LocalPort -in @(80,443,5432,18101,18102,18103,18443,2375,2376)} | ForEach-Object {
  $scope=switch($_.LocalAddress){'0.0.0.0'{'TODAS_IPV4'};'::'{'TODAS_IPV6'};'::1'{'LOOPBACK'};default{if($_.LocalAddress -like '127.*'){'LOOPBACK'}else{'INTERFAZ_CONCRETA'}}}
  [ordered]@{puerto=$_.LocalPort; enlace=$scope; pid=$_.OwningProcess}
 })
 $docker=if(Get-Command docker.exe -ErrorAction SilentlyContinue){'CLI_DISPONIBLE'}else{'NO_ENCONTRADO'}
 $pipe=@(Get-ChildItem '\\.\pipe\' -ErrorAction SilentlyContinue | Where-Object {$_.Name -eq 'dockerDesktopLinuxEngine'})
 if($docker -eq 'CLI_DISPONIBLE' -and $pipe.Count){$docker='CLI_Y_PIPE_LINUX_LOCAL_OBSERVADOS'}
 $wsl=if(Get-Command wsl.exe -ErrorAction SilentlyContinue){'CLI_DISPONIBLE'}else{'NO_ENCONTRADO'}
 if($wsl -eq 'CLI_DISPONIBLE'){
  try { $wslList=(& wsl.exe --list --verbose 2>$null | Out-String).Replace([string][char]0,''); if($LASTEXITCODE -eq 0){$wsl=if($wslList -match '(?m)\s2\s*$'){'DISTRO_WSL2_OBSERVADA'}else{'NO_SE_OBSERVO_DISTRO_WSL2'}} }catch{}
 }
}
$up=if($PSBoundParameters.ContainsKey('SubidaMbps')){[ordered]@{Mbps=$SubidaMbps; origen='MEDICION_MANUAL_NO_VERIFICADA'}}else{[ordered]@{Mbps=$null; origen='NO_MEDIDA'}}
if($MostrarIpsLocalmente){ Write-Host ('IPv4 local: '+($ips -join ', '));Write-Host ('Puerta LAN: '+$ipv4gw);Write-Host ('WAN informada: '+$wan);Write-Host ('IPv4 de salida: '+$out);Write-Host 'No compartas esas direcciones con terceros.' }
[ordered]@{fechaUtc=[DateTime]::UtcNow.ToString('o'); ipv4LanCantidad=$ipv4local; puertaLanIpv4Presente=[bool]$ipv4gw; wanIpv4=$wc; salidaIpv4=$oc; origenSalida=$origenSalida; interpretacion=$interpretation; ipv6=$v6; puertosLocales=$ports; docker=$docker; wsl=$wsl; sondas=$samples; subida=$up; nota='ICMP puntual no demuestra entrada ni disponibilidad. El JSON no imprime direcciones.'} | ConvertTo-Json -Depth 6
