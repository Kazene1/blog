/* 文章目录：给正文标题补 id、生成目录、滚动高亮当前小节。 */

import { html, qs, qsa } from '/static/shared/js/dom.js';

let observer = null;

function slugId(text, index) {
  const base = (text || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\w\u4e00-\u9fff-]/g, '')
    .slice(0, 40);
  return `h-${index}-${base || 'section'}`;
}

/** 给 content 里的 h2/h3 编号，返回目录 HTML（标题不足两个时返回空串）。 */
export function buildToc(contentEl) {
  if (!contentEl) return '';
  const headings = qsa('h2, h3', contentEl);
  if (headings.length < 2) return '';

  const used = new Set();
  const entries = headings.map((heading, index) => {
    let id = heading.id;
    if (!id) {
      id = slugId(heading.textContent, index);
      while (used.has(id)) id = `${id}-x`;
      heading.id = id;
    }
    used.add(id);
    return { id, text: heading.textContent.trim(), level: Number(heading.tagName.slice(1)) };
  });

  return html`<nav id="toc" aria-label="目录">
    <h2 class="toc-title">目录</h2>
    <ul>${entries.map((entry) => html`
      <li class="toc-h${entry.level}"><a href="#${entry.id}">${entry.text}</a></li>`)}</ul>
  </nav>`;
}

/** 用 IntersectionObserver 高亮当前阅读位置。 */
export function activateToc() {
  if (observer) observer.disconnect();
  const links = qsa('#toc a');
  if (!links.length) return;

  const map = new Map(links.map((link) => [decodeURIComponent(link.hash.slice(1)), link]));
  observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      links.forEach((link) => link.classList.remove('active'));
      const link = map.get(entry.target.id);
      if (link) link.classList.add('active');
    }
  }, { rootMargin: '-15% 0px -70% 0px', threshold: [0, 1] });

  map.forEach((_, id) => {
    const heading = qs(`#${CSS.escape ? CSS.escape(id) : id}`);
    if (heading) observer.observe(heading);
  });
}

export function destroyToc() {
  if (observer) observer.disconnect();
  observer = null;
}
