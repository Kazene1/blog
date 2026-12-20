/* 文章管理：列表 ↔ 编辑器两种视图。

   视图状态只存在于本模块内（module state），重新进入面板即回到列表；
   这样列表与编辑器的 DOM 生命周期互不干扰。 */

import { html, qs } from '/static/shared/js/dom.js';
import { formatDate } from '/static/shared/js/format.js';
import { toast } from '../ui.js';
import { bindEditor, blankPost, renderEditor } from '../components/editor.js';

export const title = '文章';

let view = { mode: 'list', post: null, filter: 'all', query: '' };

const FILTERS = [
  { value: 'all', label: '全部' },
  { value: 'published', label: '已发布' },
  { value: 'draft', label: '草稿' },
];

const STATUS_LABEL = { draft: '草稿', published: '已发布', hidden: '隐藏' };

function listView({ api, open }) {
  return {
    async html() {
      const params = new URLSearchParams();
      if (view.filter !== 'all') params.set('status', view.filter);
      const query = params.toString();
      const { items } = await api.get(`/api/admin/posts${query ? `?${query}` : ''}`);
      const keyword = view.query.toLowerCase();
      const filtered = keyword
        ? items.filter((post) => post.title.toLowerCase().includes(keyword) || post.slug.includes(keyword))
        : items;

      return html`
        <div class="panel-head">
          <div><h1>文章</h1><p class="muted">共 ${items.length} 篇</p></div>
          <div class="toolbar">
            <input type="search" id="post-search" placeholder="搜索标题 / slug" value="${view.query}">
            <button class="btn primary" type="button" data-new>新建</button>
          </div>
        </div>
        <div class="chips">
          ${FILTERS.map((filter) => html`
            <button class="chip ${filter.value === view.filter ? 'active' : ''}"
              type="button" data-filter="${filter.value}">${filter.label}</button>`)}
        </div>
        ${filtered.length ? html`<table class="table">
          <thead><tr><th>标题</th><th>状态</th><th>标签</th><th>更新时间</th><th></th></tr></thead>
          <tbody>${filtered.map((post) => html`
            <tr>
              <td>
                <button class="link" type="button" data-edit="${post.id}">${post.title || '（无标题）'}</button>
                <div class="muted small">${post.slug}</div>
              </td>
              <td><span class="pill ${post.status}">${STATUS_LABEL[post.status] || post.status}</span></td>
              <td class="muted small">${(post.tags || []).join('、') || '—'}</td>
              <td class="muted small">${formatDate(post.updated_at)}</td>
              <td class="row-actions">
                <button class="btn small" type="button" data-edit="${post.id}">编辑</button>
                <button class="btn small" type="button" data-toggle="${post.id}"
                  data-status="${post.status}">${post.status === 'published' ? '转草稿' : '发布'}</button>
                <button class="btn small danger" type="button" data-delete="${post.id}">删除</button>
              </td>
            </tr>`)}
          </tbody></table>` : html`<p class="empty">没有符合条件的文章。</p>`}`;
    },
    setup(root) {
      root.addEventListener('click', async (event) => {
        if (event.target.closest('[data-new]')) {
          view = { ...view, mode: 'editor', post: blankPost() };
          open('posts', { keep: true });
          return;
        }
        const filter = event.target.closest('[data-filter]');
        if (filter) {
          view = { ...view, filter: filter.dataset.filter };
          open('posts', { keep: true });
          return;
        }
        const edit = event.target.closest('[data-edit]');
        if (edit) {
          const post = await api.get(`/api/admin/posts/${edit.dataset.edit}`);
          view = { ...view, mode: 'editor', post };
          open('posts', { keep: true });
          return;
        }
        const toggle = event.target.closest('[data-toggle]');
        if (toggle) {
          const next = toggle.dataset.status === 'published' ? 'draft' : 'published';
          try {
            await api.post(`/api/admin/posts/${toggle.dataset.toggle}/status`, { status: next });
            toast(next === 'published' ? '已发布' : '已转为草稿');
            open('posts', { keep: true });
          } catch (error) {
            toast(error.message, 'error');
          }
          return;
        }

        const remove = event.target.closest('[data-delete]');
        if (remove) {
          if (!window.confirm('删除后不可恢复，确认删除？')) return;
          try {
            await api.delete(`/api/admin/posts/${remove.dataset.delete}`);
            toast('已删除');
            open('posts', { keep: true });
          } catch (error) {
            toast(error.message, 'error');
          }
        }
      });

      qs('#post-search', root)?.addEventListener('input', (event) => {
        view = { ...view, query: event.target.value.trim() };
        clearTimeout(view.timer);
        view.timer = setTimeout(() => open('posts', { keep: true }), 250);
      });
    },
  };
}

function editorView({ api, open }) {
  const post = view.post || blankPost();
  return {
    html: () => renderEditor(post),
    setup(root) {
      bindEditor(root, {
        post,
        api,
        onSaved(saved) {
          view = { ...view, post: saved };
          open('posts', { keep: true });
        },
        onBack() {
          view = { ...view, mode: 'list', post: null };
          open('posts', { keep: true });
        },
      });
    },
  };
}

export async function render(ctx, options = {}) {
  if (options.create) view = { ...view, mode: 'editor', post: blankPost() };
  const current = view.mode === 'editor' ? editorView(ctx) : listView(ctx);
  const content = typeof current.html === 'function' ? await current.html() : current.html;
  return { html: content, setup: current.setup };
}
