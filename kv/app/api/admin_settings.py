"""后台站点设置接口。"""

from __future__ import annotations

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from ..repositories import settings as settings_repo
from . import deps

router = APIRouter(prefix="/api/admin/settings", tags=["admin:settings"])


class SettingsPayload(BaseModel):
    site_title: str | None = Field(default=None, max_length=80)
    site_subtitle: str | None = Field(default=None, max_length=120)
    site_description: str | None = Field(default=None, max_length=300)
    site_author: str | None = Field(default=None, max_length=60)
    site_avatar: str | None = Field(default=None, max_length=500)
    site_language: str | None = Field(default=None, max_length=20)
    site_accent: str | None = Field(default=None, max_length=20)
    footer_text: str | None = Field(default=None, max_length=200)
    icp_number: str | None = Field(default=None, max_length=60)
    social_github: str | None = Field(default=None, max_length=200)
    social_email: str | None = Field(default=None, max_length=200)
    posts_per_page: int | None = Field(default=None, ge=1, le=50)
    comments_enabled: bool | None = None
    comments_need_review: bool | None = None
    allow_guest_comments: bool | None = None


@router.get("")
def get_settings(request: Request) -> dict[str, object]:
    deps.require_user(request)
    return {"settings": settings_repo.admin()}


@router.put("")
def update_settings(payload: SettingsPayload, request: Request) -> dict[str, object]:
    deps.require_user(request)
    updates = {key: value for key, value in payload.model_dump().items() if value is not None}
    return {"ok": True, "settings": settings_repo.save(updates)}
