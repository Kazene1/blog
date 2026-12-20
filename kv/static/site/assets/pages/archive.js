/* 归档页：按年份分组的时间线。 */

import { html } from '/static/shared/js/dom.js';
import { formatParts } from '/static/shared/js/format.js';
import { sidebarPanels } from '../components/panel.js';

const MAX_PAGES = 30;

export async function renderArchive({ data, site }) {
  const all = [];
  let page = 1;
  let pages = 1;
  do {
    const chunk = await data.posts(`?page=${page}`);
    all.push(...chunk.items);
    pages = chunk.pages;
    page += 1;
  } while (page <= pages && page <= MAX_PAGES);

  const byYear = new Map();
  for (const post of all) {
    const { year } = formatParts(post.published_at || post.created_at);
    if (!byYear.has(year)) byYear.set(year, []);
    byYear.get(year).push(post);
  }

  const timeline = [...byYear.entries()].map(([year, posts]) => html`
    <li>
      <div class="year">${year}</div>
      <ul class="year-posts">
        ${posts.map((post) => {
          const parts = formatParts(post.published_at || post.created_at);
          return html`<li><a href="/post/${encodeURIComponent(post.slug)}">
            <time>${parts.month}${parts.day}</time><span>${post.title}</span></a></li>`;
        })}
      </ul>
    </li>`);

  const [recent, tags] = await Promise.all([data.recent(), data.tags()]);

  return {
    nav: 'archive',
    breadcrumb: [{ label: '首页', href: '/' }, { label: '归档' }],
    title: `归档 · ${site.site_title}`,
    description: '按年份浏览全部文章',
    html: html`<h1 class="page-title">归档</h1>
      <p class="page-desc">共 ${all.length} 篇文章</p>
      ${all.length ? html`<ul class="timeline">${timeline}</ul>` : html`<p class="empty">还没有文章。</p>`}`,
    panel: sidebarPanels({ recent, tags }),
  };
}
