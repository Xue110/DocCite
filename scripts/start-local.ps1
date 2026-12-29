$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Python = "D:\后端\python\.venv\Scripts\python.exe"
if (-not (Test-Path $Python)) {
  $Python = "python"
}

Write-Host "使用本机 MySQL localhost:3306 / doccite"

Write-Host "启动后端 http://127.0.0.1:8000"
Start-Process -FilePath $Python -ArgumentList "-m","uvicorn","app.main:app","--host","127.0.0.1","--port","8000" -WorkingDirectory (Join-Path $Root "backend") -WindowStyle Minimized

Write-Host "启动前端 http://127.0.0.1:5173"
Set-Location (Join-Path $Root "frontend")
if (-not (Test-Path "node_modules")) {
  npm install
}
npm run dev -- --host 127.0.0.1 --port 5173
