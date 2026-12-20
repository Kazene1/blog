/* 概览：文章 / 评论统计 + 待办快捷入口。 */

import { html } from '/static/shared/js/dom.js';

export const title = '概览';

export async function render({ api }) {
  const stats = await api.get('/api/admin/stats');
  const posts = stats.posts || {};
  const comments = stats.comments || {};

  const card = (label, value, hint, panel) => html`
    <button class="stat-card" type="button" data-open="${panel}">
      <span class="stat-value">${value}</span>
      <span class="stat-label">${label}</span>
      <span class="stat-hint">${hint}</span>
    </button>`;

  return {
    html: html`
      <div class="panel-head">
        <div><h1>概览</h1><p class="muted">站点当前状态</p></div>
      </div>
      <div class="stat-grid">
        ${card('已发布', posts.published || 0, `共 ${posts.total || 0} 篇`, 'posts')}
        ${card('草稿', posts.draft || 0, '等待完成', 'posts')}
        ${card('待审评论', comments.pending || 0, `共 ${comments.total || 0} 条`, 'comments')}
        ${card('媒体文件', stats.media || 0, '图片与附件', 'media')}
      </div>
      <div class="panel-block">
        <h2 class="panel-title">快捷操作</h2>
        <div class="toolbar">
          <button class="btn primary" type="button" data-open="posts" data-new="1">写新文章</button>
          <button class="btn" type="button" data-open="settings">站点设置</button>
          <button class="btn" type="button" data-open="backup">备份数据</button>
        </div>
      </div>`,
    setup(root, ctx) {
      root.addEventListener('click', (event) => {
        const button = event.target.closest('[data-open]');
        if (!button) return;
        ctx.open(button.dataset.open, { create: button.dataset.new === '1' });
      });
    },
  };
}
