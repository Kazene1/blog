"""文章数据访问：分页、标签、搜索、上下篇、草稿/发布。"""

from __future__ import annotations

import sqlite3
from collections.abc import Iterable
from datetime import datetime, timezone
from typing import Any

from ..core import db


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _post_row(conn: sqlite3.Connection, post_id: int) -> sqlite3.Row | None:
    return db.query_one(conn, "SELECT * FROM posts WHERE id = ?", (post_id,))


def get_by_slug(slug: str) -> dict[str, Any] | None:
    with db.connection() as conn:
        row = db.query_one(conn, "SELECT * FROM posts WHERE slug = ?", (slug,))
        if row is None:
            return None
        post = dict(row)
        post["tags"] = tags_of(conn, post["id"])
        return post


def get_by_id(post_id: int) -> dict[str, Any] | None:
    with db.connection() as conn:
        row = _post_row(conn, post_id)
        if row is None:
            return None
        post = dict(row)
        post["tags"] = tags_of(conn, post["id"])
        return post


def tags_of(conn: sqlite3.Connection, post_id: int) -> list[str]:
    rows = db.query_all(conn, "SELECT tag FROM post_tags WHERE post_id = ? ORDER BY tag", (post_id,))
    return [row["tag"] for row in rows]


def tags_for(conn: sqlite3.Connection, post_ids: Iterable[int]) -> dict[int, list[str]]:
    ids = list(post_ids)
    if not ids:
        return {}
    placeholders = ",".join("?" for _ in ids)
    rows = db.query_all(
        conn,
        f"SELECT post_id, tag FROM post_tags WHERE post_id IN ({placeholders}) ORDER BY tag",
        ids,
    )
    result: dict[int, list[str]] = {post_id: [] for post_id in ids}
    for row in rows:
        result[row["post_id"]].append(row["tag"])
    return result


def list_published(
    *,
    page: int = 1,
    per_page: int = 10,
    tag: str | None = None,
    query: str | None = None,
) -> tuple[list[dict[str, Any]], int]:
    where = ["p.status = 'published'"]
    params: list[Any] = []
    if tag:
        where.append("EXISTS (SELECT 1 FROM post_tags t WHERE t.post_id = p.id AND t.tag = ?)")
        params.append(tag)
    text = (query or "").strip()
    if text:
        where.append("(p.title LIKE ? OR p.summary LIKE ? OR p.content_md LIKE ?)")
        like = f"%{text}%"
        params.extend([like, like, like])
    clause = " AND ".join(where)
    page = max(1, page)
    per_page = max(1, min(50, per_page))
    offset = (page - 1) * per_page
    with db.connection() as conn:
        total = int(db.query_scalar(conn, f"SELECT COUNT(*) FROM posts p WHERE {clause}", params, default=0))
        rows = db.query_all(
            conn,
            f"SELECT p.id, p.title, p.slug, p.summary, p.cover, p.views, p.pinned, "
            f"p.created_at, p.updated_at, p.published_at "
            f"FROM posts p WHERE {clause} "
            f"ORDER BY p.pinned DESC, COALESCE(p.published_at, p.created_at) DESC, p.id DESC "
            f"LIMIT ? OFFSET ?",
            [*params, per_page, offset],
        )
        tag_map = tags_for(conn, [row["id"] for row in rows])
    items = []
    for row in rows:
        item = dict(row)
        item["tags"] = tag_map.get(item["id"], [])
        items.append(item)
    return items, total


def tag_cloud(limit: int = 100) -> list[dict[str, Any]]:
    with db.connection() as conn:
        rows = db.query_all(
            conn,
            "SELECT t.tag AS name, COUNT(*) AS count FROM post_tags t "
            "JOIN posts p ON p.id = t.post_id WHERE p.status = 'published' "
            "GROUP BY t.tag ORDER BY count DESC, name LIMIT ?",
            (limit,),
        )
    return [dict(row) for row in rows]


def neighbours(post: dict[str, Any]) -> dict[str, Any]:
    """上下篇：按 (发布时间, id) 排序，同一秒发布的文章也不会互相丢失。"""
    key = post.get("published_at") or post.get("created_at")
    order = "COALESCE(published_at, created_at), id"
    with db.connection() as conn:
        newer = db.query_one(
            conn,
            "SELECT slug, title FROM posts WHERE status = 'published' AND id != ? AND "
            f"(({order}) > (?, ?)) ORDER BY {order} ASC LIMIT 1",
            (post["id"], key, post["id"]),
        )
        older = db.query_one(
            conn,
            "SELECT slug, title FROM posts WHERE status = 'published' AND id != ? AND "
            f"(({order}) < (?, ?)) ORDER BY {order} DESC LIMIT 1",
            (post["id"], key, post["id"]),
        )
    return {
        "newer": dict(newer) if newer else None,
        "older": dict(older) if older else None,
    }


def increment_views(post_id: int) -> None:
    with db.connection() as conn:
        conn.execute("UPDATE posts SET views = views + 1 WHERE id = ?", (post_id,))


