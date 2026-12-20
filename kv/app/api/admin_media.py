"""后台媒体库接口。"""

from __future__ import annotations

from fastapi import APIRouter, File, Request, UploadFile, status

from ..services import media as service
from . import deps

router = APIRouter(prefix="/api/admin/media", tags=["admin:media"])


@router.get("")
def list_media(request: Request) -> dict[str, object]:
    deps.require_user(request)
    items = service.list_all()
    for item in items:
        item["url"] = f"/media/{item['id']}"
    return {"items": items, "total": len(items)}


@router.post("", status_code=status.HTTP_201_CREATED)
async def upload_media(request: Request, file: UploadFile = File(...)) -> dict[str, object]:
    deps.require_user(request)
    try:
        record = service.save_upload(file.filename or "image", file.file)
    finally:
        await file.close()
    return {"ok": True, "media": record}


@router.delete("/{media_id}")
def delete_media(media_id: int, request: Request) -> dict[str, bool]:
    deps.require_user(request)
    service.delete(media_id)
    return {"ok": True}
