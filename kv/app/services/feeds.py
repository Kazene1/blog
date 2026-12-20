"""RSS 与 sitemap 生成（纯函数，便于测试）。"""

from __future__ import annotations

from datetime import datetime, timezone
from email.utils import format_datetime
from typing import Any
from xml.sax.saxutils import escape

from ..repositories import posts as posts_repo


def _rfc822(value: str | None) -> str:
    if not value:
        return format_datetime(datetime.now(timezone.utc))
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return format_datetime(datetime.now(timezone.utc))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return format_datetime(parsed)


def rss_xml(*, site: dict[str, Any], base_url: str, limit: int = 30) -> str:
    items, _ = posts_repo.list_published(page=1, per_page=limit)
    title = escape(site.get("site_title") or "KV")
    description = escape(site.get("site_description") or "")
    entries = []
    for post in items:
        link = f"{base_url}/post/{post['slug']}"
        summary = escape(post.get("summary") or "")
        entries.append(
            "<item>"
            f"<title>{escape(post['title'])}</title>"
            f"<link>{escape(link)}</link>"
            f"<guid isPermaLink=\"true\">{escape(link)}</guid>"
            f"<pubDate>{_rfc822(post.get('published_at') or post.get('created_at'))}</pubDate>"
            f"<description>{summary}</description>"
            "</item>"
        )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<rss version="2.0"><channel>'
        f"<title>{title}</title>"
        f"<link>{escape(base_url + '/')}</link>"
        f"<description>{description}</description>"
        f"<language>{escape(site.get('site_language') or 'zh-CN')}</language>"
        f"{''.join(entries)}"
        "</channel></rss>"
    )


def sitemap_xml(*, base_url: str) -> str:
    items, _ = posts_repo.list_published(page=1, per_page=50)
    urls = [
        f"<url><loc>{escape(base_url + '/')}</loc></url>",
        f"<url><loc>{escape(base_url + '/archive')}</loc></url>",
    ]
    for post in items:
        urls.append(
            "<url>"
            f"<loc>{escape(base_url + '/post/' + post['slug'])}</loc>"
            f"<lastmod>{escape((post.get('updated_at') or '')[:10])}</lastmod>"
            "</url>"
        )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
        f"{''.join(urls)}</urlset>"
    )
