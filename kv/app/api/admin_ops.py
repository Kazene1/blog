"""后台运维接口：统计、备份导出、备份恢复。"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from ..repositories import comments as comments_repo
from ..repositories import posts as posts_repo
from ..services import backup, markdown
from . import deps

router = APIRouter(prefix="/api/admin", tags=["admin:ops"])


@router.get("/stats")
def stats(request: Request) -> dict[str, object]:
    deps.require_user(request)
    return {
        "posts": posts_repo.counts(),
        "comments": comments_repo.counts(),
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
    try:
        result = backup.import_data(payload)
    except backup.BackupError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    return {"ok": True, "restored": result}


class PreviewPayload(BaseModel):
    content_md: str = Field(default="", max_length=400_000)


@router.post("/preview")
def preview_markdown(payload: PreviewPayload, request: Request) -> dict[str, str]:
    """后台编辑器预览：返回与前台完全一致的渲染结果。"""
    deps.require_user(request)
    return {"html": markdown.render(payload.content_md)}
