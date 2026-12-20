/* 右侧面板：最近更新、热门标签、文章目录共用同一套标题样式。 */

import { html } from '/static/shared/js/dom.js';

export function panelBlock(title, content) {
  return html`<section class="panel-block"><h2 class="panel-title">${title}</h2>${content}</section>`;
}

export function tagCloud(tags, limit = 18) {
  if (!tags.length) return html`<p class="empty">暂无标签</p>`;
  return html`<div class="tag-cloud">${tags.slice(0, limit).map((tag) => html`
    <a class="tag-chip" href="/?tag=${encodeURIComponent(tag.name)}">${tag.name}<span class="count">${tag.count}</span></a>`)}</div>`;
}

export function recentList(posts, { exclude = [] } = {}) {
  const items = posts.filter((post) => !exclude.includes(post.slug)).slice(0, 5);
  if (!items.length) return '';
  return html`<ul class="panel-list">${items.map((post) => html`
    <li><a href="/post/${encodeURIComponent(post.slug)}">${post.title}</a></li>`)}</ul>`;
}

/** 列表类页面的标准面板：最近更新 + 热门标签。 */
export function sidebarPanels({ recent = [], tags = [], exclude = [] } = {}) {
  const recentBlock = recent.length
    ? panelBlock('最近更新', recentList(recent, { exclude }))
    : '';
  return html`${recentBlock}${panelBlock('热门标签', tagCloud(tags))}`;
}
