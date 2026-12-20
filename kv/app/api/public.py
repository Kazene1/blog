"""前台只读接口：站点信息、文章列表/详情、标签、评论、媒体。"""

from __future__ import annotations

import math
from urllib.parse import urlparse

from fastapi import APIRouter, HTTPException, Query, Request, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from ..core.config import settings
from ..repositories import comments as comments_repo
from ..repositories import posts as posts_repo
from ..repositories import settings as settings_repo
from ..services import article, media
from . import deps

router = APIRouter(prefix="/api", tags=["public"])
files = APIRouter(tags=["media"])


class CommentPayload(BaseModel):
    post_slug: str = Field(min_length=1, max_length=200)
    author: str = Field(min_length=1, max_length=40)
    email: str = Field(default="", max_length=200)
    website: str = Field(default="", max_length=300)
    content: str = Field(min_length=1, max_length=2000)
    # 蜜罐字段：正常用户看不到也填不了；被填说明是机器人
    hp: str = Field(default="", max_length=100)


@router.get("/site")
def site_meta() -> dict[str, object]:
    values = settings_repo.load()
    return {"site": settings_repo.public(values)}


@router.get("/posts")
def list_posts(
    page: int = Query(1, ge=1, le=10_000),
    tag: str | None = Query(None, max_length=32),
    q: str | None = Query(None, max_length=100),
) -> dict[str, object]:
    per_page = settings_repo.per_page()
    items, total = posts_repo.list_published(page=page, per_page=per_page, tag=tag, query=q)
    return {
        "items": [article.present(post, include_content=False) for post in items],
        "total": total,
        "page": page,
        "per_page": per_page,
        "pages": max(1, math.ceil(total / per_page)),
        "tag": tag or "",
        "query": (q or "").strip(),
    }


@router.get("/tags")
def list_tags() -> dict[str, object]:
    return {"items": posts_repo.tag_cloud()}


@router.get("/posts/{slug}")
def post_detail(slug: str) -> dict[str, object]:
    post = posts_repo.get_by_slug(slug)
    if post is None or post.get("status") != "published":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "文章不存在")
    posts_repo.increment_views(post["id"])
    values = settings_repo.load()
    data = article.present(post)
    data["neighbours"] = posts_repo.neighbours(post)
    data["comments"] = (
        comments_repo.approved_for_post(post["id"])
        if values.get("comments_enabled") == "1"
        else []
    )
    data["comments_open"] = values.get("comments_enabled") == "1"
    return data


@router.post("/comments", status_code=status.HTTP_201_CREATED)
def create_comment(payload: CommentPayload, request: Request) -> dict[str, object]:
    deps.ensure_same_origin(request)
    values = settings_repo.load()
    if values.get("comments_enabled") != "1":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "评论已关闭")

    post = posts_repo.get_by_slug(payload.post_slug)
    if post is None or post.get("status") != "published":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "文章不存在")

    author = payload.author.strip()
    content = payload.content.strip()
    if not author or not content:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "昵称和内容都不能为空")
    if payload.hp.strip():
        return {"ok": True, "status": "pending", "message": "评论已提交"}

    website = payload.website.strip()
    if website:
        parsed = urlparse(website)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "个人网站需要是 http(s) 链接")
        website = website[:300]

    ip = deps.client_ip(request)
    deps.enforce_rate(f"comment:{ip}", settings.comment_limit, settings.comment_window, "留言太频繁，请稍后再试")

    needs_review = values.get("comments_need_review") == "1"
    record = comments_repo.create(
        post_id=post["id"],
        author=author,
        email=payload.email.strip()[:200],
        website=website,
        content=content,
        status="pending" if needs_review else "approved",
        ip=ip,
    )
    return {
        "ok": True,
        "status": record["status"],
        "comment": {
            "id": record["id"],
            "author": record["author"],
            "content": record["content"],
            "created_at": record["created_at"],
        },
        "message": "评论已提交，等待审核" if needs_review else "评论成功",
    }


@files.get("/media/{media_id}")
def serve_media(media_id: int) -> FileResponse:
    record = media.get(media_id)
    if record is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "文件不存在")
    path = media.path_of(record)
    if path is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "文件不存在")
    return FileResponse(
        path,
        media_type=record["mime"],
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )
