"""Markdown 渲染的语法与安全边界。"""

from app.services import markdown


def test_headings_and_paragraphs():
    html = markdown.render("# 标题\n\n第一段\n第二行\n\n第二段")
    assert "<h1>标题</h1>" in html
    assert "<p>第一段<br>第二行</p>" in html
    assert html.count("<p>") == 2


def test_raw_html_is_escaped():
    html = markdown.render("<script>alert(1)</script>")
    assert "<script>" not in html
    assert "&lt;script&gt;" in html


def test_javascript_links_are_dropped():
    html = markdown.render("[点我](javascript:alert(1))")
    assert "javascript:" not in html
    assert "点我" in html


def test_images_and_safe_links():
    html = markdown.render("![图](/media/1) [站内](/post/x) [外链](https://example.com)")
    assert '<img src="/media/1" alt="图" loading="lazy">' in html
    assert '<a href="/post/x" rel="noopener noreferrer">站内</a>' in html
    assert 'href="https://example.com"' in html


def test_code_fence_is_escaped_and_labelled():
    html = markdown.render("```python\nprint('<hi>')\n```")
    assert '<code class="language-python">' in html
    assert "&lt;hi&gt;" in html


def test_lists_and_inline_formatting():
    html = markdown.render("- 一\n- **二**\n\n1. 甲\n2. 乙\n\n`code` ~~删~~ *斜*")
    assert html.count("<ul>") == 1 and html.count("<ol>") == 1 and html.count("<li>") == 4
    assert "<ol>" in html and "<strong>二</strong>" in html
    assert "<code>code</code>" in html and "<del>删</del>" in html and "<em>斜</em>" in html


def test_blockquote_and_hr():
    html = markdown.render("> 引用\n\n---")
    assert "<blockquote><p>引用</p></blockquote>" in html
    assert "<hr>" in html


def test_plain_text_strips_markup():
    text = markdown.plain_text("# 标题\n\n**加粗**的[链接](https://x.y) `代码`")
    assert text == "标题 加粗的链接 代码"


def test_reading_minutes_never_zero():
    assert markdown.reading_minutes("") == 1
    assert markdown.reading_minutes("中" * 700) == 2
