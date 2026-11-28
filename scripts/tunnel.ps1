# npm run tunnel  (Windows PowerShell 5.1+)
# Starts a cloudflared quick tunnel for http://localhost:4000, reads the generated https URL from
# its log, writes it into apps/api/.env as API_BASE_URL (the running API hot-reloads it, no restart)
# and prints it big + as a QR code. Keep this window open; Ctrl+C stops the tunnel.
$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$port = 4000
$envFile = Join-Path (Join-Path (Join-Path $root "apps") "api") ".env"
if (Test-Path $envFile) {
  $line = Select-String -Path $envFile -Pattern '^PORT=(\d+)' | Select-Object -First 1
  if ($line) { $port = [int]$line.Matches[0].Groups[1].Value }
}

$cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
$exe = if ($cmd) { $cmd.Source } else { Join-Path ${env:ProgramFiles(x86)} "cloudflared\cloudflared.exe" }
if (-not (Test-Path $exe)) {
  Write-Host "cloudflared not found. Install it: winget install --id Cloudflare.cloudflared" -ForegroundColor Red
  exit 1
}

$log = Join-Path ([System.IO.Path]::GetTempPath()) ("vyaparai-tunnel-" + [guid]::NewGuid().ToString("N") + ".log")
Write-Host "Starting cloudflared quick tunnel -> http://localhost:$port ..." -ForegroundColor Cyan
# cloudflared logs to stderr; the URL appears there as https://<words>.trycloudflare.com
$proc = Start-Process -FilePath $exe -ArgumentList @("tunnel", "--no-autoupdate", "--url", "http://localhost:$port") `
  -RedirectStandardError $log -RedirectStandardOutput "$log.out" -NoNewWindow -PassThru

try {
  $url = $null
  for ($i = 0; $i -lt 60 -and -not $url; $i++) {
    Start-Sleep -Milliseconds 500
    if ($proc.HasExited) { break }
    if (Test-Path $log) {
      $m = Select-String -Path $log -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1
      if ($m) { $url = $m.Matches[0].Value }
    }
  }
  if (-not $url) {
    Write-Host "No tunnel URL after 30 s. cloudflared log:" -ForegroundColor Red
    if (Test-Path $log) { Get-Content $log -Tail 20 }
    exit 1
  }

  & npm --prefix (Join-Path $root "apps\api") run tunnel:url -- $url
  Write-Host "Tunnel is up. Ctrl+C to stop it (the URL changes on every start)." -ForegroundColor Green
  Wait-Process -Id $proc.Id
} finally {
  if (-not $proc.HasExited) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
  Remove-Item $log, "$log.out" -ErrorAction SilentlyContinue
}
