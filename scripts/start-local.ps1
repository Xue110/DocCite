$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Python = "D://后端//python//.venv//Scripts//python.exe"
if (-not (Test-Path $Python)) {
  $Python = "python"
}

Write-Host "使用本机 MySQL localhost:3306 / doccite"

if (-not (Test-Path (Join-Path $Root "node_modules"))) {
  Write-Host "安装前端工作区依赖"
  Set-Location $Root
  npm install
}

Write-Host "启动后端 http://127.0.0.1:8000"
Start-Process -FilePath $Python -ArgumentList "-m","uvicorn","app.main:app","--host","127.0.0.1","--port","8000" -WorkingDirectory (Join-Path $Root "api") -WindowStyle Minimized

Write-Host "启动后台管理端 http://127.0.0.1:5174"
Start-Process -FilePath "npm.cmd" -ArgumentList "run","dev","--workspace","back-ui","--","--host","127.0.0.1","--port","5174" -WorkingDirectory $Root -WindowStyle Minimized

Write-Host "启动前台用户端 http://127.0.0.1:5173"
Set-Location (Join-Path $Root "front-ui")
npm run dev -- --host 127.0.0.1 --port 5173
