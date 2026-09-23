# Gods Eye View -- rebuild + restart the origin after a browser-side key changes.
#
# Launched detached by the POWER UP save handler (server/standalone/key-setup.js)
# when GOOGLE_MAPS_API_KEY or CESIUM_ION_TOKEN is saved: those keys are baked into
# the JS bundle at build time, and `vite preview` cannot restart itself.
# Order: build (old preview keeps answering /api meanwhile) -> stop preview on 4173
# -> origin-up.ps1 starts a fresh preview that also re-reads .env.
#
# NOTE: keep this file ASCII-only (PowerShell 5.1 reads BOM-less files as GBK).

$ErrorActionPreference = "Continue"
$ProjectDir = "C:\Users\Antist\Projects\sites\gods-eye-view"
$LogDir = Join-Path $ProjectDir "logs"
$LogFile = Join-Path $LogDir "origin-up.log"
$Lock = Join-Path $LogDir "rebuild.lock"
$Port = 4173

function Write-Log($msg) {
	$line = "[{0}] rebuild: {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $msg
	Add-Content -Path $LogFile -Value $line -Encoding UTF8
}

# One rebuild at a time; a stale lock (> 10 min) is ignored.
if ((Test-Path $Lock) -and ((Get-Date) - (Get-Item $Lock).LastWriteTime).TotalMinutes -lt 10) {
	Write-Log "skip: another rebuild is running"
	exit 0
}
Set-Content -Path $Lock -Value $PID

try {
	Start-Sleep -Seconds 1
	Set-Location $ProjectDir
	Write-Log "start: vite build"
	& node node_modules/vite/bin/vite.js build --base=/gods-eye/ *> (Join-Path $LogDir "rebuild.log")
	if ($LASTEXITCODE -ne 0) {
		Write-Log "FAIL: vite build exit $LASTEXITCODE (see logs/rebuild.log); preview left running"
		exit 1
	}
	Write-Log "ok: build done, restarting preview"
	$conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
	foreach ($c in $conn) { Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue }
	Start-Sleep -Seconds 1
	& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $ProjectDir "scripts\origin-up.ps1")
	Write-Log "done"
} finally {
	Remove-Item -Force $Lock -ErrorAction SilentlyContinue
}
