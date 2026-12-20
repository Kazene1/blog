"""后台文章管理接口。"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request, status
from pydantic import BaseModel, Field

from ..repositories import posts as posts_repo
from ..services import article
from . import deps

router = APIRouter(prefix="/api/admin/posts", tags=["admin:posts"], dependencies=[])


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
    items = posts_repo.admin_list(status=status_filter, query=q)
    return {"items": items, "total": len(items)}


@router.get("/{post_id}")
def get_post(post_id: int, request: Request) -> dict[str, object]:
    deps.require_user(request)
    post = posts_repo.get_by_id(post_id)
    if post is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "文章不存在")
    data = article.present(post)
    data["status"] = post["status"]
    return data


@router.post("", status_code=status.HTTP_201_CREATED)
def create_post(payload: PostPayload, request: Request) -> dict[str, object]:
    deps.require_user(request)
    try:
        data, tags = article.validate(payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    data["slug"] = posts_repo.unique_slug(data["slug"])
    post_id = posts_repo.create(data, tags)
    return {"ok": True, "id": post_id, "slug": data["slug"]}


@router.put("/{post_id}")
def update_post(post_id: int, payload: PostPayload, request: Request) -> dict[str, object]:
    deps.require_user(request)
    existing = posts_repo.get_by_id(post_id)
    if existing is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "文章不存在")
    try:
        data, tags = article.validate(payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    data["slug"] = posts_repo.unique_slug(data["slug"], exclude_id=post_id)
    posts_repo.update(post_id, data, tags)
    return {"ok": True, "id": post_id, "slug": data["slug"]}


@router.post("/{post_id}/status")
def set_status(post_id: int, payload: dict[str, Any], request: Request) -> dict[str, object]:
    deps.require_user(request)
    target = str(payload.get("status") or "")
    if not posts_repo.set_status(post_id, target):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "状态不合法或文章不存在")
    return {"ok": True, "status": target}


@router.post("/{post_id}/pin")
def set_pin(post_id: int, payload: dict[str, Any], request: Request) -> dict[str, object]:
    deps.require_user(request)
    pinned = bool(payload.get("pinned"))
    if not posts_repo.set_pinned(post_id, pinned):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "文章不存在")
    return {"ok": True, "pinned": pinned}


@router.delete("/{post_id}")
def delete_post(post_id: int, request: Request) -> dict[str, bool]:
    deps.require_user(request)
    if not posts_repo.delete(post_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "文章不存在")
    return {"ok": True}
