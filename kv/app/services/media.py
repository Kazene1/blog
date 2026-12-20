"""媒体文件：类型嗅探、落盘、读取与删除。

只允许图片（png/jpeg/gif/webp）。用魔术字节判断真实类型，不信任扩展名和
客户端提供的 Content-Type；文件名一律重新生成，杜绝路径穿越。
"""

from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, BinaryIO

from ..core import db
from ..core.config import settings
from ..domain import NotFoundError, ValidationError

_SIGNATURES: tuple[tuple[bytes, str, str], ...] = (
    (b"\x89PNG\r\n\x1a\n", "image/png", ".png"),
    (b"\xff\xd8\xff", "image/jpeg", ".jpg"),
    (b"GIF87a", "image/gif", ".gif"),
    (b"GIF89a", "image/gif", ".gif"),
)

_FILENAME_CLEAN = re.compile(r"[^\w.\-\u4e00-\u9fff]+")


class MediaError(ValidationError):
    """上传被拒绝（类型、大小、空文件）；由全局处理器映射成 400。"""


def _sniff(head: bytes) -> tuple[str, str] | None:
    for signature, mime, extension in _SIGNATURES:
        if head.startswith(signature):
            return mime, extension
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp", ".webp"
    return None


def save_upload(filename: str, stream: BinaryIO) -> dict[str, Any]:
    head = stream.read(16)
    signature = _sniff(head)
    if signature is None:
        raise MediaError("只支持 PNG / JPEG / GIF / WebP 图片")
    mime, extension = signature

    stored_name = f"{uuid.uuid4().hex}{extension}"
    target = settings.media_dir / stored_name
    size = 0
    with target.open("wb") as handle:
        handle.write(head)
        size += len(head)
        while True:
            chunk = stream.read(64 * 1024)
            if not chunk:
                break
            size += len(chunk)
            if size > settings.max_upload_bytes:
                handle.close()
                target.unlink(missing_ok=True)
                raise MediaError(f"文件超过 {settings.max_upload_mb} MB 限制")
            handle.write(chunk)
    if size == 0:
        target.unlink(missing_ok=True)
        raise MediaError("空文件")

    display_name = _FILENAME_CLEAN.sub("_", Path(filename or "image").name)[:120] or "image"
    created_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with db.connection() as conn:
        cur = conn.execute(
            "INSERT INTO media(filename, stored_name, mime, size, created_at) VALUES(?, ?, ?, ?, ?)",
            (display_name, stored_name, mime, size, created_at),
        )
        media_id = int(cur.lastrowid)
    return {
        "id": media_id,
        "filename": display_name,
        "mime": mime,
        "size": size,
        "url": f"/media/{media_id}",
        "created_at": created_at,
    }


def get(media_id: int) -> dict[str, Any] | None:
    with db.connection() as conn:
        row = db.query_one(conn, "SELECT * FROM media WHERE id = ?", (media_id,))
    return dict(row) if row else None


def path_of(record: dict[str, Any]) -> Path | None:
    """把 stored_name 解析成媒体目录内的真实文件，越界返回 None。"""
    root = settings.media_dir.resolve()
    try:
        path = (root / str(record["stored_name"])).resolve()
    except (OSError, ValueError):
        return None
    if path.parent != root or not path.is_file():
        return None
    return path


def list_all(limit: int = 200) -> list[dict[str, Any]]:
    with db.connection() as conn:
        rows = db.query_all(
            conn,
            "SELECT id, filename, mime, size, created_at FROM media "
            "ORDER BY created_at DESC, id DESC LIMIT ?",
            (limit,),
        )
    return [dict(row) for row in rows]


def delete(media_id: int) -> None:
    """删除文件与索引；不存在时抛 NotFoundError（由全局处理器转成 404）。"""
    record = get(media_id)
    if record is None:
        raise NotFoundError("文件不存在")
    path = path_of(record)
    if path is not None:
        path.unlink(missing_ok=True)
    with db.connection() as conn:
        conn.execute("DELETE FROM media WHERE id = ?", (media_id,))
