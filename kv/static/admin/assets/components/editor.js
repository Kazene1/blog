/* 文章编辑器：Markdown 写作 + 实时预览 + 封面 / 标签 / 状态。

   `renderEditor` 只产结构，`bindEditor` 负责行为；
   保存/发布的规则（slug 校验、置顶唯一性）在后端 services.posts，前端只做必填提示。 */

import { html, qs, raw } from '/static/shared/js/dom.js';
import { openMediaPicker } from './media-picker.js';
import { toast } from '../ui.js';

const STATUS_LABEL = { draft: '草稿', published: '已发布', hidden: '隐藏' };

export function blankPost() {
  return {
    id: null,
    title: '',
    slug: '',
    summary: '',
    content_md: '',
    status: 'draft',
    pinned: false,
    cover: '',
    tags: [],
  };
}

export function renderEditor(post) {
  const tags = (post.tags || []).join(', ');
  return html`
    <div class="panel-head">
      <div>
        <h1>${post.id ? '编辑文章' : '新建文章'}</h1>
        <p class="muted">${post.id ? `#${post.id} · ${STATUS_LABEL[post.status] || post.status}` : '保存后可在列表中继续编辑'}</p>
      </div>
      <div class="toolbar">
        <button class="btn" type="button" data-action="back">返回列表</button>
        <button class="btn" type="button" data-action="save">保存</button>
        <button class="btn primary" type="button" data-action="publish">发布</button>
      </div>
    </div>

    <div class="editor-grid">
      <div class="editor-main">
        <label class="field"><span>标题</span>
          <input name="title" maxlength="200" value="${post.title}" placeholder="文章标题"></label>
        <label class="field"><span>Slug</span>
          <input name="slug" maxlength="120" value="${post.slug}" placeholder="留空则按标题自动生成">
          <small class="hint">用于 /post/{slug}，只能用字母、数字、短横线和中文。</small></label>
        <label class="field"><span>摘要</span>
          <textarea name="summary" rows="2" maxlength="300" placeholder="列表页展示的一句话">${post.summary}</textarea></label>
        <label class="field"><span>正文（Markdown）</span>
          <textarea name="content_md" class="editor-body" spellcheck="false">${post.content_md}</textarea></label>
      </div>

      <aside class="editor-side">
        <label class="field"><span>状态</span>
          <select name="status">
            ${Object.entries(STATUS_LABEL).map(([value, label]) => html`
              <option value="${value}" ${value === post.status ? 'selected' : ''}>${label}</option>`)}
          </select></label>
        <label class="field check">
          <input type="checkbox" name="pinned" ${post.pinned ? 'checked' : ''}>
          <span>置顶</span></label>
        <label class="field"><span>标签（逗号分隔）</span>
          <input name="tags" value="${tags}" placeholder="后端, 随笔"></label>
        <div class="field"><span>封面</span>
          <input name="cover" value="${post.cover}" placeholder="/media/1">
          <div class="cover-actions">
            <button class="btn small" type="button" data-action="pick-cover">从媒体库选择</button>
            <label class="btn small" for="cover-upload">上传</label>
            <input id="cover-upload" type="file" accept="image/*" hidden>
          </div>
          <div class="cover-preview" data-cover-preview>
            ${post.cover ? html`<img src="${post.cover}" alt="封面预览">` : ''}
          </div>
        </div>
        <button class="btn" type="button" data-action="preview">刷新预览</button>
        <div class="preview content" data-preview></div>
      </aside>
    </div>`;
}

export function bindEditor(root, { post, api, onSaved, onBack }) {
  const read = () => ({
    title: qs('[name="title"]', root).value.trim(),
    slug: qs('[name="slug"]', root).value.trim(),
    summary: qs('[name="summary"]', root).value.trim(),
    content_md: qs('[name="content_md"]', root).value,
    status: qs('[name="status"]', root).value,
    pinned: qs('[name="pinned"]', root).checked,
    cover: qs('[name="cover"]', root).value.trim(),
    tags: qs('[name="tags"]', root).value.split(',').map((tag) => tag.trim()).filter(Boolean),
  });

  async function save(statusOverride) {
    const payload = read();
    if (statusOverride) payload.status = statusOverride;
    if (!payload.title) {
      toast('标题不能为空', 'error');
      return;
    }
    try {
      const result = post.id
        ? await api.put(`/api/admin/posts/${post.id}`, payload)
        : await api.post('/api/admin/posts', payload);
      const saved = { ...post, ...payload, id: result.id || post.id, slug: result.slug || payload.slug };
      toast('已保存');
      onSaved(saved);
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function preview() {
    try {
      const result = await api.post('/api/admin/preview', { content_md: read().content_md });
      const target = qs('[data-preview]', root);
      target.innerHTML = result.html || '<p class="muted">（正文为空）</p>';
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function uploadCover(file) {
    const form = new FormData();
    form.append('file', file);
    try {
      const result = await api.post('/api/admin/media', form);
      const url = `/media/${result.media.id}`;
      qs('[name="cover"]', root).value = url;
      qs('[data-cover-preview]', root).innerHTML = `<img src="${url}" alt="封面预览">`;
      toast('封面已上传');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  root.addEventListener('click', (event) => {
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (action === 'save') save();
    else if (action === 'publish') save('published');
    else if (action === 'back') onBack();
    else if (action === 'preview') preview();
    else if (action === 'pick-cover') {
      openMediaPicker(api, (url) => {
        qs('[name="cover"]', root).value = url;
        qs('[data-cover-preview]', root).innerHTML = `<img src="${url}" alt="封面预览">`;
      });
    }
  });

  qs('#cover-upload', root).addEventListener('change', (event) => {
    const file = event.target.files && event.target.files[0];
    if (file) uploadCover(file);
  });

  qs('[data-preview]', root).innerHTML = post.content_md
    ? '<p class="muted">点击「刷新预览」查看渲染结果。</p>'
    : '';
  return { save, preview, read };
}

export const editorRaw = raw;
