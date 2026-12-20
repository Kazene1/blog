/* 标签索引页：标签 + 文章数，点击进入筛选列表。 */

import { html } from '/static/shared/js/dom.js';
import { sidebarPanels } from '../components/panel.js';

export async function renderTags({ data, site }) {
  const [tags, recent] = await Promise.all([data.tags(), data.recent()]);

  return {
    nav: 'tags',
    breadcrumb: [{ label: '首页', href: '/' }, { label: '标签' }],
    title: `标签 · ${site.site_title}`,
    description: '全部文章标签',
    html: html`<h1 class="page-title">标签</h1>
      <p class="page-desc">共 ${tags.length} 个标签</p>
      ${tags.length ? html`<div class="tag-index">${tags.map((tag) => html`
        <a href="/?tag=${encodeURIComponent(tag.name)}">
          <span>${tag.name}</span><span class="count">${tag.count}</span>
        </a>`)}</div>` : html`<p class="empty">还没有标签。</p>`}`,
    panel: sidebarPanels({ recent, tags }),
  };
}
