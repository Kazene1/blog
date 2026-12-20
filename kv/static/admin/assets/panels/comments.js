/* 评论管理：按状态筛选、单条审核、批量操作。 */

import { html, qs, qsa } from '/static/shared/js/dom.js';
import { formatDate } from '/static/shared/js/format.js';
import { toast } from '../ui.js';

export const title = '评论';

let filter = 'pending';

const FILTERS = [
  { value: 'pending', label: '待审' },
  { value: 'approved', label: '已通过' },
  { value: 'spam', label: '垃圾' },
  { value: 'all', label: '全部' },
];

const LABEL = { pending: '待审', approved: '已通过', spam: '垃圾' };

export async function render({ api, open }) {
  const query = filter === 'all' ? '' : `?status=${filter}`;
  const data = await api.get(`/api/admin/comments${query}`);
  const items = data.items || [];

  return {
    html: html`
      <div class="panel-head">
        <div><h1>评论</h1><p class="muted">待审 ${data.counts?.pending ?? 0} 条</p></div>
        <div class="toolbar">
          <button class="btn" type="button" data-bulk="approved">批量通过</button>
          <button class="btn danger" type="button" data-bulk="spam">批量标记垃圾</button>
        </div>
      </div>
      <div class="chips">
        ${FILTERS.map((item) => html`
          <button class="chip ${item.value === filter ? 'active' : ''}"
            type="button" data-filter="${item.value}">${item.label}</button>`)}
      </div>
      ${items.length ? html`<table class="table">
        <thead><tr>
          <th style="width:2rem"><input type="checkbox" id="check-all" aria-label="全选"></th>
          <th>评论</th><th>文章</th><th>状态</th><th></th>
        </tr></thead>
        <tbody>${items.map((comment) => html`
          <tr>
            <td><input type="checkbox" data-check="${comment.id}" aria-label="选择"></td>
            <td>
              <div class="comment-line">
                <strong>${comment.author}</strong>
                ${comment.email ? html`<span class="muted small">${comment.email}</span>` : ''}
                <span class="muted small">${formatDate(comment.created_at)}</span>
              </div>
              <p class="comment-text">${comment.content}</p>
            </td>
            <td class="muted small"><a href="/post/${encodeURIComponent(comment.post_slug)}"
              target="_blank" rel="noopener">${comment.post_title || comment.post_slug}</a></td>
            <td><span class="pill ${comment.status}">${LABEL[comment.status] || comment.status}</span></td>
            <td class="row-actions">
              ${comment.status !== 'approved' ? html`<button class="btn small" type="button"
                data-status="approved" data-id="${comment.id}">通过</button>` : ''}
              ${comment.status !== 'spam' ? html`<button class="btn small" type="button"
                data-status="spam" data-id="${comment.id}">垃圾</button>` : ''}
              <button class="btn small danger" type="button" data-remove="${comment.id}">删除</button>
            </td>
          </tr>`)}
        </tbody></table>` : html`<p class="empty">没有${filter === 'all' ? '' : FILTERS.find((f) => f.value === filter)?.label}评论。</p>`}`,
    setup(root) {
      qs('#check-all', root)?.addEventListener('change', (event) => {
        qsa('[data-check]', root).forEach((box) => { box.checked = event.target.checked; });
      });

      root.addEventListener('click', async (event) => {
        const chip = event.target.closest('[data-filter]');
        if (chip) {
          filter = chip.dataset.filter;
          open('comments');
          return;
        }

        const status = event.target.closest('[data-status]');
        if (status) {
          try {
            await api.put(`/api/admin/comments/${status.dataset.id}`, { status: status.dataset.status });
            toast('已更新');
            open('comments');
          } catch (error) {
            toast(error.message, 'error');
          }
          return;
        }

        const remove = event.target.closest('[data-remove]');
        if (remove) {
          if (!window.confirm('确认删除这条评论？')) return;
          try {
            await api.delete(`/api/admin/comments/${remove.dataset.remove}`);
            toast('已删除');
            open('comments');
          } catch (error) {
            toast(error.message, 'error');
          }
          return;
        }

        const bulk = event.target.closest('[data-bulk]');
        if (bulk) {
          const ids = qsa('[data-check]:checked', root).map((box) => Number(box.dataset.check));
          if (!ids.length) {
            toast('先选中评论', 'error');
            return;
          }
          try {
            const result = await api.post('/api/admin/comments/bulk', { ids, status: bulk.dataset.bulk });
            toast(`已处理 ${result.changed ?? result.updated ?? 0} 条`);
            open('comments');
          } catch (error) {
            toast(error.message, 'error');
          }
        }
      });
    },
  };
}
