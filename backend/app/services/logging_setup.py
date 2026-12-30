"""日志落盘：控制台输出 + 按大小轮转的日志文件，便于后台查看与排障。"""

from __future__ import annotations

import logging
import os
from logging.handlers import RotatingFileHandler
from pathlib import Path

from app.config import BACKEND_DIR

LOG_FORMAT = "%(asctime)s %(levelname)s [%(name)s] %(message)s"
MAX_BYTES = 5 * 1024 * 1024
BACKUP_COUNT = 5

_file_handler: RotatingFileHandler | None = None


def log_dir() -> Path:
    raw = os.environ.get("DOCCITE_LOG_DIR", "").strip()
    path = Path(raw) if raw else BACKEND_DIR / "logs"
    path.mkdir(parents=True, exist_ok=True)
    return path


def log_file_path() -> Path:
    return log_dir() / "doccite.log"


def setup_logging(level: int = logging.INFO) -> Path:
    """初始化全局日志：控制台 + 轮转文件（doccite.log，单文件 5MB，保留 5 份）。"""
    global _file_handler
    logging.basicConfig(level=level, format=LOG_FORMAT)
    root = logging.getLogger()
    root.setLevel(level)
    path = log_file_path()
    if _file_handler is not None and getattr(_file_handler, "baseFilename", "") == str(path.resolve()):
        return path
    handler = RotatingFileHandler(path, maxBytes=MAX_BYTES, backupCount=BACKUP_COUNT, encoding="utf-8")
    handler.setFormatter(logging.Formatter(LOG_FORMAT))
    handler.setLevel(level)
    root.addHandler(handler)
    # uvicorn 的顶层 logger 默认不向 root 传播，单独挂在 "uvicorn" 上即可覆盖 error / access 子 logger
    uvicorn_logger = logging.getLogger("uvicorn")
    if not any(isinstance(item, RotatingFileHandler) for item in uvicorn_logger.handlers):
        uvicorn_logger.addHandler(handler)
    _file_handler = handler
    return path


def tail_log_lines(lines: int = 200) -> list[str]:
    """读取日志文件最后若干行（不影响正在写入的进程）。"""
    path = log_file_path()
    if not path.exists():
        return []
    limit = max(1, min(lines, 1000))
    try:
        with path.open("r", encoding="utf-8", errors="ignore") as handle:
            from collections import deque

            return list(deque(handle, maxlen=limit))
    except OSError:
        return []
