"""FastAPI 应用装配：中间件、错误映射、静态资源、页面外壳、路由与订阅源。

这个文件只做「接线」：
- 业务规则在 `services/`，SQL 在 `repositories/`，异常类型在 `domain/errors.py`；
- 页面外壳（SEO meta）在这里生成，前端只负责渲染。
"""

from __future__ import annotations

import logging
import time
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import (
    FileResponse,
    HTMLResponse,
    JSONResponse,
    PlainTextResponse,
    Response,
)
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from .api import (
    admin_comments,
    admin_media,
    admin_ops,
    admin_posts,
    admin_settings,
    auth,
    public,
)
from .core import db
from .core.config import APP_NAME, APP_VERSION, settings
from .domain import KVError
from .repositories import posts as posts_repo
from .services import feeds, markdown
from .services import settings as settings_service

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger("kv.access")

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
    "Content-Security-Policy": (
        "default-src 'self'; "
        "img-src 'self' data: https:; "
        "style-src 'self' 'unsafe-inline'; "
        "script-src 'self'; "
        "connect-src 'self'; "
        "font-src 'self'; "
        "frame-ancestors 'none'; "
        "base-uri 'self'; "
        "form-action 'self'"
    ),
}

# 请求体上限的分档：媒体上传与备份恢复走单独阈值
UPLOAD_PATHS = ("/api/admin/media",)
RESTORE_PATHS = ("/api/admin/restore",)
RESTORE_LIMIT_BYTES = 20 * 1024 * 1024


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    db.migrate()
    if settings.setup_token_env:
        logger.info("首次初始化：使用 KV_SETUP_TOKEN 环境变量")
    else:
        logger.info("首次初始化授权码文件：%s", settings.setup_token_file)
    yield


def base_url(request: Request) -> str:
    scheme = request.url.scheme
    if settings.behind_proxy:
        forwarded = request.headers.get("x-forwarded-proto")
        if forwarded:
            scheme = forwarded.split(",")[0].strip()
    return f"{scheme}://{request.headers.get('host', request.url.netloc)}"


def _read_static(relative: str) -> str:
    return (settings.static_dir / relative).read_text(encoding="utf-8")


def _esc(value: str) -> str:
    return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def _meta_block(title: str, description: str, *, canonical: str, image: str = "", site_title: str = "") -> str:
    parts = [
        f"<title>{_esc(title)}</title>",
        f'<meta name="description" content="{_esc(description)}">',
        f'<link rel="canonical" href="{_esc(canonical)}">',
        '<meta property="og:type" content="article">',
        f'<meta property="og:title" content="{_esc(title)}">',
        f'<meta property="og:description" content="{_esc(description)}">',
        f'<meta property="og:url" content="{_esc(canonical)}">',
        f'<meta property="og:site_name" content="{_esc(site_title)}">',
        '<meta name="twitter:card" content="summary_large_image">',
    ]
    if image:
        parts.append(f'<meta property="og:image" content="{_esc(image)}">')
    return "\n    ".join(parts)


def _request_limit(path: str) -> int:
    if path.startswith(UPLOAD_PATHS):
        return settings.max_upload_bytes + 1024 * 1024
    if path in RESTORE_PATHS:
        return RESTORE_LIMIT_BYTES
    return settings.max_request_mb * 1024 * 1024


