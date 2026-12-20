"""前台只读接口 + 评论提交 + 媒体读取。"""

from __future__ import annotations

from fastapi import APIRouter, Query, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from ..domain import NotFoundError
from ..services import comments as comments_service
from ..services import media as media_service
from ..services import posts as posts_service
from ..services import settings as settings_service
from . import deps

router = APIRouter(prefix="/api", tags=["public"])
files = APIRouter(tags=["media"])


class CommentPayload(BaseModel):
    post_slug: str = Field(min_length=1, max_length=200)
    author: str = Field(min_length=1, max_length=40)
    email: str = Field(default="", max_length=200)
    website: str = Field(default="", max_length=300)
    content: str = Field(min_length=1, max_length=2000)
    hp: str = Field(default="", max_length=100)


@router.get("/site")
def site_meta() -> dict[str, object]:
    return {"site": settings_service.public()}


@router.get("/posts")
def list_posts(
    page: int = Query(1, ge=1, le=10_000),
    tag: str | None = Query(None, max_length=32),
    q: str | None = Query(None, max_length=100),
) -> dict[str, object]:
    return posts_service.public_list(
        page=page,
        per_page=settings_service.public()["posts_per_page"],
        tag=tag,
        query=q,
    )


@router.get("/tags")
def list_tags() -> dict[str, object]:
    return {"items": posts_service.tags()}


@router.get("/posts/{slug}")
def post_detail(slug: str) -> dict[str, object]:
    return posts_service.public_detail(slug)


@router.post("/comments", status_code=201)
def create_comment(payload: CommentPayload, request: Request) -> dict[str, object]:
    deps.ensure_same_origin(request)
    return comments_service.create(
        post_slug=payload.post_slug,
        author=payload.author,
        email=payload.email,
        website=payload.website,
        content=payload.content,
        honeypot=payload.hp,
        ip=deps.client_ip(request),
    )


@files.get("/media/{media_id}")
def serve_media(media_id: int) -> FileResponse:
    record = media_service.get(media_id)
    if record is None:
        raise NotFoundError("文件不存在")
    path = media_service.path_of(record)
    if path is None:
        raise NotFoundError("文件不存在")
    return FileResponse(
        path,
        media_type=record["mime"],
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )
