"""备份导出与恢复（JSON）。

只导出结构化数据（设置/文章/标签/评论/媒体元信息），不打包图片文件本身；
恢复时默认清空现有内容后写入，整个过程在一个事务里，失败即回滚。
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from ..core import db
from ..core.schema import DEFAULT_SETTINGS
from ..domain import ValidationError

BACKUP_VERSION = 1
MAX_IMPORT_BYTES = 20 * 1024 * 1024


class BackupError(ValidationError):
    """备份文件不合法；由全局处理器映射成 400。"""


def export_data() -> dict[str, Any]:
    with db.connection() as conn:
        settings_rows = db.query_all(conn, "SELECT key, value FROM settings")
        posts = db.query_all(conn, "SELECT * FROM posts ORDER BY id")
        tags = db.query_all(conn, "SELECT post_id, tag FROM post_tags ORDER BY post_id, tag")
        comments = db.query_all(
            conn,
            "SELECT post_id, author, email, website, content, status, ip, created_at "
            "FROM comments ORDER BY id",
        )
        media = db.query_all(
            conn,
            "SELECT filename, stored_name, mime, size, created_at FROM media ORDER BY id",
        )
    return {
        "format": "kv-backup",
        "version": BACKUP_VERSION,
        "exported_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "settings": {row["key"]: row["value"] for row in settings_rows},
        "posts": [dict(row) for row in posts],
        "post_tags": [dict(row) for row in tags],
        "comments": [dict(row) for row in comments],
        "media": [dict(row) for row in media],
    }


def _require(payload: dict[str, Any]) -> None:
    if payload.get("format") != "kv-backup":
        raise BackupError("不是 KV 备份文件")
    if int(payload.get("version") or 0) > BACKUP_VERSION:
        raise BackupError("备份版本高于当前程序，请先升级再恢复")
    for key in ("posts", "settings"):
        if key not in payload:
            raise BackupError(f"备份缺少字段：{key}")


def import_data(payload: dict[str, Any]) -> dict[str, int]:
    _require(payload)
    posts = payload.get("posts") or []
    tags = payload.get("post_tags") or []
    comments = payload.get("comments") or []
    media = payload.get("media") or []
    settings_values = payload.get("settings") or {}
    if not isinstance(posts, list) or not isinstance(settings_values, dict):
        raise BackupError("备份结构不正确")

    tag_map: dict[int, list[str]] = {}
    for row in tags:
        tag_map.setdefault(int(row["post_id"]), []).append(str(row["tag"])[:32])

    with db.connection() as conn:
        conn.execute("DELETE FROM comments")
        conn.execute("DELETE FROM post_tags")
        conn.execute("DELETE FROM posts")
        conn.execute("DELETE FROM media")
        conn.execute("DELETE FROM settings")

        for key, value in DEFAULT_SETTINGS.items():
            conn.execute("INSERT INTO settings(key, value) VALUES(?, ?)", (key, value))
        for key, value in settings_values.items():
            if key in DEFAULT_SETTINGS:
                conn.execute(
                    "INSERT INTO settings(key, value) VALUES(?, ?) "
                    "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (key, str(value)),
                )

        id_map: dict[int, int] = {}
        for post in posts:
            cur = conn.execute(
                "INSERT INTO posts(title, slug, summary, content_md, status, pinned, cover, "
                "views, created_at, updated_at, published_at) "
                "VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    str(post.get("title") or "无标题"),
                    str(post.get("slug") or f"post-{post.get('id', 0)}"),
                    str(post.get("summary") or ""),
                    str(post.get("content_md") or ""),
                    "published" if post.get("status") == "published" else "draft",
                    1 if post.get("pinned") else 0,
                    str(post.get("cover") or ""),
                    int(post.get("views") or 0),
                    str(post.get("created_at") or datetime.now(timezone.utc).isoformat(timespec="seconds")),
                    str(post.get("updated_at") or datetime.now(timezone.utc).isoformat(timespec="seconds")),
                    post.get("published_at"),
                ),
            )
            new_id = int(cur.lastrowid)
            if post.get("id") is not None:
                id_map[int(post["id"])] = new_id
            for tag in tag_map.get(int(post.get("id") or 0), []):
                conn.execute("INSERT OR IGNORE INTO post_tags(post_id, tag) VALUES(?, ?)", (new_id, tag))

        for comment in comments:
            post_id = id_map.get(int(comment.get("post_id") or 0))
            if post_id is None:
                continue
            conn.execute(
                "INSERT INTO comments(post_id, author, email, website, content, status, ip, created_at) "
                "VALUES(?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    post_id,
                    str(comment.get("author") or "匿名")[:60],
                    str(comment.get("email") or "")[:200],
                    str(comment.get("website") or "")[:300],
                    str(comment.get("content") or "")[:5000],
                    comment.get("status") if comment.get("status") in {"pending", "approved", "spam"} else "pending",
                    str(comment.get("ip") or "")[:64],
                    str(comment.get("created_at") or datetime.now(timezone.utc).isoformat(timespec="seconds")),
                ),
            )

        for item in media:
            conn.execute(
                "INSERT OR IGNORE INTO media(filename, stored_name, mime, size, created_at) "
                "VALUES(?, ?, ?, ?, ?)",
                (
                    str(item.get("filename") or "file")[:160],
                    str(item.get("stored_name") or "")[:120],
                    str(item.get("mime") or "application/octet-stream")[:100],
                    int(item.get("size") or 0),
                    str(item.get("created_at") or datetime.now(timezone.utc).isoformat(timespec="seconds")),
                ),
            )

    return {
        "posts": len(posts),
        "comments": len(comments),
        "media": len(media),
    }
