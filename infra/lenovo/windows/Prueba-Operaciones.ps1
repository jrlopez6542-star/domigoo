$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
foreach($name in @('Diagnostico-Red.ps1','Operar-Local003.ps1','InicioSesion-Local003.ps1')){
 $tokens=$null;$errors=$null
 [void][Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot $name),[ref]$tokens,[ref]$errors)
 if($errors.Count){foreach($e in $errors){Write-Host $e.Message};throw "Sintaxis invalida: $name"}
}
$diag=Join-Path $PSScriptRoot 'Diagnostico-Red.ps1'
foreach($case in @(@('100.100.0.1','COMPARTIDA_RFC6598'),@('192.168.0.1','PRIVADA_RFC1918'),@('198.51.100.5','ESPECIAL_NO_USAR'),@('8.8.4.4','CANDIDATA_PUBLICA'))){
 $text=& $diag -SoloClasificar -WanIpv4 $case[0] -SalidaIpv4 8.8.8.8 -SubidaMbps 12.7
 $result=$text|ConvertFrom-Json
 if($result.wanIpv4 -ne $case[1] -or $result.subida.Mbps -ne 12.7 -or $text.Contains($case[0]) -or $text.Contains('8.8.8.8')){throw 'Clasificacion, importacion o redaccion fallaron.'}
}
if(-not ((& $diag -SoloClasificar -WanIpv4 1.1.1.1 -SalidaIpv4 1.1.1.1 | ConvertFrom-Json).interpretacion -match 'coinciden')){throw 'No distingue IPv4 iguales.'}
$rejected=$false
try {& $diag -SoloClasificar -WanIpv4 '300.1.1.1' | Out-Null}catch{$rejected=$true}
if(-not $rejected){throw 'Acepto una IPv4 invalida.'}
'PASS: sintaxis de ambos scripts, IPv4, privacidad y entrada manual simuladas.'
