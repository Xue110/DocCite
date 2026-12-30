"""数据库备份脚本：按 DATABASE_URL 调用 mysqldump/pg_dump 并压缩归档。

用法：
    python scripts/backup_db.py                # 备份到 backups/，默认保留 14 份
    python scripts/backup_db.py --keep 30
"""

from __future__ import annotations

import argparse
import gzip
import os
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "api"))


def parse_db_url(url: str) -> dict:
    parsed = urlparse(url)
    return {
        "scheme": parsed.scheme.split("+")[0],
        "user": unquote(parsed.username or ""),
        "password": unquote(parsed.password or ""),
        "host": parsed.hostname or "127.0.0.1",
        "port": parsed.port or (3306 if parsed.scheme.startswith("mysql") else 5432),
        "database": parsed.path.lstrip("/") or "doccite",
    }


def backup(db_url: str, output_dir: Path, keep: int) -> Path:
    info = parse_db_url(db_url)
    output_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    target = output_dir / f"doccite_{stamp}.sql.gz"
    env = os.environ.copy()

    if info["scheme"] == "mysql":
        dump = shutil.which("mysqldump")
        if not dump:
            raise RuntimeError("未找到 mysqldump，请确保 MySQL 客户端工具在 PATH 中")
        env["MYSQL_PWD"] = info["password"]
        cmd = [
            dump,
            "-h", info["host"],
            "-P", str(info["port"]),
            "-u", info["user"],
            "--single-transaction",
            "--default-character-set=utf8mb4",
            info["database"],
        ]
    elif info["scheme"] in {"postgresql", "postgres"}:
        dump = shutil.which("pg_dump")
        if not dump:
            raise RuntimeError("未找到 pg_dump，请确保 PostgreSQL 客户端工具在 PATH 中")
        env["PGPASSWORD"] = info["password"]
        cmd = [
            dump,
            "-h", info["host"],
            "-p", str(info["port"]),
            "-U", info["user"],
            "-d", info["database"],
            "--no-owner",
        ]
    else:
        raise RuntimeError(f"暂不支持的数据库类型：{info['scheme']}")

    with gzip.open(target, "wb") as compressed:
        proc = subprocess.run(cmd, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if proc.returncode != 0:
            target.unlink(missing_ok=True)
            raise RuntimeError(f"备份失败：{proc.stderr.decode('utf-8', errors='ignore')[:500]}")
        compressed.write(proc.stdout)

    archives = sorted(output_dir.glob("doccite_*.sql.gz"), key=lambda p: p.stat().st_mtime, reverse=True)
    for stale in archives[keep:]:
        stale.unlink()
    return target


def main() -> None:
    parser = argparse.ArgumentParser(description="备份 DocCite 数据库")
    parser.add_argument("--keep", type=int, default=14, help="保留最近多少份备份（默认 14）")
    parser.add_argument("--dir", default=str(ROOT / "backups"), help="备份目录")
    args = parser.parse_args()

    from app.core.config import get_settings

    url = get_settings().database_url
    if not url:
        raise RuntimeError("请先配置 DATABASE_URL")
    path = backup(url, Path(args.dir), max(1, args.keep))
    print(f"备份完成：{path}（{path.stat().st_size / 1024:.1f} KB）")


if __name__ == "__main__":
    main()
