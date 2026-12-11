' Lanza salud-bot.ps1 sin ventana (el Programador de tareas lo llama cada 5 minutos).
Set sh = CreateObject("WScript.Shell")
carpeta = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
sh.Run "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & carpeta & "\salud-bot.ps1""", 0, False
