' Gods Eye View -- hidden launcher for origin-rebuild.ps1.
'
' WHY: key-setup.js must start the rebuild asynchronously from the running
' preview server. On this machine a Node async spawn of powershell.exe silently
' never runs the script (sync spawn works; tested 2026-09-23), while wscript.exe
' started async does. So the save handler starts wscript, and wscript starts
' PowerShell hidden (window style 0), same as origin-up-hidden.vbs.
Option Explicit
Dim sh
Set sh = CreateObject("WScript.Shell")
sh.Run "powershell.exe -ExecutionPolicy Bypass -WindowStyle Hidden -NonInteractive -File ""C:\Users\Antist\Projects\sites\gods-eye-view\scripts\origin-rebuild.ps1""", 0, False
