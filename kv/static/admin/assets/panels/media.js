/* 媒体库：上传、复制链接、删除。 */

import { html } from '/static/shared/js/dom.js';
import { formatBytes } from '/static/shared/js/format.js';
import { toast } from '../ui.js';

export const title = '媒体';

export async function render({ api, open }) {
  const data = await api.get('/api/admin/media');
  return {
    html: html`
      <div class="panel-head">
        <div><h1>媒体</h1><p class="muted">共 ${data.items.length} 个文件</p></div>
        <div class="toolbar">
          <label class="btn primary" for="media-upload">上传图片</label>
          <input id="media-upload" type="file" accept="image/*" multiple hidden>
        </div>
      </div>
      <div class="dropzone" id="dropzone">把图片拖到这里，或点击右上角「上传图片」</div>
      ${data.items.length ? html`<div class="media-grid">
        ${data.items.map((item) => html`
          <figure class="media-card">
            <img src="${item.url}" alt="${item.filename}" loading="lazy">
            <figcaption class="meta">
              <span class="name" title="${item.filename}">${item.filename}</span>
              <span class="muted small">${formatBytes(item.size)}</span>
              <span class="row-actions">
                <button class="btn small" type="button" data-copy="${item.url}">复制链接</button>
                <button class="btn small danger" type="button" data-remove="${item.id}">删除</button>
              </span>
            </figcaption>
          </figure>`)}
      </div>` : html`<p class="empty">还没有文件，上传一张图片试试。</p>`}`,
    setup(root) {
      const input = root.querySelector('#media-upload');
      const dropzone = root.querySelector('#dropzone');

      async function upload(files) {
        let done = 0;
        for (const file of files) {
          const form = new FormData();
          form.append('file', file);
          try {
            await api.post('/api/admin/media', form);
            done += 1;
          } catch (error) {
            toast(`${file.name}：${error.message}`, 'error');
          }
        }
        if (done) {
          toast(`已上传 ${done} 个文件`);
          open('media');
        }
      }

      input?.addEventListener('change', () => upload([...(input.files || [])]));

      dropzone?.addEventListener('dragover', (event) => {
        event.preventDefault();
        dropzone.classList.add('drag');
      });
      dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('drag'));
      dropzone?.addEventListener('drop', (event) => {
        event.preventDefault();
        dropzone.classList.remove('drag');
        upload([...event.dataTransfer.files]);
      });

      root.addEventListener('click', async (event) => {
        const copy = event.target.closest('[data-copy]');
        if (copy) {
          try {
            await navigator.clipboard.writeText(location.origin + copy.dataset.copy);
            toast('链接已复制');
          } catch (error) {
            toast(copy.dataset.copy, '');
          }
          return;
        }

        const remove = event.target.closest('[data-remove]');
        if (remove) {
          if (!window.confirm('删除文件不可恢复，确认？')) return;
          try {
            await api.delete(`/api/admin/media/${remove.dataset.remove}`);
            toast('已删除');
            open('media');
          } catch (error) {
            toast(error.message, 'error');
          }
        }
      });
    },
  };
}
