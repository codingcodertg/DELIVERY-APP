# =====================================================================================================
# Instala (o quita) el bot de salud de RTG Hub en ESTA laptop. Correr DESPUÉS de fusionar el PR, aplicar la 397 y
# poner SALUD_BOT_SECRET en Vercel.
#
#   powershell -ExecutionPolicy Bypass -File instalar-tarea.ps1            # instala / actualiza
#   powershell -ExecutionPolicy Bypass -File instalar-tarea.ps1 -Quitar    # quita la tarea (deja la carpeta)
#
# Qué hace:
#   1. Copia salud-bot.ps1 y ejecuta-oculto.vbs a C:\CLAUDE\salud-bot.
#   2. Si no hay config.json, pide el secreto (el mismo valor de SALUD_BOT_SECRET en Vercel) y lo guarda CIFRADO con
#      DPAPI: solo este usuario de Windows en esta laptop lo puede leer.
#   3. Corre una prueba (-Prueba: no avisa a nadie) para ver que el hub contesta y acepta el secreto.
#   4. Registra la tarea «RTG Hub - Bot de salud»: cada 5 minutos, con el usuario actual y SOLO con la sesión abierta
#      (las notificaciones de Windows necesitan la sesión), sin ventana (wscript + .vbs), máximo 2 minutos por corrida,
#      sin encimarse, y también con batería.
# =====================================================================================================
param([switch]$Quitar, [string]$Hub = 'https://rtg-hub.vercel.app')

$ErrorActionPreference = 'Stop'
$NOMBRE = 'RTG Hub - Bot de salud'
$destino = 'C:\CLAUDE\salud-bot'

if ($Quitar) {
  Unregister-ScheduledTask -TaskName $NOMBRE -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Tarea quitada. La carpeta $destino queda (bórrala a mano si quieres)."
  exit 0
}

New-Item -ItemType Directory -Force -Path $destino > $null
Copy-Item -Force (Join-Path $PSScriptRoot 'salud-bot.ps1') $destino
Copy-Item -Force (Join-Path $PSScriptRoot 'ejecuta-oculto.vbs') $destino

$cfgPath = Join-Path $destino 'config.json'
if (-not (Test-Path $cfgPath)) {
  $ss = Read-Host 'Pega el valor de SALUD_BOT_SECRET (el mismo que en Vercel)' -AsSecureString
  @{ hub = $Hub; secretoCifrado = (ConvertFrom-SecureString $ss) } | ConvertTo-Json | Set-Content -Path $cfgPath -Encoding UTF8
  Write-Host "Guardado (cifrado) en $cfgPath"
}

Write-Host '--- Prueba (no avisa a nadie) ---'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $destino 'salud-bot.ps1') -Prueba

$accion = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ('"' + (Join-Path $destino 'ejecuta-oculto.vbs') + '"')
$disparo = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
$usuario = "$env:USERDOMAIN\$env:USERNAME"
$quien = New-ScheduledTaskPrincipal -UserId $usuario -LogonType Interactive -RunLevel Limited
$ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 2)
Register-ScheduledTask -TaskName $NOMBRE -Action $accion -Trigger $disparo -Principal $quien -Settings $ajustes `
  -Description 'Revisa la salud de RTG Hub cada 5 min y avisa (Windows + correo + campana) solo cuando algo cambia.' -Force > $null
Write-Host "Listo: «$NOMBRE» corre cada 5 minutos. Registro: $destino\salud-bot.log"
