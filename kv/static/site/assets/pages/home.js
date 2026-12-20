/* 首页 / 标签筛选 / 搜索结果：同一套卡片列表，只是标题与查询参数不同。 */

import { html } from '/static/shared/js/dom.js';
import { buildQuery } from '/static/shared/js/format.js';
import { pagination } from '../components/pagination.js';
import { postList } from '../components/post-card.js';
import { sidebarPanels } from '../components/panel.js';

export async function renderHome({ query, data, site }) {
  const page = Math.max(1, Number(query.get('page') || 1));
  const tag = query.get('tag') || '';
  const keyword = query.get('q') || '';

  const result = await data.posts(buildQuery({ page, tag, q: keyword }));
  const [recent, tags] = await Promise.all([data.recent(), data.tags()]);

  const heading = tag
    ? html`<h1 class="page-title">标签：${tag}</h1><p class="page-desc">共 ${result.total} 篇文章</p>`
    : keyword
      ? html`<h1 class="page-title">搜索：${keyword}</h1><p class="page-desc">找到 ${result.total} 篇文章</p>`
      : '';

  return {
    nav: 'home',
    breadcrumb: tag
      ? [{ label: '首页', href: '/' }, { label: `标签：${tag}` }]
      : keyword
        ? [{ label: '首页', href: '/' }, { label: `搜索：${keyword}` }]
        : [{ label: '首页' }],
    title: tag
      ? `${tag} · ${site.site_title}`
      : keyword
        ? `搜索 ${keyword} · ${site.site_title}`
        : `${site.site_title} · ${site.site_subtitle || ''}`.replace(/ · $/, ''),
    description: tag ? `标签 ${tag} 下的文章` : site.site_description,
    html: html`${heading}
      ${postList(result.items, { empty: keyword ? '没有找到匹配的文章。' : '还没有文章，去后台写第一篇吧。' })}
      ${pagination(result, { tag, q: keyword })}`,
    panel: sidebarPanels({ recent, tags }),
  };
}
