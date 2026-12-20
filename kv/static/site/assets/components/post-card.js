/* 文章卡片 / 元信息：列表页与归档页共用，保证标题、日期、标签展示一致。 */

import { html, icon } from '/static/shared/js/dom.js';
import { formatDate } from '/static/shared/js/format.js';

export function postMeta(post, { showReading = false } = {}) {
  const tags = post.tags || [];
  return html`<div class="post-meta">
    <span class="meta-item">${icon('calendar')}
      <time datetime="${post.published_at || post.created_at}">${formatDate(post.published_at || post.created_at)}</time>
    </span>
    ${tags.length ? html`<span class="meta-item">${icon('tag')}
      <span>${tags.map((tag, index) => html`${index ? '、' : ''}<a href="/?tag=${encodeURIComponent(tag)}">${tag}</a>`)}</span>
    </span>` : ''}
    ${showReading ? html`<span class="meta-item">${icon('clock')}<span>${post.reading_minutes} 分钟</span></span>` : ''}
    ${post.pinned ? html`<span class="pin-flag" title="置顶">${icon('pin')}</span>` : ''}
  </div>`;
}

export function postCard(post) {
  return html`<article class="post-preview">
    <a href="/post/${encodeURIComponent(post.slug)}">
      <div class="post-body">
        <h2>${post.title}</h2>
        <p class="summary">${post.summary}</p>
        ${postMeta(post)}
      </div>
      ${post.cover ? html`<div class="preview-img"><img src="${post.cover}" alt="" loading="lazy"></div>` : ''}
    </a>
  </article>`;
}

export function postList(items, { empty = '还没有文章。' } = {}) {
  if (!items.length) return html`<p class="empty">${empty}</p>`;
  return html`<div id="post-list">${items.map(postCard)}</div>`;
}
