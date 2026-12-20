"""评论数据访问与审核。"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from ..core import db

STATUSES = ("pending", "approved", "spam")


def create(
    *,
    post_id: int,
    author: str,
    email: str,
    website: str,
    content: str,
    status: str,
    ip: str,
) -> dict[str, Any]:
    created_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with db.connection() as conn:
        cur = conn.execute(
            "INSERT INTO comments(post_id, author, email, website, content, status, ip, created_at) "
            "VALUES(?, ?, ?, ?, ?, ?, ?, ?)",
            (post_id, author, email, website, content, status, ip, created_at),
        )
        return {
            "id": int(cur.lastrowid),
            "post_id": post_id,
            "author": author,
            "content": content,
            "status": status,
            "created_at": created_at,
        }


def approved_for_post(post_id: int, limit: int = 200) -> list[dict[str, Any]]:
    with db.connection() as conn:
        rows = db.query_all(
            conn,
            "SELECT id, author, website, content, created_at FROM comments "
            "WHERE post_id = ? AND status = 'approved' ORDER BY created_at ASC, id ASC LIMIT ?",
            (post_id, limit),
        )
    return [dict(row) for row in rows]


def list_for_admin(status: str | None = None, limit: int = 200) -> list[dict[str, Any]]:
    where, params = "", []
    if status in STATUSES:
        where = "WHERE c.status = ?"
        params.append(status)
    with db.connection() as conn:
        rows = db.query_all(
            conn,
            f"SELECT c.id, c.post_id, c.author, c.email, c.website, c.content, c.status, "
            f"c.created_at, p.title AS post_title, p.slug AS post_slug "
            f"FROM comments c LEFT JOIN posts p ON p.id = c.post_id {where} "
            f"ORDER BY c.created_at DESC, c.id DESC LIMIT ?",
            [*params, limit],
        )
    return [dict(row) for row in rows]


def set_status(comment_id: int, status: str) -> bool:
    if status not in STATUSES:
        return False
    with db.connection() as conn:
        cur = conn.execute("UPDATE comments SET status = ? WHERE id = ?", (status, comment_id))
        return cur.rowcount > 0


def bulk_status(ids: list[int], status: str) -> int:
    if status not in STATUSES or not ids:
        return 0
    placeholders = ",".join("?" for _ in ids)
    with db.connection() as conn:
        cur = conn.execute(
            f"UPDATE comments SET status = ? WHERE id IN ({placeholders})",
            [status, *ids],
        )
        return cur.rowcount


def delete(comment_id: int) -> bool:
    with db.connection() as conn:
        cur = conn.execute("DELETE FROM comments WHERE id = ?", (comment_id,))
        return cur.rowcount > 0


def counts() -> dict[str, int]:
    with db.connection() as conn:
        rows = db.query_all(conn, "SELECT status, COUNT(*) AS n FROM comments GROUP BY status")
    data = {row["status"]: int(row["n"]) for row in rows}
    result = {status: data.get(status, 0) for status in STATUSES}
    result["total"] = sum(data.values())
    return result
