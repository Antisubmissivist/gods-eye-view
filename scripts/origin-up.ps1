# Gods Eye View -- local origin keeper.
#
# WHY THIS EXISTS: antist.ai/gods-eye has no origin server of its own. Its origin is THIS
# machine: vite preview on 127.0.0.1:4173, exposed through a cloudflared tunnel
# (gev.antist.ai). Laptop off / process killed / rebooted => the public page 502s, and
# nothing on the Cloudflare side tells you why. So: keep both parts alive.
#
# Idempotent. Safe to run as often as you like.
#   powershell -ExecutionPolicy Bypass -File origin-up.ps1            # ensure once
#   powershell -ExecutionPolicy Bypass -File origin-up.ps1 -KeepAlive # ensure + watch every 5 min
#
# Started at logon by:
#   %APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\gods-eye-origin.vbs
# Kept alive every 5 min by scheduled task "gods-eye-origin-watchdog".
# Both go through scripts\origin-up-hidden.vbs (wscript, Run ..., 0, False).
# Do NOT call powershell.exe directly as the task action: -WindowStyle Hidden does
# NOT hide the console that Task Scheduler creates, so a blue window flashes every
# 5 minutes. wscript + window style 0 is what actually hides it.
#
# NOTE: keep this file ASCII-only. PowerShell 5.1 reads BOM-less files as ANSI/GBK,
# so non-ASCII comments can break parsing. Explanations live in the project skill doc.

param([switch]$KeepAlive)

$ErrorActionPreference = "Continue"

$ProjectDir = "C:\Users\Antist\Projects\sites\gods-eye-view"
$CloudflaredExe = "C:\Users\Antist\Projects\tools\cloudflared\cloudflared.exe"
$TokenFile = "C:\Users\Antist\.cloudflared\gods-eye-token.txt"
$LogDir = Join-Path $ProjectDir "logs"
$LogFile = Join-Path $LogDir "origin-up.log"
$Port = 4173

New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

function Write-Log($msg) {
	$line = "[{0}] {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $msg
	Add-Content -Path $LogFile -Value $line -Encoding UTF8
	Write-Output $line
}

# Keep the log from growing forever.
if ((Test-Path $LogFile) -and ((Get-Item $LogFile).Length -gt 2MB)) {
	Move-Item -Force -Path $LogFile -Destination "$LogFile.1"
}

function Ensure-Origin {
	# --- 1. vite preview (static build + /api middleware) ---
	$listening = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
	if ($listening) {
		Write-Log "ok: vite preview listening on $Port"
	} else {
		$dist = Join-Path $ProjectDir "dist\index.html"
		if (-not (Test-Path $dist)) {
			Write-Log "ABORT: $dist missing -- run 'npx vite build --base=/gods-eye/' in $ProjectDir"
		} else {
			Start-Process -FilePath "node" `
				-ArgumentList "node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", "$Port" `
				-WorkingDirectory $ProjectDir `
				-RedirectStandardOutput (Join-Path $LogDir "vite-preview.log") `
				-RedirectStandardError (Join-Path $LogDir "vite-preview.err.log") `
				-WindowStyle Hidden
			Write-Log "started: vite preview"
		}
	}

	# --- 1b. local admin entry (127.0.0.1:4174, loopback only) ---
	# The only entry point where the POWER UP (provider settings) panel can write .env:
	# it strips the /gods-eye prefix like the gateway does, and sends no proxy headers,
	# so the key-setup gate admits it. The tunnel path is refused by design.
	$adminListening = Get-NetTCPConnection -LocalPort 4174 -State Listen -ErrorAction SilentlyContinue
	if ($adminListening) {
		Write-Log "ok: admin entry listening on 4174"
	} else {
		Start-Process -FilePath "node" `
			-ArgumentList "scripts/admin-origin.mjs" `
			-WorkingDirectory $ProjectDir `
			-RedirectStandardOutput (Join-Path $LogDir "admin-origin.log") `
			-RedirectStandardError (Join-Path $LogDir "admin-origin.err.log") `
			-WindowStyle Hidden
		Write-Log "started: admin entry on 4174"
	}

	# --- 2. cloudflared tunnel ---
	$tunnel = Get-Process cloudflared -ErrorAction SilentlyContinue
	if ($tunnel) {
		Write-Log "ok: cloudflared running (pid $($tunnel.Id -join ','))"
	} elseif (-not (Test-Path $TokenFile)) {
		Write-Log "ABORT: tunnel token missing at $TokenFile"
	} else {
		$token = (Get-Content $TokenFile -Raw).Trim()
		Start-Process -FilePath $CloudflaredExe `
			-ArgumentList "tunnel", "run", "--token", $token `
			-RedirectStandardOutput (Join-Path $LogDir "cloudflared.log") `
			-RedirectStandardError (Join-Path $LogDir "cloudflared.err.log") `
			-WindowStyle Hidden
		Write-Log "started: cloudflared"
	}

	# --- 3. self-check against the local origin ---
	# Retry instead of a single fixed sleep: right after launch vite needs a few seconds
	# to bind, and a one-shot check writes a false FAILED into the log (seen 2026-09-22).
	$ok = $false
	for ($i = 1; $i -le 6; $i++) {
		Start-Sleep -Seconds 3
		try {
			$r = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/tomtom/status" -TimeoutSec 10 -UseBasicParsing
			Write-Log "self-check origin:$Port -> HTTP $($r.StatusCode) (attempt $i)"
			$ok = $true
			break
		} catch {
			if ($i -eq 6) { Write-Log "self-check origin:$Port FAILED after 6 attempts: $($_.Exception.Message)" }
		}
	}
	return $ok
}

Ensure-Origin

if ($KeepAlive) {
	Write-Log "keepalive loop started (every 5 min)"
	while ($true) {
		Start-Sleep -Seconds 300
		Ensure-Origin
	}
}
