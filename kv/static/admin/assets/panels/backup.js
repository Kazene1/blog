/* 备份与恢复：导出 JSON、上传 JSON 恢复。 */

import { html } from '/static/shared/js/dom.js';
import { toast } from '../ui.js';

export const title = '备份';

export async function render({ api, open }) {
  return {
    html: html`
      <div class="panel-head">
        <div><h1>备份</h1><p class="muted">导出包含设置、文章、评论索引与媒体记录</p></div>
      </div>
      <div class="form-section">
        <h2 class="panel-title">导出</h2>
        <p class="muted">下载一个 JSON 文件，建议定期保存到本地。</p>
        <a class="btn primary" href="/api/admin/backup" download>下载备份</a>
      </div>
      <div class="form-section">
        <h2 class="panel-title">恢复</h2>
        <p class="muted">恢复会覆盖同名设置与文章，操作前请先导出当前数据。</p>
        <label class="btn" for="restore-file">选择备份文件</label>
        <input id="restore-file" type="file" accept="application/json,.json" hidden>
        <p id="restore-name" class="muted small"></p>
      </div>`,
    setup(root) {
      const input = root.querySelector('#restore-file');
      input.addEventListener('change', async () => {
        const file = input.files && input.files[0];
        if (!file) return;
        root.querySelector('#restore-name').textContent = file.name;
        if (!window.confirm('恢复会覆盖现有数据，确认继续？')) return;

        let payload;
        try {
          payload = JSON.parse(await file.text());
        } catch (error) {
          toast('文件不是合法的 JSON', 'error');
          return;
        }
        try {
          const result = await api.post('/api/admin/restore', payload);
          toast(`已恢复 ${result.restored?.posts ?? 0} 篇文章`);
          open('overview');
        } catch (error) {
          toast(error.message, 'error');
        }
      });
    },
  };
}
