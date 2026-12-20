"""后台文章接口：全部规则在 `services.posts`，这里只解析与组装。"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Query, Request, status
from pydantic import BaseModel, Field

from ..domain import ValidationError
from ..services import posts as service
from . import deps

router = APIRouter(prefix="/api/admin/posts", tags=["admin:posts"])


class PostPayload(BaseModel):
    title: str = Field(default="", max_length=200)
    slug: str = Field(default="", max_length=120)
    summary: str = Field(default="", max_length=300)
    content_md: str = Field(default="", max_length=400_000)
    status: str = Field(default="draft", max_length=20)
    pinned: bool = False
    cover: str = Field(default="", max_length=500)
    tags: list[str] | str = Field(default_factory=list)


@router.get("")
def list_posts(
    request: Request,
    status_filter: str | None = Query(None, alias="status", max_length=20),
    q: str | None = Query(None, max_length=100),
) -> dict[str, object]:
    deps.require_user(request)
    items = service.admin_list(status=status_filter, query=q)
    return {"items": items, "total": len(items)}


@router.get("/{post_id}")
def get_post(post_id: int, request: Request) -> dict[str, object]:
    deps.require_user(request)
    return service.admin_detail(post_id)


@router.post("", status_code=status.HTTP_201_CREATED)
def create_post(payload: PostPayload, request: Request) -> dict[str, object]:
    deps.require_user(request)
    return {"ok": True, **service.create(payload.model_dump())}


@router.put("/{post_id}")
def update_post(post_id: int, payload: PostPayload, request: Request) -> dict[str, object]:
    deps.require_user(request)
    return {"ok": True, **service.update(post_id, payload.model_dump())}


@router.post("/{post_id}/status")
def set_status(post_id: int, payload: dict[str, Any], request: Request) -> dict[str, object]:
    deps.require_user(request)
    target = str(payload.get("status") or "")
    if not target:
        raise ValidationError("缺少 status 参数")
    return {"ok": True, **service.set_status(post_id, target)}


@router.post("/{post_id}/pin")
def set_pin(post_id: int, payload: dict[str, Any], request: Request) -> dict[str, object]:
    deps.require_user(request)
    return {"ok": True, **service.set_pinned(post_id, bool(payload.get("pinned")))}


@router.delete("/{post_id}")
def delete_post(post_id: int, request: Request) -> dict[str, bool]:
    deps.require_user(request)
    service.delete(post_id)
    return {"ok": True}
