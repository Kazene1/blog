"""后台评论管理接口。"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query, Request, status
from pydantic import BaseModel, Field

from ..repositories import comments as comments_repo
from . import deps

router = APIRouter(prefix="/api/admin/comments", tags=["admin:comments"])


class StatusPayload(BaseModel):
    status: str = Field(min_length=1, max_length=20)


class BulkPayload(BaseModel):
    ids: list[int] = Field(default_factory=list, max_length=500)
    status: str = Field(min_length=1, max_length=20)


@router.get("")
def list_comments(
    request: Request,
    status_filter: str | None = Query(None, alias="status", max_length=20),
    limit: int = Query(200, ge=1, le=500),
) -> dict[str, object]:
    deps.require_user(request)
    return {
        "items": comments_repo.list_for_admin(status_filter, limit=limit),
        "counts": comments_repo.counts(),
    }


@router.put("/{comment_id}")
def update_comment(comment_id: int, payload: StatusPayload, request: Request) -> dict[str, object]:
    deps.require_user(request)
    if not comments_repo.set_status(comment_id, payload.status):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "状态不合法或评论不存在")
    return {"ok": True, "status": payload.status}


@router.post("/bulk")
def bulk_update(payload: BulkPayload, request: Request) -> dict[str, object]:
    deps.require_user(request)
    if not payload.ids:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "没有选中评论")
    changed = comments_repo.bulk_status(payload.ids, payload.status)
    return {"ok": True, "changed": changed, "counts": comments_repo.counts()}


@router.delete("/{comment_id}")
def delete_comment(comment_id: int, request: Request) -> dict[str, bool]:
    deps.require_user(request)
    if not comments_repo.delete(comment_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "评论不存在")
    return {"ok": True}
