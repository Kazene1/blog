"""后台运维接口：统计、备份导出/恢复、Markdown 预览。"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from ..services import backup, markdown, media
from ..services import comments as comments_service
from ..services import posts as posts_service
from . import deps

router = APIRouter(prefix="/api/admin", tags=["admin:ops"])


class PreviewPayload(BaseModel):
    content_md: str = Field(default="", max_length=400_000)


@router.get("/stats")
def stats(request: Request) -> dict[str, object]:
    deps.require_user(request)
    return {
        "posts": posts_service.stats(),
        "comments": comments_service.counts(),
        "media": len(media.list_all()),
    }


@router.get("/backup")
def export_backup(request: Request) -> JSONResponse:
    deps.require_user(request)
    payload = backup.export_data()
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    return JSONResponse(
        payload,
        headers={"Content-Disposition": f'attachment; filename="kv-backup-{stamp}.json"'},
    )


@router.post("/restore")
def restore_backup(payload: dict[str, Any], request: Request) -> dict[str, object]:
    deps.require_user(request)
    return {"ok": True, "restored": backup.import_data(payload)}


@router.post("/preview")
def preview_markdown(payload: PreviewPayload, request: Request) -> dict[str, str]:
    deps.require_user(request)
    return {"html": markdown.render(payload.content_md)}
