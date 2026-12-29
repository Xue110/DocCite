$ErrorActionPreference = "Stop"
$Runtime = Join-Path $env:LOCALAPPDATA "knowledge-workbench"
$Bin = Join-Path $Runtime "pginstall\bin"
$Data = Join-Path $Runtime "pgdata"
$Log = Join-Path $Runtime "postgres.log"
$Port = 5432

if (-not (Test-Path (Join-Path $Bin "pg_ctl.exe"))) {
  throw "未找到 PostgreSQL 程序，请先启动过一次后端以准备本地数据库程序。"
}
if (-not (Test-Path (Join-Path $Data "PG_VERSION"))) {
  throw "未找到数据库数据目录 $Data"
}

$listening = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if (-not $listening) {
  & (Join-Path $Bin "pg_ctl.exe") start -D $Data -l $Log -o "-p $Port" -w
}

$psql = Join-Path $Bin "psql.exe"
& $psql -h 127.0.0.1 -p $Port -U postgres -d postgres -c "SELECT 1" | Out-Null
Write-Host "PostgreSQL 已在 127.0.0.1:$Port 运行"