def create_app() -> FastAPI:
    app = FastAPI(
        title=f"{APP_NAME} API",
        version=APP_VERSION,
        lifespan=lifespan,
        docs_url="/api/docs" if settings.dev_mode else None,
        redoc_url=None,
        openapi_url="/api/openapi.json" if settings.dev_mode else None,
    )

    # ------------------------------------------------------------ 中间件
    @app.middleware("http")
    async def guard(request: Request, call_next):  # type: ignore[no-untyped-def]
        declared = request.headers.get("content-length")
        if request.method in {"POST", "PUT", "PATCH"} and declared and declared.isdigit():
            if int(declared) > _request_limit(request.url.path):
                return JSONResponse({"detail": "请求体过大", "code": "payload_too_large"}, status_code=413)

        request_id = (request.headers.get("x-request-id") or uuid.uuid4().hex)[:32]
        started = time.perf_counter()
        response = await call_next(request)
        for key, value in SECURITY_HEADERS.items():
            response.headers.setdefault(key, value)
        response.headers.setdefault("X-Request-ID", request_id)

        path = request.url.path
        if not path.startswith(("/static/", "/media/")):
            logger.info(
                "%s %s -> %s %.1fms rid=%s",
                request.method,
                path,
                response.status_code,
                (time.perf_counter() - started) * 1000,
                request_id,
            )
        return response

    # ------------------------------------------------------------ 错误映射
    @app.exception_handler(KVError)
    async def domain_error(request: Request, exc: KVError) -> JSONResponse:
        return JSONResponse(exc.to_payload(), status_code=exc.status_code, headers=exc.headers)

    @app.exception_handler(StarletteHTTPException)
    async def http_error(request: Request, exc: StarletteHTTPException) -> Response:
        if request.url.path.startswith("/api/"):
            return JSONResponse(
                {"detail": exc.detail, "code": getattr(exc, "code", None) or "http_error"},
                status_code=exc.status_code,
                headers=exc.headers,
            )
        return PlainTextResponse(str(exc.detail), status_code=exc.status_code)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
        return JSONResponse(
            {"detail": "请求参数不合法", "code": "invalid_request", "errors": exc.errors()},
            status_code=422,
        )

    # ------------------------------------------------------------ 路由
    app.include_router(auth.router)
    app.include_router(public.router)
    app.include_router(public.files)
    app.include_router(admin_posts.router)
    app.include_router(admin_comments.router)
    app.include_router(admin_media.router)
    app.include_router(admin_settings.router)
    app.include_router(admin_ops.router)

    if settings.static_dir.exists():
        app.mount("/static", StaticFiles(directory=settings.static_dir), name="static")

    # ------------------------------------------------------------ 页面外壳
    def site_shell(request: Request, *, title: str, description: str, status_code: int = 200) -> HTMLResponse:
        site = settings_service.site_meta()
        shell = _read_static("site/index.html")
        meta = _meta_block(
            title,
            description,
            canonical=base_url(request) + request.url.path,
            site_title=site["title"],
        )
        return HTMLResponse(
            shell.replace("<!--KV_META-->", meta),
            status_code=status_code,
            headers={"Cache-Control": "no-store"},
        )

    @app.get("/healthz", include_in_schema=False)
    def health() -> dict[str, str]:
        with db.connection() as conn:
            conn.execute("SELECT 1").fetchone()
        return {"status": "ok", "version": APP_VERSION}

    @app.get("/", include_in_schema=False)
    def home_shell(request: Request) -> HTMLResponse:
        site = settings_service.site_meta()
        return site_shell(request, title=site["full_title"], description=site["description"])

    @app.get("/archive", include_in_schema=False)
    def archive_shell(request: Request) -> HTMLResponse:
        site = settings_service.site_meta()
        return site_shell(request, title=f"归档 · {site['title']}", description="按年份浏览全部文章")

    @app.get("/tags", include_in_schema=False)
    def tags_shell(request: Request) -> HTMLResponse:
        site = settings_service.site_meta()
        return site_shell(request, title=f"标签 · {site['title']}", description="全部文章标签")

    @app.get("/about", include_in_schema=False)
    def about_shell(request: Request) -> HTMLResponse:
        site = settings_service.site_meta()
        return site_shell(request, title=f"关于 · {site['title']}", description=site["description"])

    @app.get("/post/{slug}", include_in_schema=False)
    def post_shell(slug: str, request: Request) -> HTMLResponse:
        site = settings_service.site_meta()
        post = posts_repo.get_by_slug(slug)
        if post is None or post.get("status") != "published":
            return site_shell(
                request,
                title=f"文章不存在 · {site['title']}",
                description=site["description"],
                status_code=404,
            )
        description = post.get("summary") or markdown.plain_text(post.get("content_md", ""))
        cover = post.get("cover") or ""
        if cover.startswith("/"):
            cover = base_url(request) + cover
        shell = _read_static("site/index.html")
        meta = _meta_block(
            f"{post['title']} · {site['title']}",
            description,
            canonical=f"{base_url(request)}/post/{post['slug']}",
            image=cover,
            site_title=site["title"],
        )
        return HTMLResponse(shell.replace("<!--KV_META-->", meta), headers={"Cache-Control": "no-store"})

    @app.get("/admin", include_in_schema=False)
    @app.get("/admin/", include_in_schema=False)
    def admin_shell() -> HTMLResponse:
        return HTMLResponse(_read_static("admin/index.html"), headers={"Cache-Control": "no-store"})

    # ------------------------------------------------------------ 订阅源
    @app.get("/rss.xml", include_in_schema=False)
    def rss(request: Request) -> Response:
        xml = feeds.rss_xml(site=settings_service.site_meta()["values"], base_url=base_url(request))
        return Response(xml, media_type="application/rss+xml; charset=utf-8")

    @app.get("/sitemap.xml", include_in_schema=False)
    def sitemap(request: Request) -> Response:
        xml = feeds.sitemap_xml(base_url=base_url(request))
        return Response(xml, media_type="application/xml; charset=utf-8")

    @app.get("/robots.txt", include_in_schema=False)
    def robots(request: Request) -> PlainTextResponse:
        body = f"User-agent: *\nDisallow: /admin\nDisallow: /api/\nSitemap: {base_url(request)}/sitemap.xml\n"
        return PlainTextResponse(body)

    @app.get("/favicon.ico", include_in_schema=False)
    def favicon() -> Response:
        icon = settings.static_dir / "shared" / "favicon.svg"
        if icon.exists():
            return FileResponse(icon, media_type="image/svg+xml")
        return Response(status_code=204)

    @app.get("/static/shared/favicon.svg", include_in_schema=False)
    def favicon_alias() -> Any:
        return favicon()

    return app


app = create_app()
