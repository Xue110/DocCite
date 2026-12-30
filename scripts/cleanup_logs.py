"""审计与调用日志归档清理：默认只统计，传 --apply 才真正删除。

用法：
    python scripts/cleanup_logs.py --days 180          # 查看将清理多少条
    python scripts/cleanup_logs.py --days 180 --apply  # 执行清理
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

TABLES = ("usage_logs", "agent_action_logs", "vision_events", "system_logs")


async def cleanup(days: int, apply: bool) -> dict[str, int]:
    from sqlalchemy import text

    from app.bootstrap import start_database
    from app import db as db_module

    start_database()
    cutoff = datetime.now(timezone.utc) - timedelta(days=max(1, days))
    counts: dict[str, int] = {}
    async with db_module.SessionLocal() as db:
        for table in TABLES:
            row = (await db.execute(text(f"SELECT COUNT(*) FROM {table} WHERE created_at < :cutoff"), {"cutoff": cutoff})).scalar()
            counts[table] = int(row or 0)
            if apply and counts[table]:
                await db.execute(text(f"DELETE FROM {table} WHERE created_at < :cutoff"), {"cutoff": cutoff})
        if apply:
            await db.commit()
    return counts


def main() -> None:
    parser = argparse.ArgumentParser(description="清理过期的审计与调用日志")
    parser.add_argument("--days", type=int, default=180, help="保留最近多少天（默认 180）")
    parser.add_argument("--apply", action="store_true", help="实际执行删除；不传则仅统计")
    args = parser.parse_args()

    counts = asyncio.run(cleanup(args.days, args.apply))
    action = "已清理" if args.apply else "预计清理（未删除）"
    print(f"{action} {args.days} 天前的记录：")
    for table, count in counts.items():
        print(f"  {table}: {count}")
    if not args.apply:
        print("确认无误后追加 --apply 执行。")


if __name__ == "__main__":
    main()
