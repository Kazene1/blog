"""SQLite 数据层：连接、事务、迁移、通用查询助手。

约定：
- 所有 SQL 都参数化；这里不拼接任何用户输入。
- 使用 `with db.connection() as conn:`，正常退出提交、异常回滚。
- 连接按需创建（WAL 模式下开销很小），避免线程本地池带来的生命周期问题。
"""

from __future__ import annotations

import sqlite3
from collections.abc import Iterable, Iterator, Sequence
from contextlib import contextmanager
from typing import Any

from .config import settings
from .schema import DEFAULT_SETTINGS, MIGRATIONS


def _configure(conn: sqlite3.Connection) -> None:
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA busy_timeout=5000")
    conn.execute("PRAGMA temp_store=MEMORY")


@contextmanager
def connection() -> Iterator[sqlite3.Connection]:
    """一次可提交/回滚的连接上下文。

    使用 Python 默认的延迟事务：第一条写语句开启事务，退出时统一 commit，
    异常时 rollback。只读操作不会白开事务。
    """
    conn = sqlite3.connect(settings.db_path, timeout=10)
    try:
        _configure(conn)
        yield conn
    except BaseException:
        try:
            conn.rollback()
        except sqlite3.Error:
            pass
        raise
    else:
        conn.commit()
    finally:
        conn.close()


def migrate() -> None:
    """把库升级到最新版本，并补齐默认设置。"""
    with connection() as conn:
        current = conn.execute("PRAGMA user_version").fetchone()[0]
        for version, sql in MIGRATIONS:
            if version <= current:
                continue
            if sql.strip():
                conn.executescript(sql)
            conn.execute(f"PRAGMA user_version={int(version)}")
        for key, value in DEFAULT_SETTINGS.items():
            conn.execute(
                "INSERT INTO settings(key, value) VALUES(?, ?) "
                "ON CONFLICT(key) DO NOTHING",
                (key, value),
            )


def query_all(conn: sqlite3.Connection, sql: str, params: Sequence[Any] = ()) -> list[sqlite3.Row]:
    return conn.execute(sql, params).fetchall()


def query_one(conn: sqlite3.Connection, sql: str, params: Sequence[Any] = ()) -> sqlite3.Row | None:
    return conn.execute(sql, params).fetchone()


def query_scalar(conn: sqlite3.Connection, sql: str, params: Sequence[Any] = (), default: Any = None) -> Any:
    row = conn.execute(sql, params).fetchone()
    if row is None or row[0] is None:
        return default
    return row[0]


def rows_to_dicts(rows: Iterable[sqlite3.Row]) -> list[dict[str, Any]]:
    return [dict(row) for row in rows]
