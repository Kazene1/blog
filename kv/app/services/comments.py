"""评论业务：开关、审核策略、蜜罐、限流、站点链接校验。"""

from __future__ import annotations

from typing import Any
from urllib.parse import urlparse

from ..core import security
from ..core.config import settings
from ..domain import NotFoundError, RateLimitedError, ValidationError
from ..repositories import comments as repo
from ..repositories import posts as posts_repo
from ..repositories import settings as settings_repo

STATUSES = ("pending", "approved", "spam")


def create(
    *,
    post_slug: str,
    author: str,
    email: str,
    website: str,
    content: str,
    honeypot: str,
    ip: str,
) -> dict[str, Any]:
    values = settings_repo.load()
    if values.get("comments_enabled") != "1":
        raise ValidationError("评论已关闭", status_code=403, code="comments_closed")

    post = posts_repo.get_by_slug(post_slug)
    if post is None or post.get("status") != "published":
        raise NotFoundError("文章不存在")

    author = author.strip()
    content = content.strip()
    if not author or not content:
        raise ValidationError("昵称和内容都不能为空")

    # 蜜罐有值：假装成功，落到待审（不告诉机器人它被识别了）
    if honeypot.strip():
        return {"ok": True, "status": "pending", "message": "评论已提交"}

    website = website.strip()
    if website:
        parsed = urlparse(website)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValidationError("个人网站需要是 http(s) 链接")
        website = website[:300]

    result = security.rate_limit(f"comment:{ip}", settings.comment_limit, settings.comment_window)
    if not result.allowed:
        raise RateLimitedError("留言太频繁，请稍后再试", retry_after=result.retry_after)

    needs_review = values.get("comments_need_review") == "1"
    record = repo.create(
        post_id=post["id"],
        author=author,
        email=email.strip()[:200],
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


def list_admin(status: str | None = None, limit: int = 200) -> dict[str, Any]:
    return {"items": repo.list_for_admin(status, limit=limit), "counts": repo.counts()}


def set_status(comment_id: int, status: str) -> dict[str, Any]:
    if status not in STATUSES:
        raise ValidationError("状态不合法")
    if not repo.set_status(comment_id, status):
        raise NotFoundError("评论不存在")
    return {"id": comment_id, "status": status}


def bulk(ids: list[int], status: str) -> dict[str, Any]:
    if status not in STATUSES:
        raise ValidationError("状态不合法")
    if not ids:
        raise ValidationError("没有选中评论")
    changed = repo.bulk_status(ids, status)
    return {"changed": changed, "counts": repo.counts()}


def delete(comment_id: int) -> None:
    if not repo.delete(comment_id):
        raise NotFoundError("评论不存在")


def counts() -> dict[str, int]:
    return repo.counts()
