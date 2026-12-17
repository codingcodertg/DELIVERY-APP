# =====================================================================================================
# Bot de salud de RTG Hub (D-NEXT, 2026-12-11) — corre en la laptop del dueño cada 5 minutos.
#
# Por qué en la laptop: cuando Supabase se cuelga, pg_cron se muere con la base, y el cron de Vercel es diario.
# Este script vive FUERA de los dos.
#
# Qué hace en cada corrida:
#   1. GET  <hub>/api/salud-base       (pública: ¿contesta la base?)
#   2. GET  <hub>/api/salud-sistema    (con la cabecera x-salud-secreto: los 8 chequeos) — cada 15 min, o siempre si algo falla
#   3. Si un chequeo sale en «fail» 2 veces seguidas → notificación de Windows + POST <hub>/api/salud-sistema/alerta
#      (el hub manda el correo por Resend y pone la campana). Cuando vuelve → «recuperado», igual.
#      Sin cambios, no avisa nada (el estado vive en estado.json, junto a este archivo).
#   4. Si la laptop no tiene internet, no cuenta como falla: no hace nada.
#      Si hay internet pero el hub no contesta → falla «hub» (solo notificación de Windows: sin hub no hay correo).
#
# Prueba a mano (no avisa al hub, solo imprime):   powershell -File salud-bot.ps1 -Prueba
# Registro: salud-bot.log (se recorta solo al pasar de 1 MB).
# Requiere Windows PowerShell 5.1 (powershell.exe), no pwsh: las notificaciones usan WinRT.
# =====================================================================================================
# -SinToast: corre de verdad (avisa al hub) pero sin notificación de Windows; para probar contra un servidor local.
param([switch]$Prueba, [switch]$SinToast)

$ErrorActionPreference = 'Stop'
$dir = $PSScriptRoot
$log = Join-Path $dir 'salud-bot.log'
$estadoPath = Join-Path $dir 'estado.json'
$FALLAS_PARA_AVISAR = 2

function Escribe([string]$t) {
  $linea = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $t"
  if ($Prueba) { Write-Host $linea }
  try {
    if ((Test-Path $log) -and (Get-Item $log).Length -gt 1MB) { Move-Item $log "$log.1" -Force }
    Add-Content -Path $log -Value $linea -Encoding UTF8
  } catch {}
}

function Toast([string]$titulo, [string]$texto) {
  if ($Prueba -or $SinToast) { Escribe "[sin notificación] $titulo — $texto"; return }
  try {
    [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
    [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null
    $esc = { param($s) [System.Security.SecurityElement]::Escape($s) }
    $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
    $xml.LoadXml("<toast scenario='reminder'><visual><binding template='ToastGeneric'><text>$(& $esc $titulo)</text><text>$(& $esc $texto)</text></binding></visual><actions><action content='Abrir' activationType='protocol' arguments='$(& $esc $script:hub)/security/salud'/><action content='Cerrar' activationType='system' arguments='dismiss'/></actions></toast>")
    $app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
  } catch { Escribe "no se pudo mostrar la notificación: $($_.Exception.Message)" }
}

# ---- Configuración -------------------------------------------------------------------------------------------
$cfgPath = Join-Path $dir 'config.json'
if (-not (Test-Path $cfgPath)) { Escribe 'falta config.json (corre instalar-tarea.ps1)'; exit 1 }
$cfg = Get-Content $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
$script:hub = ($cfg.hub -replace '/$', '')
$secreto = $null
try {
  # El secreto se guarda cifrado con DPAPI (solo este usuario de Windows en esta máquina lo puede leer).
  $ss = ConvertTo-SecureString $cfg.secretoCifrado
  $secreto = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($ss))
} catch { Escribe 'no se pudo leer el secreto de config.json'; exit 1 }
$cabeceras = @{ 'x-salud-secreto' = $secreto }

# ---- Estado (solo avisar en cambios) --------------------------------------------------------------------------
$estado = @{ seguidas = @{}; avisados = @(); pendientes = @{ fallan = @(); recuperados = @() } }
if (Test-Path $estadoPath) {
  try {
    $e = Get-Content $estadoPath -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($p in $e.seguidas.PSObject.Properties) { $estado.seguidas[$p.Name] = [int]$p.Value }
    $estado.avisados = @($e.avisados | Where-Object { $_ })
    $estado.pendientes.fallan = @($e.pendientes.fallan | Where-Object { $_ })
    $estado.pendientes.recuperados = @($e.pendientes.recuperados | Where-Object { $_ })
  } catch { Escribe 'estado.json ilegible: se empieza de cero' }
}

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# PowerShell 5.1 lee el JSON como Latin-1 si la respuesta no dice charset: se decodifica a mano en UTF-8 (acentos).
function PideJson([string]$uri, [string]$metodo = 'Get', $cuerpo = $null) {
  $p = @{ Uri = $uri; Method = $metodo; Headers = $cabeceras; UseBasicParsing = $true; TimeoutSec = 40 }
  if ($cuerpo) { $p.ContentType = 'application/json; charset=utf-8'; $p.Body = [Text.Encoding]::UTF8.GetBytes($cuerpo) }
  $r = Invoke-WebRequest @p
  $ms = New-Object IO.MemoryStream
  $r.RawContentStream.Position = 0
  $r.RawContentStream.CopyTo($ms)
  return ([Text.Encoding]::UTF8.GetString($ms.ToArray()) | ConvertFrom-Json)
}

# ---- Lecturas -------------------------------------------------------------------------------------------------
$niveles = @{}
$mensajes = @{}
$hubContesta = $false

try {
  $r = Invoke-WebRequest -Uri "$script:hub/api/salud-base" -UseBasicParsing -TimeoutSec 30
  $hubContesta = $true
  $niveles['base'] = 'ok'
} catch {
  $code = $null
  if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode }
  if ($code) { $hubContesta = $true }
  if ($code -eq 503) { $niveles['base'] = 'fail'; $mensajes['base'] = 'La base no contesta (salud-base 503).' }
}

# La revisión completa (salud-sistema: 8 chequeos, lee la base) va cada 3 corridas (~15 min). Cada 5 min solo
# salud-base, que es barata. Si algo está fallando o avisado, o la base no contesta, se hace completa siempre.
$corrida = 0
if (Test-Path $estadoPath) { try { $corrida = [int]((Get-Content $estadoPath -Raw -Encoding UTF8 | ConvertFrom-Json).corrida) } catch {} }
$corrida = ($corrida + 1) % 3
$algoFalla = (@($estado.seguidas.Values | Where-Object { $_ -gt 0 }).Count -gt 0) -or ($estado.avisados.Count -gt 0) -or ($niveles['base'] -ne 'ok')
$completa = $Prueba -or $algoFalla -or ($corrida -eq 0)

if (-not $completa) { Escribe 'solo salud-base (revisión completa cada 15 min)' } else {
try {
  $s = PideJson "$script:hub/api/salud-sistema"
  $hubContesta = $true
  foreach ($c in $s.chequeos) { $niveles[$c.id] = $c.nivel; $mensajes[$c.id] = $c.mensaje }
} catch {
  $code = $null
  if ($_.Exception.Response) { $code = [int]$_.Exception.Response.StatusCode; $hubContesta = $true }
  if ($code -eq 401) { Escribe 'el hub rechazó el secreto (401): revisa SALUD_BOT_SECRET en Vercel y config.json' }
  elseif ($code) { Escribe "salud-sistema respondió $code" }
}
}

if (-not $hubContesta) {
  # ¿Es la laptop la que no tiene internet? Entonces no sabemos nada: no se cuenta como falla.
  $internet = $false
  foreach ($u in @('https://www.google.com/generate_204', 'https://www.microsoft.com')) {
    try { Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 10 -Method Head > $null; $internet = $true; break } catch {
      if ($_.Exception.Response) { $internet = $true; break }
    }
  }
  if (-not $internet) { Escribe 'sin internet en la laptop: no se revisa'; exit 0 }
  $niveles['hub'] = 'fail'; $mensajes['hub'] = "El hub ($script:hub) no contesta."
} else {
  $niveles['hub'] = 'ok'
}

# ---- Cambios --------------------------------------------------------------------------------------------------
$TITULOS = @{ hub = 'El hub (Vercel)'; base = 'Base de datos'; auth = 'Inicio de sesión'; maps = 'Google Maps'; correo = 'Correo (Resend)';
  cron = 'Tareas programadas'; tamano = 'Tamaño de la base'; conexiones = 'Conexiones'; errores = 'Errores de la app' }
$nuevas = @(); $recuperados = @()
foreach ($id in @($niveles.Keys)) {
  $n = $niveles[$id]
  if ($n -eq 'fail') {
    $estado.seguidas[$id] = 1 + [int]($estado.seguidas[$id])
    if ($estado.seguidas[$id] -ge $FALLAS_PARA_AVISAR -and $estado.avisados -notcontains $id) { $nuevas += $id; $estado.avisados += $id }
  } elseif ($n -eq 'ok' -or $n -eq 'warn') {
    $estado.seguidas[$id] = 0
    if ($estado.avisados -contains $id) { $recuperados += $id; $estado.avisados = @($estado.avisados | Where-Object { $_ -ne $id }) }
  }
  # «gris» (sin datos) no cambia nada.
}

$resumen = ($niveles.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ' '
Escribe "lectura: $resumen"

if ($nuevas.Count) {
  $texto = ($nuevas | ForEach-Object { "$($TITULOS[$_]): $($mensajes[$_])" }) -join "`n"
  Toast "RTG Hub: FALLA" $texto
  Escribe "FALLA nueva: $($nuevas -join ', ')"
}
if ($recuperados.Count) {
  Toast "RTG Hub: recuperado" (($recuperados | ForEach-Object { $TITULOS[$_] }) -join ', ')
  Escribe "recuperado: $($recuperados -join ', ')"
}

# ---- Correo y campana por el hub (con reintento si no se pudo) -----------------------------------------------
$estado.pendientes.fallan = @(@($estado.pendientes.fallan) + @($nuevas | Where-Object { $_ -ne 'hub' }) | Select-Object -Unique)
$estado.pendientes.recuperados = @(@($estado.pendientes.recuperados) + @($recuperados | Where-Object { $_ -ne 'hub' }) | Select-Object -Unique)
# Lo que se recuperó antes de avisar su falla ya no se manda como falla.
$estado.pendientes.fallan = @($estado.pendientes.fallan | Where-Object { $estado.avisados -contains $_ })
if (($estado.pendientes.fallan.Count -or $estado.pendientes.recuperados.Count) -and $niveles['hub'] -eq 'ok') {
  if ($Prueba) {
    Write-Host "[PRUEBA] se mandaría al hub: fallan=$($estado.pendientes.fallan -join ',') recuperados=$($estado.pendientes.recuperados -join ',')"
  } else {
    try {
      $cuerpo = @{ fallan = @($estado.pendientes.fallan); recuperados = @($estado.pendientes.recuperados) } | ConvertTo-Json -Compress
      $res = PideJson "$script:hub/api/salud-sistema/alerta" 'Post' $cuerpo
      Escribe "alerta al hub: correo=$($res.correo) campana=$($res.campana)"
      $estado.pendientes = @{ fallan = @(); recuperados = @() }
    } catch { Escribe "no se pudo avisar al hub (se reintenta): $($_.Exception.Message)" }
  }
}

if (-not $Prueba) {
  $estado.corrida = $corrida
  ($estado | ConvertTo-Json -Depth 5) | Set-Content -Path $estadoPath -Encoding UTF8
}
