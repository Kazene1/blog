"""管理员账号与会话。"""

from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Any

from ..core import db, security
from ..core.config import settings


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def count_users() -> int:
    with db.connection() as conn:
        return int(db.query_scalar(conn, "SELECT COUNT(*) FROM users", default=0))


def get_by_username(username: str) -> sqlite3.Row | None:
    with db.connection() as conn:
        return db.query_one(conn, "SELECT * FROM users WHERE username = ?", (username,))


def create_user(username: str, password: str) -> dict[str, Any]:
    username = username.strip()
    if not (3 <= len(username) <= 32):
        raise ValueError("用户名需要 3-32 个字符")
    if username.lower() in {"admin", "root", "administrator"} and len(username) < 3:
        raise ValueError("用户名太短")
    problem = security.password_problem(password)
    if problem:
        raise ValueError(problem)
    with db.connection() as conn:
        existing = db.query_scalar(conn, "SELECT 1 FROM users LIMIT 1")
        if existing:
            raise ValueError("管理员已存在")
        now = _now()
        cur = conn.execute(
            "INSERT INTO users(username, password_hash, created_at) VALUES(?, ?, ?)",
            (username, security.hash_password(password), now),
        )
        return {"id": cur.lastrowid, "username": username, "created_at": now}


def update_password(user_id: int, password: str) -> None:
    problem = security.password_problem(password)
    if problem:
        raise ValueError(problem)
    with db.connection() as conn:
        conn.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            (security.hash_password(password), user_id),
        )
        conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))


def touch_login(user_id: int) -> None:
    with db.connection() as conn:
        conn.execute("UPDATE users SET last_login_at = ? WHERE id = ?", (_now(), user_id))


def create_session(user_id: int, *, user_agent: str, ip: str) -> tuple[str, str]:
    token = security.new_session_token()
    expires = datetime.now(timezone.utc) + timedelta(hours=settings.session_ttl_hours)
    with db.connection() as conn:
        conn.execute(
            "INSERT INTO sessions(token_hash, user_id, created_at, expires_at, user_agent, ip) "
            "VALUES(?, ?, ?, ?, ?, ?)",
            (
                security.token_digest(token),
                user_id,
                _now(),
                expires.isoformat(timespec="seconds"),
                user_agent[:300],
                ip[:64],
            ),
        )
        conn.execute(
            "DELETE FROM sessions WHERE expires_at < ?",
            (datetime.now(timezone.utc).isoformat(timespec="seconds"),),
        )
    return token, expires.isoformat(timespec="seconds")


def session_user(token: str | None) -> dict[str, Any] | None:
    if not token:
        return None
    with db.connection() as conn:
        row = db.query_one(
            conn,
            "SELECT s.expires_at, u.id, u.username FROM sessions s "
            "JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?",
            (security.token_digest(token),),
        )
    if row is None:
        return None
    try:
        expires = datetime.fromisoformat(row["expires_at"])
    except ValueError:
        return None
    if expires <= datetime.now(timezone.utc):
        delete_session(token)
        return None
    return {"id": row["id"], "username": row["username"]}


def delete_session(token: str) -> None:
    with db.connection() as conn:
        conn.execute("DELETE FROM sessions WHERE token_hash = ?", (security.token_digest(token),))
