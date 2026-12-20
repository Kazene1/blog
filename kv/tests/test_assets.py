"""静态资源契约：字体自托管、CSP 合规、页面引用正确。"""

from __future__ import annotations

from pathlib import Path

FONT_ROOT = Path(__file__).resolve().parent.parent / "static" / "shared" / "fonts"


def test_font_entry_is_served(client):
    response = client.get("/static/shared/fonts/fonts.css")
    assert response.status_code == 200
    assert "text/css" in response.headers["content-type"]
    body = response.text
    assert "noto-sans-sc/fonts.css" in body
    assert "noto-serif-sc/fonts.css" in body


def test_font_faces_use_unicode_ranges(client):
    for family in ("noto-sans-sc", "noto-serif-sc"):
        response = client.get(f"/static/shared/fonts/{family}/fonts.css")
        assert response.status_code == 200
        body = response.text
        assert "font-display: swap" in body
        assert "unicode-range" in body
        assert body.count("@font-face") > 50


def test_woff2_is_served_with_correct_type(client):
    sample = next((FONT_ROOT / "noto-sans-sc" / "files").glob("*.woff2"))
    response = client.get(f"/static/shared/fonts/noto-sans-sc/files/{sample.name}")
    assert response.status_code == 200
    assert response.headers["content-type"] == "font/woff2"
    assert response.content[:4] == b"wOF2"


def test_css_font_stacks_use_the_local_families():
    site_css = (Path(__file__).resolve().parent.parent / "static" / "site" / "assets" / "site.css").read_text(encoding="utf-8")
    admin_css = (Path(__file__).resolve().parent.parent / "static" / "admin" / "assets" / "admin.css").read_text(encoding="utf-8")
    assert '"Noto Sans SC Variable"' in site_css
    assert '"Noto Serif SC Variable"' in site_css
    assert '"Noto Sans SC Variable"' in admin_css


def test_pages_link_local_fonts_only(client):
    for path in ("/", "/admin/"):
        html = client.get(path).text
        assert "/static/shared/fonts/fonts.css" in html
        assert "fonts.googleapis.com" not in html
        assert "fonts.gstatic.com" not in html
