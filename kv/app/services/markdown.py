"""极简 Markdown 渲染器（约 200 行，替代原先 1000+ 行的浏览器端实现）。

安全模型：**不信任任何原始 HTML**。先整体转义，再按白名单生成标签；
链接/图片地址只放行 http(s)、mailto、站内相对路径，其余丢弃。
支持的语法是博客实际用到的子集，行为有测试兜底。
"""

from __future__ import annotations

import html
import re
from urllib.parse import urlparse

_SAFE_SCHEMES = {"http", "https", "mailto"}

_FENCE = re.compile(r"^```\s*([\w+#.-]*)\s*$")
_HEADING = re.compile(r"^(#{1,6})\s+(.*)$")
_HR = re.compile(r"^(?:-{3,}|\*{3,}|_{3,})$")
_UL = re.compile(r"^\s{0,3}[-*+]\s+(.*)$")
_OL = re.compile(r"^\s{0,3}(\d{1,3})[.)]\s+(.*)$")
_QUOTE = re.compile(r"^>\s?(.*)$")
_CODE_SPAN = re.compile(r"`([^`]+)`")
_IMAGE = re.compile(r"!\[([^\]]*)\]\(([^)\s]+)\)")
_LINK = re.compile(r"\[([^\]]+)\]\(([^)\s]+)\)")
_BOLD = re.compile(r"\*\*(.+?)\*\*")
_ITALIC = re.compile(r"(?<![\w*])\*([^*\n]+)\*(?![\w*])")
_STRIKE = re.compile(r"~~(.+?)~~")


def safe_url(raw: str) -> str:
    url = raw.strip()
    if not url:
        return ""
    if url.startswith(("/", "#")):
        return html.escape(url, quote=True)
    parsed = urlparse(url)
    if parsed.scheme.lower() in _SAFE_SCHEMES:
        return html.escape(url, quote=True)
    return ""


def _inline(raw: str) -> str:
    """行内语法：先整体转义，再按白名单生成标签。"""
    text = html.escape(raw)
    placeholders: list[str] = []

    def stash(fragment: str) -> str:
        placeholders.append(fragment)
        return f"\x00{len(placeholders) - 1}\x00"

    # 行内代码优先级最高，先抽出来避免内部内容被再次解析
    text = _CODE_SPAN.sub(lambda m: stash(f"<code>{m.group(1)}</code>"), text)

    def image(match: re.Match[str]) -> str:
        alt = html.escape(html.unescape(match.group(1)), quote=True)
        url = safe_url(html.unescape(match.group(2)))
        if not url:
            return alt
        return stash(f'<img src="{url}" alt="{alt}" loading="lazy">')

    def link(match: re.Match[str]) -> str:
        label = match.group(1)
        url = safe_url(html.unescape(match.group(2)))
        if not url:
            return label
        return stash(f'<a href="{url}" rel="noopener noreferrer">{label}</a>')

    text = _IMAGE.sub(image, text)
    text = _LINK.sub(link, text)
    text = _BOLD.sub(r"<strong>\1</strong>", text)
    text = _ITALIC.sub(r"<em>\1</em>", text)
    text = _STRIKE.sub(r"<del>\1</del>", text)

    for index, fragment in enumerate(placeholders):
        text = text.replace(f"\x00{index}\x00", fragment)
    return text


def _paragraph(lines: list[str]) -> str:
    return f"<p>{'<br>'.join(_inline(line) for line in lines)}</p>"


def render(text: str) -> str:
    """把 Markdown 转成 HTML 字符串。"""
    source = (text or "").replace("\r\n", "\n").replace("\r", "\n")
    lines = source.split("\n")
    out: list[str] = []
    paragraph: list[str] = []
    list_items: list[str] = []
    list_kind = ""

    def flush_paragraph() -> None:
        if paragraph:
            out.append(_paragraph(paragraph))
            paragraph.clear()

    def flush_list() -> None:
        nonlocal list_kind
        if list_items:
            tag = "ol" if list_kind == "ol" else "ul"
            out.append(f"<{tag}>" + "".join(f"<li>{item}</li>" for item in list_items) + f"</{tag}>")
            list_items.clear()
        list_kind = ""

    index = 0
    while index < len(lines):
        line = lines[index]

        fence = _FENCE.match(line)
        if fence:
            flush_paragraph()
            flush_list()
            language = fence.group(1)
            index += 1
            block: list[str] = []
            while index < len(lines) and not _FENCE.match(lines[index]):
                block.append(lines[index])
                index += 1
            index += 1  # 跳过结束围栏（缺失时等价于到文末）
            code = html.escape("\n".join(block))
            class_attr = f' class="language-{html.escape(language)}"' if language else ""
            out.append(f"<pre><code{class_attr}>{code}</code></pre>")
            continue

        if not line.strip():
            flush_paragraph()
            flush_list()
            index += 1
            continue

        heading = _HEADING.match(line)
        if heading:
            flush_paragraph()
            flush_list()
            level = len(heading.group(1))
            out.append(f"<h{level}>{_inline(heading.group(2).strip())}</h{level}>")
            index += 1
            continue

        if _HR.match(line.strip()):
            flush_paragraph()
            flush_list()
            out.append("<hr>")
            index += 1
            continue

        quote = _QUOTE.match(line)
        if quote:
            flush_paragraph()
            flush_list()
            block = []
            while index < len(lines) and (match := _QUOTE.match(lines[index])):
                block.append(match.group(1))
                index += 1
            inner = "<br>".join(_inline(part) for part in block if part.strip())
            out.append(f"<blockquote><p>{inner}</p></blockquote>")
            continue

        unordered = _UL.match(line)
        ordered = _OL.match(line)
        if unordered or ordered:
            flush_paragraph()
            kind = "ul" if unordered else "ol"
            if list_items and list_kind != kind:
                flush_list()
            list_kind = kind
            items = unordered or ordered
            list_items.append(_inline(items.group(len(items.groups()))))
            index += 1
            continue

        flush_list()
        paragraph.append(line.rstrip())
        index += 1

    flush_paragraph()
    flush_list()
    return "\n".join(out)


_PLAIN = re.compile(r"[#>*_`~\-\[\]!()]")


def plain_text(markdown: str, limit: int = 140) -> str:
    """从 Markdown 提取摘要：去标记、压空白、截断。"""
    text = re.sub(r"```.*?```", " ", markdown or "", flags=re.S)
    text = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = _PLAIN.sub("", text)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) <= limit:
        return text
    return text[:limit].rstrip() + "…"


def reading_minutes(markdown: str) -> int:
    """按中文 350 字/分钟、英文 200 词/分钟估算。"""
    text = re.sub(r"\s+", " ", markdown or "")
    cjk = len(re.findall(r"[\u4e00-\u9fff]", text))
    words = len(re.findall(r"[A-Za-z0-9]+", text))
    minutes = cjk / 350 + words / 200
    return max(1, round(minutes))
