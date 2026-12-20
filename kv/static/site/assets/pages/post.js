/* 文章页：正文 + 目录 + 上下篇 + 评论。 */

import { html, icon, qs, raw } from '/static/shared/js/dom.js';
import { formatDate } from '/static/shared/js/format.js';
import { bindComments, commentsSection } from '../components/comments.js';
import { sidebarPanels } from '../components/panel.js';
import { activateToc, buildToc, destroyToc } from '../components/toc.js';
import { setPanel } from '../ui.js';

function navigation(post) {
  const { newer, older } = post.neighbours || {};
  if (!newer && !older) return '';
  return html`<nav class="post-navigation" aria-label="上一篇 / 下一篇">
    ${older
      ? html`<a class="nav-btn" href="/post/${encodeURIComponent(older.slug)}">${icon('arrow-left')}<span>${older.title}</span></a>`
      : html`<span class="nav-btn placeholder" aria-hidden="true"></span>`}
    ${newer
      ? html`<a class="nav-btn next" href="/post/${encodeURIComponent(newer.slug)}"><span>${newer.title}</span>${icon('arrow-right')}</a>`
      : html`<span class="nav-btn placeholder" aria-hidden="true"></span>`}
  </nav>`;
}

function notFound(error) {
  return {
    nav: 'home',
    breadcrumb: [{ label: '首页', href: '/' }, { label: '文章不存在' }],
    title: '文章不存在',
    description: '',
    html: html`<p class="empty">${error.message}<br><a class="btn" href="/">返回首页</a></p>`,
  };
}

export async function renderPost({ params, data, site, router }) {
  let post;
  try {
    post = await data.post(decodeURIComponent(params.slug));
  } catch (error) {
    if (error.status === 404) return notFound(error);
    throw error;
  }

  const [recent, tags] = await Promise.all([data.recent(), data.tags()]);
  const tagChips = (post.tags || []).map((tag) => html`
    <a class="tag-chip" href="/?tag=${encodeURIComponent(tag)}">${tag}</a>`);

  return {
    nav: 'home',
    breadcrumb: [{ label: '首页', href: '/' }, { label: post.title }],
    title: `${post.title} · ${site.site_title}`,
    description: post.summary,
    html: html`
      <article>
        <header class="post-header">
          <h1>${post.title}</h1>
          ${post.summary ? html`<p class="post-desc">${post.summary}</p>` : ''}
          <div class="post-meta">
            <span class="meta-item">${icon('calendar')}
              <time datetime="${post.published_at || post.created_at}">${formatDate(post.published_at || post.created_at)}</time>
            </span>
            <span class="meta-item dot">${icon('clock')}<span>${post.reading_minutes} 分钟阅读</span></span>
            ${post.tags && post.tags.length ? html`<span class="meta-item dot">${icon('tag')}<span>${post.tags.join('、')}</span></span>` : ''}
          </div>
        </header>
        <div class="content">${raw(post.content_html)}</div>
        <div class="post-tail">
          <div class="post-tags">${tagChips.length ? tagChips : html`<span>无标签</span>`}</div>
          <div>${post.views} 次浏览${post.updated_at && post.updated_at !== post.created_at
            ? html` · 更新于 ${formatDate(post.updated_at)}` : ''}</div>
        </div>
        ${navigation(post)}
      </article>
      ${commentsSection(post)}`,
    panel: sidebarPanels({ recent, tags, exclude: [post.slug] }),
    setup(root) {
      const toc = buildToc(qs('.content', root));
      if (toc) setPanel(toc);
      activateToc();
      bindComments(post, {
        data,
        onApproved: () => {
          router.refresh();
          setTimeout(() => document.getElementById('comments')?.scrollIntoView({ block: 'start' }), 120);
        },
      });
    },
    destroy: destroyToc,
  };
}
