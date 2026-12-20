"""FastAPI 应用装配：中间件、静态资源、页面外壳、路由与异常处理。

这个文件只做"接线"，业务逻辑都在 repositories/services/api 里。
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.responses import (
    FileResponse,
    HTMLResponse,
    JSONResponse,
    PlainTextResponse,
    Response,
)
from fastapi.staticfiles import StaticFiles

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
from .repositories import posts as posts_repo
from .repositories import settings as settings_repo
from .services import feeds
from .services import markdown as markdown_service

logger = logging.getLogger("kv")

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


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    db.migrate()
    if settings.setup_token_env:
        logger.info("首次初始化使用环境变量中的授权码")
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
    path = settings.static_dir / relative
    return path.read_text(encoding="utf-8")


def _meta_block(title: str, description: str, *, canonical: str, image: str = "", site_title: str = "") -> str:
    def esc(value: str) -> str:
        return (
            value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")
        )

    parts = [
        f"<title>{esc(title)}</title>",
        f'<meta name="description" content="{esc(description)}">',
        f'<link rel="canonical" href="{esc(canonical)}">',
        '<meta property="og:type" content="article">',
        f'<meta property="og:title" content="{esc(title)}">',
        f'<meta property="og:description" content="{esc(description)}">',
        f'<meta property="og:url" content="{esc(canonical)}">',
        f'<meta property="og:site_name" content="{esc(site_title)}">',
        '<meta name="twitter:card" content="summary_large_image">',
    ]
    if image:
        parts.append(f'<meta property="og:image" content="{esc(image)}">')
    return "\n    ".join(parts)


def create_app() -> FastAPI:
    app = FastAPI(
        title=f"{APP_NAME} API",
        version=APP_VERSION,
        lifespan=lifespan,
        docs_url=None if not settings.dev_mode else "/api/docs",
        redoc_url=None,
        openapi_url=None if not settings.dev_mode else "/api/openapi.json",
    )

    @app.middleware("http")
    async def guard(request: Request, call_next):  # type: ignore[no-untyped-def]
        if request.method in {"POST", "PUT", "PATCH"}:
            declared = request.headers.get("content-length")
            if request.url.path.startswith("/api/admin/media"):
                limit = settings.max_upload_bytes + 1024 * 1024
            elif request.url.path == "/api/admin/restore":
                limit = 20 * 1024 * 1024
            else:
                limit = settings.max_request_mb * 1024 * 1024
            if declared and declared.isdigit() and int(declared) > limit:
                return JSONResponse({"detail": "请求体过大"}, status_code=413)
        response = await call_next(request)
        for key, value in SECURITY_HEADERS.items():
            response.headers.setdefault(key, value)
        return response

    @app.exception_handler(HTTPException)
    async def http_error(request: Request, exc: HTTPException) -> Response:
        if request.url.path.startswith("/api/"):
            return JSONResponse({"detail": exc.detail}, status_code=exc.status_code, headers=exc.headers)
        return PlainTextResponse(str(exc.detail), status_code=exc.status_code)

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

    @app.get("/healthz", include_in_schema=False)
    def health() -> dict[str, str]:
        return {"status": "ok", "version": APP_VERSION}

    def site_shell(request: Request, *, title: str, description: str, status_code: int = 200) -> HTMLResponse:
        values = settings_repo.load()
        shell = _read_static("site/index.html")
        meta = _meta_block(
            title,
            description,
            canonical=base_url(request) + request.url.path,
            site_title=values.get("site_title") or "KV",
        )
        return HTMLResponse(
            shell.replace("<!--KV_META-->", meta),
            status_code=status_code,
            headers={"Cache-Control": "no-store"},
        )

    @app.get("/", include_in_schema=False)
    def home_shell(request: Request) -> HTMLResponse:
        values = settings_repo.load()
        title = values.get("site_title") or "KV"
        subtitle = values.get("site_subtitle") or ""
        return site_shell(
            request,
            title=f"{title} · {subtitle}" if subtitle else title,
            description=values.get("site_description") or "",
        )

    @app.get("/archive", include_in_schema=False)
    def archive_shell(request: Request) -> HTMLResponse:
        values = settings_repo.load()
        return site_shell(
            request,
            title=f"归档 · {values.get('site_title') or 'KV'}",
            description="按年份浏览全部文章",
        )

    @app.get("/tags", include_in_schema=False)
    def tags_shell(request: Request) -> HTMLResponse:
        values = settings_repo.load()
        return site_shell(
            request,
            title=f"标签 · {values.get('site_title') or 'KV'}",
            description="全部文章标签",
        )

    @app.get("/about", include_in_schema=False)
    def about_shell(request: Request) -> HTMLResponse:
        values = settings_repo.load()
        return site_shell(
            request,
            title=f"关于 · {values.get('site_title') or 'KV'}",
            description=values.get("site_description") or "",
        )

    @app.get("/post/{slug}", include_in_schema=False)
    def post_shell(slug: str, request: Request) -> HTMLResponse:
        values = settings_repo.load()
        site_title = values.get("site_title") or "KV"
        post = posts_repo.get_by_slug(slug)
        if post is None or post.get("status") != "published":
            return site_shell(
                request,
                title=f"文章不存在 · {site_title}",
                description=values.get("site_description") or "",
                status_code=404,
            )
        description = post.get("summary") or markdown_service.plain_text(post.get("content_md", ""))
        cover = post.get("cover") or ""
        if cover.startswith("/"):
            cover = base_url(request) + cover
        shell = _read_static("site/index.html")
        meta = _meta_block(
            f"{post['title']} · {site_title}",
            description,
            canonical=f"{base_url(request)}/post/{post['slug']}",
            image=cover,
            site_title=site_title,
        )
        return HTMLResponse(shell.replace("<!--KV_META-->", meta), headers={"Cache-Control": "no-store"})

    @app.get("/admin", include_in_schema=False)
    @app.get("/admin/", include_in_schema=False)
    def admin_shell() -> HTMLResponse:
        return HTMLResponse(_read_static("admin/index.html"), headers={"Cache-Control": "no-store"})

    @app.get("/rss.xml", include_in_schema=False)
    def rss(request: Request) -> Response:
        xml = feeds.rss_xml(site=settings_repo.load(), base_url=base_url(request))
        return Response(xml, media_type="application/rss+xml; charset=utf-8")

    @app.get("/sitemap.xml", include_in_schema=False)
    def sitemap(request: Request) -> Response:
        xml = feeds.sitemap_xml(base_url=base_url(request))
        return Response(xml, media_type="application/xml; charset=utf-8")

    @app.get("/robots.txt", include_in_schema=False)
    def robots(request: Request) -> Response:
        body = f"User-agent: *\nDisallow: /admin\nDisallow: /api/\nSitemap: {base_url(request)}/sitemap.xml\n"
        return PlainTextResponse(body)

    @app.get("/favicon.ico", include_in_schema=False)
    def favicon() -> Response:
        icon = settings.static_dir / "shared" / "favicon.svg"
        if icon.exists():
            return FileResponse(icon, media_type="image/svg+xml")
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @app.get("/static/shared/favicon.svg", include_in_schema=False)
    def favicon_alias() -> Any:
        return favicon()

    return app


app = create_app()
