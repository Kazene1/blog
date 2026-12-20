"""后台评论接口。"""

from __future__ import annotations

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field

from ..services import comments as service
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
    return service.list_admin(status_filter, limit=limit)


@router.put("/{comment_id}")
def update_comment(comment_id: int, payload: StatusPayload, request: Request) -> dict[str, object]:
    deps.require_user(request)
    return {"ok": True, **service.set_status(comment_id, payload.status)}


@router.post("/bulk")
def bulk_update(payload: BulkPayload, request: Request) -> dict[str, object]:
    deps.require_user(request)
    return {"ok": True, **service.bulk(payload.ids, payload.status)}


@router.delete("/{comment_id}")
def delete_comment(comment_id: int, request: Request) -> dict[str, bool]:
    deps.require_user(request)
    service.delete(comment_id)
    return {"ok": True}
