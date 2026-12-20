"""架构护栏：把 AGENTS.md 里的硬约束变成可执行的测试。

这些用例不验证业务，只验证「代码没有长歪」：分层不被穿透、CSP 红线不被踩、
新增页面没有忘记注册、字体不自作主张换成外链。
它们很便宜（纯文本扫描），却能在 AI 或人随手改动时立刻喊停。
"""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "app"
STATIC = ROOT / "static"


def files(*patterns: str) -> list[Path]:
    result: list[Path] = []
    for pattern in patterns:
        result.extend(sorted(ROOT.glob(pattern)))
    return [path for path in result if path.is_file() and "__pycache__" not in path.parts]


def test_api_layer_has_no_http_exceptions():
    """路由层只返回数据，错误一律抛 domain 异常，由 main.py 统一映射。"""
    offenders = [
        path.name
        for path in files("app/api/*.py")
        if "HTTPException" in path.read_text(encoding="utf-8")
    ]
    assert offenders == [], f"这些路由文件仍在抛 HTTPException：{offenders}"


def test_services_and_repositories_do_not_import_web_framework():
    """服务/仓储必须能脱离 HTTP 单测。"""
    offenders = []
    for path in files("app/services/*.py", "app/repositories/*.py"):
        text = path.read_text(encoding="utf-8")
        if re.search(r"^\s*(from|import)\s+(fastapi|starlette)", text, re.MULTILINE):
            offenders.append(path.name)
    assert offenders == [], f"这些文件引入了 Web 框架：{offenders}"


def test_repositories_do_not_depend_on_services():
    """依赖方向只能向下：services → repositories。"""
    offenders = []
    for path in files("app/repositories/*.py"):
        text = path.read_text(encoding="utf-8")
        if re.search(r"^\s*from\s+\.{1,2}services", text, re.MULTILINE):
            offenders.append(path.name)
    assert offenders == [], f"仓储反向依赖了服务层：{offenders}"


def test_pages_do_not_reach_into_database_or_domain_errors():
    """路由不该 import 仓储，避免绕过服务层的规则。"""
    offenders = []
    for path in files("app/api/*.py"):
        text = path.read_text(encoding="utf-8")
        if re.search(r"^\s*from\s+\.{1,2}repositories", text, re.MULTILINE):
            offenders.append(path.name)
    assert offenders == [], f"路由直接访问了仓储层：{offenders}"


def test_html_has_no_inline_scripts_or_event_handlers():
    """CSP 为 script-src 'self'，内联脚本/属性处理器等于死代码。"""
    offenders = []
    for path in files("static/*/index.html"):
        text = path.read_text(encoding="utf-8")
        if re.search(r"<script(?![^>]*\bsrc=)", text, re.IGNORECASE):
            offenders.append(f"{path.name}: 内联 <script>")
        if re.search(r"\son[a-z]+\s*=", text, re.IGNORECASE):
            offenders.append(f"{path.name}: 内联事件处理器")
        if "javascript:" in text.lower():
            offenders.append(f"{path.name}: javascript: URL")
    assert offenders == [], f"CSP 违规：{offenders}"


def test_static_assets_do_not_use_external_cdns():
    """字体、图标、脚本全部自托管；外链在 CSP 下会直接失败。"""
    pattern = re.compile(
        r"https?://(?:fonts\.googleapis|fonts\.gstatic|cdn\.|unpkg\.com|jsdelivr\.net|cdnjs\.)",
        re.IGNORECASE,
    )
    offenders = []
    for path in STATIC.rglob("*"):
        if path.suffix not in {".html", ".css", ".js"}:
            continue
        if pattern.search(path.read_text(encoding="utf-8", errors="ignore")):
            offenders.append(str(path.relative_to(ROOT)))
    assert offenders == [], f"引用了外部 CDN：{offenders}"


def test_fonts_are_served_from_local_files():
    entry = (STATIC / "shared" / "fonts" / "fonts.css").read_text(encoding="utf-8")
    assert "noto-sans-sc/fonts.css" in entry and "noto-serif-sc/fonts.css" in entry

    for family in ("noto-sans-sc", "noto-serif-sc"):
        css = (STATIC / "shared" / "fonts" / family / "fonts.css").read_text(encoding="utf-8")
        urls = re.findall(r"url\(([^)]+)\)", css)
        assert urls, f"{family} 没有字体文件"
        assert all(url.startswith("./files/") for url in urls), f"{family} 引用了外部地址"
        assert (STATIC / "shared" / "fonts" / family / "LICENSE.txt").exists()


def test_every_site_page_is_registered():
    app_js = (STATIC / "site" / "assets" / "app.js").read_text(encoding="utf-8")
    pages = [path.stem for path in sorted((STATIC / "site" / "assets" / "pages").glob("*.js"))]
    assert pages, "pages/ 目录为空"
    missing = [page for page in pages if f"./pages/{page}.js" not in app_js]
    assert missing == [], f"这些页面没有接入路由：{missing}"


def test_every_admin_panel_is_registered():
    app_js = (STATIC / "admin" / "assets" / "app.js").read_text(encoding="utf-8")
    panels = [path.stem for path in sorted((STATIC / "admin" / "assets" / "panels").glob("*.js"))]
    assert panels, "panels/ 目录为空"
    missing = [panel for panel in panels if f"./panels/{panel}.js" not in app_js]
    assert missing == [], f"这些面板没有注册到 PANELS：{missing}"


def test_shared_js_stays_page_agnostic():
    """shared/js 是通用库，出现页面/面板的 import 说明分层被穿透。"""
    offenders = []
    for path in files("static/shared/js/*.js"):
        text = path.read_text(encoding="utf-8")
        if re.search(r"from\s+['\"](?:\.\./|/static/(?:site|admin)/)", text):
            offenders.append(path.name)
    assert offenders == [], f"共享库反向依赖了页面：{offenders}"
