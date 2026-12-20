"""后台媒体库接口。"""

from __future__ import annotations

from fastapi import APIRouter, File, HTTPException, Request, UploadFile, status

from ..services import media
from . import deps

router = APIRouter(prefix="/api/admin/media", tags=["admin:media"])


@router.get("")
def list_media(request: Request) -> dict[str, object]:
    deps.require_user(request)
    items = media.list_all()
    for item in items:
        item["url"] = f"/media/{item['id']}"
    return {"items": items, "total": len(items)}


@router.post("", status_code=status.HTTP_201_CREATED)
async def upload_media(request: Request, file: UploadFile = File(...)) -> dict[str, object]:
    deps.require_user(request)
    try:
        record = media.save_upload(file.filename or "image", file.file)
    except media.MediaError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    finally:
        await file.close()
    return {"ok": True, "media": record}


@router.delete("/{media_id}")
def delete_media(media_id: int, request: Request) -> dict[str, bool]:
    deps.require_user(request)
    if not media.delete(media_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "文件不存在")
    return {"ok": True}
