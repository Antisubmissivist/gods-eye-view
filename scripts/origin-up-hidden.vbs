' Gods Eye View -- hidden launcher for origin-up.ps1.
'
' WHY: Task Scheduler launches this via wscript.exe. Running
'   powershell.exe ... -WindowStyle Hidden
' directly as the task action still pops a VISIBLE console window every 5 minutes
' (the console is created by conhost before PowerShell applies the window style).
' wscript is a GUI sub-system app, and WshShell.Run with window style 0 starts the
' child with SW_HIDE, so nothing flashes.
Option Explicit
Dim sh
Set sh = CreateObject("WScript.Shell")
sh.Run "powershell.exe -ExecutionPolicy Bypass -WindowStyle Hidden -NonInteractive -File ""C:\Users\Antist\Projects\sites\gods-eye-view\scripts\origin-up.ps1""", 0, False
