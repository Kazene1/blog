/* 媒体库选择弹窗：编辑器封面与站点头像共用。 */

import { html, mount } from '/static/shared/js/dom.js';
import { formatBytes } from '/static/shared/js/format.js';
import { toast } from '../ui.js';

export async function openMediaPicker(api, onPick) {
  const data = await api.get('/api/admin/media');
  if (!data.items.length) {
    toast('媒体库还是空的，先去上传图片');
    return;
  }

  const overlay = document.createElement('div');
  overlay.className = 'gate';
  overlay.id = 'media-picker';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:70;overflow:auto';

  mount(overlay, html`<div class="gate-card" style="width:min(92vw,46rem)">
    <h2 style="margin-bottom:1rem">选择图片</h2>
    <div class="media-grid">
      ${data.items.map((item) => html`
        <button class="media-card" type="button" data-url="${item.url}" style="padding:0;text-align:left;cursor:pointer">
          <img src="${item.url}" alt="${item.filename}" loading="lazy">
          <span class="meta"><span class="name">${item.filename}</span>
          <span>${formatBytes(item.size)}</span></span>
        </button>`)}
    </div>
    <button class="btn" type="button" style="margin-top:1rem" data-close>取消</button>
  </div>`);

  overlay.addEventListener('click', (event) => {
    const card = event.target.closest('[data-url]');
    if (card) {
      onPick(card.dataset.url);
      overlay.remove();
      return;
    }
    if (event.target === overlay || event.target.closest('[data-close]')) overlay.remove();
  });
  document.addEventListener('keydown', function escape(event) {
    if (event.key !== 'Escape') return;
    overlay.remove();
    document.removeEventListener('keydown', escape);
  });

  document.body.append(overlay);
}