def create(data: dict[str, Any], tags: list[str]) -> int:
    ts = now_iso()
    published_at = ts if data.get("status") == "published" else None
    with db.connection() as conn:
        cur = conn.execute(
            "INSERT INTO posts(title, slug, summary, content_md, status, pinned, cover, "
            "created_at, updated_at, published_at) "
            "VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                data["title"],
                data["slug"],
                data.get("summary", ""),
                data.get("content_md", ""),
                data.get("status", "draft"),
                1 if data.get("pinned") else 0,
                data.get("cover", ""),
                ts,
                ts,
                published_at,
            ),
        )
        post_id = int(cur.lastrowid)
        _set_tags(conn, post_id, tags)
    return post_id


def update(post_id: int, data: dict[str, Any], tags: list[str]) -> bool:
    existing = get_by_id(post_id)
    if existing is None:
        return False
    status = data.get("status", existing["status"])
    published_at = existing["published_at"]
    if status == "published" and not published_at:
        published_at = now_iso()
    if status == "draft":
        published_at = None
    with db.connection() as conn:
        conn.execute(
            "UPDATE posts SET title = ?, slug = ?, summary = ?, content_md = ?, status = ?, "
            "pinned = ?, cover = ?, updated_at = ?, published_at = ? WHERE id = ?",
            (
                data.get("title", existing["title"]),
                data.get("slug", existing["slug"]),
                data.get("summary", existing["summary"]),
                data.get("content_md", existing["content_md"]),
                status,
                1 if data.get("pinned", existing["pinned"]) else 0,
                data.get("cover", existing["cover"]),
                now_iso(),
                published_at,
                post_id,
            ),
        )
        _set_tags(conn, post_id, tags)
    return True


def set_status(post_id: int, status: str) -> bool:
    if status not in {"draft", "published"}:
        return False
    published_at = now_iso() if status == "published" else None
    with db.connection() as conn:
        row = _post_row(conn, post_id)
        if row is None:
            return False
        if status == "published" and row["published_at"]:
            published_at = row["published_at"]
        conn.execute(
            "UPDATE posts SET status = ?, published_at = ?, updated_at = ? WHERE id = ?",
            (status, published_at, now_iso(), post_id),
        )
    return True


def set_pinned(post_id: int, pinned: bool) -> bool:
    with db.connection() as conn:
        cur = conn.execute("UPDATE posts SET pinned = ? WHERE id = ?", (1 if pinned else 0, post_id))
        return cur.rowcount > 0


def delete(post_id: int) -> bool:
    with db.connection() as conn:
        cur = conn.execute("DELETE FROM posts WHERE id = ?", (post_id,))
        return cur.rowcount > 0


def slug_taken(slug: str, exclude_id: int | None = None) -> bool:
    with db.connection() as conn:
        if exclude_id is None:
            return db.query_scalar(conn, "SELECT 1 FROM posts WHERE slug = ?", (slug,)) is not None
        return db.query_scalar(
            conn, "SELECT 1 FROM posts WHERE slug = ? AND id != ?", (slug, exclude_id)
        ) is not None


def unique_slug(base: str, exclude_id: int | None = None) -> str:
    candidate = base or "post"
    index = 2
    while slug_taken(candidate, exclude_id):
        candidate = f"{base}-{index}"
        index += 1
    return candidate


def _set_tags(conn: sqlite3.Connection, post_id: int, tags: list[str]) -> None:
    conn.execute("DELETE FROM post_tags WHERE post_id = ?", (post_id,))
    cleaned = []
    for tag in tags:
        tag = tag.strip()
        if tag and tag not in cleaned:
            cleaned.append(tag[:32])
    for tag in cleaned[:20]:
        conn.execute("INSERT OR IGNORE INTO post_tags(post_id, tag) VALUES(?, ?)", (post_id, tag))


def admin_list(*, status: str | None = None, query: str | None = None) -> list[dict[str, Any]]:
    where, params = [], []
    if status in {"draft", "published"}:
        where.append("p.status = ?")
        params.append(status)
    if query:
        where.append("p.title LIKE ?")
        params.append(f"%{query.strip()}%")
    clause = f"WHERE {' AND '.join(where)}" if where else ""
    with db.connection() as conn:
        rows = db.query_all(
            conn,
            f"SELECT p.id, p.title, p.slug, p.status, p.pinned, p.views, p.created_at, "
            f"p.updated_at, p.published_at FROM posts p {clause} "
            f"ORDER BY p.updated_at DESC, p.id DESC",
            params,
        )
        tag_map = tags_for(conn, [row["id"] for row in rows])
    items = []
    for row in rows:
        item = dict(row)
        item["tags"] = tag_map.get(item["id"], [])
        items.append(item)
    return items


def counts() -> dict[str, int]:
    with db.connection() as conn:
        return {
            "posts": int(db.query_scalar(conn, "SELECT COUNT(*) FROM posts", default=0)),
            "published": int(
                db.query_scalar(conn, "SELECT COUNT(*) FROM posts WHERE status = 'published'", default=0)
            ),
            "drafts": int(
                db.query_scalar(conn, "SELECT COUNT(*) FROM posts WHERE status = 'draft'", default=0)
            ),
            "comments": int(db.query_scalar(conn, "SELECT COUNT(*) FROM comments", default=0)),
            "pending_comments": int(
                db.query_scalar(conn, "SELECT COUNT(*) FROM comments WHERE status = 'pending'", default=0)
            ),
            "media": int(db.query_scalar(conn, "SELECT COUNT(*) FROM media", default=0)),
            "views": int(db.query_scalar(conn, "SELECT COALESCE(SUM(views), 0) FROM posts", default=0)),
        }
