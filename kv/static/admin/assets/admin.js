/* KV 后台：原生 ES 模块，面板式布局，所有请求走同源 Cookie 会话。 */

const el = {
  boot: document.getElementById('boot'),
  gate: document.getElementById('gate'),
  app: document.getElementById('app'),
  content: document.getElementById('content'),
  gateTitle: document.getElementById('gate-title'),
  gateHint: document.getElementById('gate-hint'),
  gateError: document.getElementById('gate-error'),
  setupForm: document.getElementById('setup-form'),
  loginForm: document.getElementById('login-form'),
  pendingBadge: document.getElementById('pending-badge'),
  toast: document.getElementById('toast'),
};

const state = {
  user: null,
  panel: 'overview',
  posts: [],
  editor: null,
  comments: { items: [], filter: 'pending' },
  media: [],
  settings: null,
  previewTimer: null,
};

/* ------------------------------------------------------------------ 基础 */
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

const fmt = (iso) => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

const bytes = (size) => {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
};

async function api(path, options = {}) {
  const init = { credentials: 'same-origin', ...options };
  if (options.body && !(options.body instanceof FormData)) {
    init.headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  }
  const response = await fetch(path, init);
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (error) { data = null; }
  if (!response.ok) {
    const detail = data && data.detail;
    const err = new Error(typeof detail === 'string' ? detail : `请求失败（${response.status}）`);
    err.status = response.status;
    throw err;
  }
  return data;
}

let toastTimer = null;
function toast(message, kind = '') {
  el.toast.textContent = message;
  el.toast.className = `toast ${kind}`;
  el.toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { el.toast.hidden = true; }, 2600);
}

const actions = {};
function bind(id, handler) { actions[id] = handler; }

el.content.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const handler = actions[target.dataset.action];
  if (!handler) return;
  event.preventDefault();
  target.disabled = true;
  try {
    await handler(target, event);
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    target.disabled = false;
  }
});

el.content.addEventListener('submit', async (event) => {
  const form = event.target.closest('form[data-form]');
  if (!form) return;
  event.preventDefault();
  const handler = actions[`form:${form.dataset.form}`];
  if (!handler) return;
  try {
    await handler(form);
  } catch (error) {
    toast(error.message, 'error');
  }
});

/* ------------------------------------------------------------------ 登录 */
function showGate(mode, hint = '') {
  el.boot.hidden = true;
  el.app.hidden = true;
  el.gate.hidden = false;
  el.gateTitle.textContent = mode === 'setup' ? '初始化管理员' : '登录';
  el.gateHint.textContent = hint;
  el.setupForm.hidden = mode !== 'setup';
  el.loginForm.hidden = mode !== 'login';
  const input = el.gate.querySelector('form:not([hidden]) input');
  if (input) input.focus();
}

el.setupForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  el.gateError.hidden = true;
  const form = el.setupForm;
  try {
    await api('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({
        token: form.token.value.trim(),
        username: form.username.value.trim(),
        password: form.password.value,
      }),
    });
    await boot();
  } catch (error) {
    el.gateError.textContent = error.message;
    el.gateError.hidden = false;
  }
});

el.loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  el.gateError.hidden = true;
  const form = el.loginForm;
  try {
    await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        username: form.username.value.trim(),
        password: form.password.value,
      }),
    });
    await boot();
  } catch (error) {
    el.gateError.textContent = error.message;
    el.gateError.hidden = false;
  }
});

document.getElementById('logout').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  state.user = null;
  showGate('login', '已退出登录。');
});

document.getElementById('theme-toggle').addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme === 'dark';
  document.documentElement.dataset.theme = dark ? 'light' : 'dark';
  try { localStorage.setItem('kv-theme', dark ? 'light' : 'dark'); } catch (error) {}
});

document.querySelectorAll('.side-nav button').forEach((button) => {
  button.addEventListener('click', () => switchPanel(button.dataset.panel));
});

/* ------------------------------------------------------------------ 面板切换 */
function markActive(panel) {
  document.querySelectorAll('.side-nav button').forEach((button) => {
    button.classList.toggle('active', button.dataset.panel === panel);
  });
}

async function switchPanel(panel) {
  state.panel = panel;
  markActive(panel);
  el.content.innerHTML = '<p class="empty">加载中…</p>';
  try {
    if (panel === 'overview') await renderOverview();
    else if (panel === 'posts') await renderPosts();
    else if (panel === 'comments') await renderComments();
    else if (panel === 'media') await renderMedia();
    else if (panel === 'settings') await renderSettings();
    else if (panel === 'backup') await renderBackup();
  } catch (error) {
    el.content.innerHTML = `<div class="card"><p class="empty">${esc(error.message)}</p></div>`;
  }
  el.content.focus();
}

async function refreshBadge() {
  try {
    const data = await api('/api/admin/stats');
    const pending = data.comments.pending || 0;
    el.pendingBadge.hidden = pending === 0;
    el.pendingBadge.textContent = String(pending);
  } catch (error) { /* 忽略 */ }
}

/* ------------------------------------------------------------------ 概览 */
async function renderOverview() {
  const data = await api('/api/admin/stats');
  const settings = (await api('/api/admin/settings')).settings;
  const posts = await api('/api/admin/posts?status=published');
  el.content.innerHTML = `
    <div class="page-head">
      <div>
        <h1>概览</h1>
        <p>${esc(settings.site_title)} · ${new Date().toLocaleDateString('zh-CN')}</p>
      </div>
      <div class="head-actions">
        <button class="btn primary" data-action="new-post">写文章</button>
        <a class="btn" href="/" target="_blank" rel="noopener">打开博客 ↗</a>
      </div>
    </div>
    <div class="grid cols-4">
      <div class="stat"><div class="k">已发布</div><div class="v">${data.posts.published}</div></div>
      <div class="stat"><div class="k">草稿</div><div class="v">${data.posts.drafts}</div></div>
      <div class="stat"><div class="k">待审评论</div><div class="v">${data.comments.pending}</div></div>
      <div class="stat"><div class="k">总浏览</div><div class="v">${data.posts.views}</div></div>
    </div>
    <div class="card" style="margin-top:1rem">
      <h2>最近发布</h2>
      ${posts.items.length ? `<table class="table">
        <tbody>${posts.items.slice(0, 6).map((post) => `
          <tr>
            <td class="title-cell">${esc(post.title)}</td>
            <td class="muted">${fmt(post.published_at)}</td>
            <td class="muted">${post.views} 浏览</td>
            <td class="row-actions"><button class="btn small" data-action="edit-post" data-id="${post.id}">编辑</button></td>
          </tr>`).join('')}</tbody>
      </table>` : '<p class="empty">还没有发布文章。</p>'}
    </div>`;
  bind('new-post', startNewPost);
}

/* ------------------------------------------------------------------ 文章列表 */
async function renderPosts() {
  const data = await api('/api/admin/posts');
  state.posts = data.items;
  el.content.innerHTML = `
    <div class="page-head">
      <div><h1>文章</h1><p>共 ${data.total} 篇（含草稿）</p></div>
      <div class="head-actions"><button class="btn primary" data-action="new-post">新建文章</button></div>
    </div>
    <div class="card">
      <div class="toolbar">
        <input type="search" placeholder="搜索标题…" id="post-search">
        <select id="post-filter">
          <option value="">全部状态</option>
          <option value="published">已发布</option>
          <option value="draft">草稿</option>
        </select>
        <span class="spacer"></span>
      </div>
      <div id="post-table"></div>
    </div>`;
  const search = document.getElementById('post-search');
  const filter = document.getElementById('post-filter');
  const draw = () => {
    const keyword = search.value.trim().toLowerCase();
    const status = filter.value;
    const items = state.posts.filter((post) =>
      (!status || post.status === status)
      && (!keyword || post.title.toLowerCase().includes(keyword)));
    document.getElementById('post-table').innerHTML = items.length ? `
      <table class="table">
        <thead><tr><th>标题</th><th>状态</th><th>更新</th><th>浏览</th><th></th></tr></thead>
        <tbody>${items.map((post) => `
          <tr>
            <td class="title-cell">${esc(post.title)}${post.pinned ? ' <span class="pill">置顶</span>' : ''}
              <div class="muted">/post/${esc(post.slug)}</div></td>
            <td><span class="pill ${post.status === 'published' ? 'ok' : 'warn'}">${post.status === 'published' ? '已发布' : '草稿'}</span></td>
            <td class="muted">${fmt(post.updated_at)}</td>
            <td class="muted">${post.views}</td>
            <td class="row-actions">
              <button class="btn small" data-action="edit-post" data-id="${post.id}">编辑</button>
              <button class="btn small" data-action="toggle-post" data-id="${post.id}" data-status="${post.status}">${post.status === 'published' ? '转草稿' : '发布'}</button>
              <button class="btn small danger" data-action="delete-post" data-id="${post.id}" data-title="${esc(post.title)}">删除</button>
            </td>
          </tr>`).join('')}</tbody>
      </table>` : '<p class="empty">没有匹配的文章。</p>';
  };
  search.addEventListener('input', draw);
  filter.addEventListener('change', draw);
  draw();
  bind('new-post', startNewPost);
  bind('edit-post', (button) => editPost(Number(button.dataset.id)));
  bind('toggle-post', async (button) => {
    const next = button.dataset.status === 'published' ? 'draft' : 'published';
    await api(`/api/admin/posts/${button.dataset.id}/status`, { method: 'POST', body: JSON.stringify({ status: next }) });
    toast(next === 'published' ? '已发布' : '已转为草稿');
    await switchPanel('posts');
  });
  bind('delete-post', async (button) => {
    if (!window.confirm(`删除《${button.dataset.title}》及其评论？此操作不可撤销。`)) return;
    await api(`/api/admin/posts/${button.dataset.id}`, { method: 'DELETE' });
    toast('已删除');
    await switchPanel('posts');
  });
}

/* ------------------------------------------------------------------ 编辑器 */
function blankPost() {
  return {
    id: null, title: '', slug: '', summary: '', content_md: '',
    status: 'draft', pinned: false, cover: '', tags: [],
  };
}

function startNewPost() {
  state.editor = blankPost();
  drawEditor();
}

async function editPost(id) {
  const post = await api(`/api/admin/posts/${id}`);
  state.editor = {
    id: post.id,
    title: post.title,
    slug: post.slug,
    summary: post.summary || '',
    content_md: post.content_md || '',
    status: post.status,
    pinned: post.pinned,
    cover: post.cover || '',
    tags: post.tags || [],
  };
  drawEditor();
}

function drawEditor() {
  const post = state.editor;
  el.content.innerHTML = `
    <div class="page-head">
      <div>
        <h1>${post.id ? '编辑文章' : '新建文章'}</h1>
        <p>${post.id ? `/post/${esc(post.slug)}` : '保存后自动生成 slug'} · 支持 Markdown</p>
      </div>
      <div class="head-actions">
        <button class="btn" data-action="back-posts">返回列表</button>
        <button class="btn" data-action="preview-post">预览</button>
        <button class="btn primary" data-action="save-post">保存</button>
      </div>
    </div>
    <div class="editor">
      <div class="editor-main">
        <div class="field editor-title"><input id="e-title" placeholder="标题" value="${esc(post.title)}"></div>
        <div class="field"><textarea class="body" id="e-body" placeholder="用 Markdown 写正文…">${esc(post.content_md)}</textarea></div>
        <div class="md-preview" id="e-preview" hidden></div>
      </div>
      <aside class="editor-side">
        <div class="card">
          <div class="field"><span>状态</span>
            <select id="e-status">
              <option value="draft"${post.status === 'draft' ? ' selected' : ''}>草稿</option>
              <option value="published"${post.status === 'published' ? ' selected' : ''}>已发布</option>
            </select>
          </div>
          <label class="field" style="margin-top:.7rem"><span>置顶</span>
            <input type="checkbox" id="e-pinned"${post.pinned ? ' checked' : ''} style="width:auto">
          </label>
        </div>
        <div class="card">
          <div class="field"><span>Slug</span><input id="e-slug" value="${esc(post.slug)}" placeholder="留空自动生成"></div>
          <div class="field" style="margin-top:.7rem"><span>摘要</span><textarea id="e-summary" rows="3" maxlength="300">${esc(post.summary)}</textarea></div>
          <div class="field" style="margin-top:.7rem"><span>标签（逗号分隔）</span><input id="e-tags" value="${esc((post.tags || []).join(', '))}"></div>
        </div>
        <div class="card">
          <div class="field"><span>封面图片地址</span><input id="e-cover" value="${esc(post.cover)}" placeholder="/media/1"></div>
          <button class="btn small" style="margin-top:.6rem" data-action="pick-cover">从媒体库选择</button>
        </div>
      </aside>
    </div>`;

  bind('back-posts', () => switchPanel('posts'));
  bind('save-post', savePost);
  bind('preview-post', togglePreview);
  bind('pick-cover', pickCover);
}

function readEditor() {
  const get = (id) => document.getElementById(id);
  return {
    title: get('e-title').value.trim(),
    slug: get('e-slug').value.trim(),
    summary: get('e-summary').value.trim(),
    content_md: get('e-body').value,
    status: get('e-status').value,
    pinned: get('e-pinned').checked,
    cover: get('e-cover').value.trim(),
    tags: get('e-tags').value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean),
  };
}

async function savePost() {
  const payload = readEditor();
  if (!payload.title) {
    toast('标题不能为空', 'error');
    return;
  }
  if (state.editor.id) {
    const result = await api(`/api/admin/posts/${state.editor.id}`, {
      method: 'PUT', body: JSON.stringify(payload),
    });
    state.editor = { ...state.editor, ...payload, slug: result.slug };
    toast('已保存');
  } else {
    const result = await api('/api/admin/posts', { method: 'POST', body: JSON.stringify(payload) });
    state.editor = { ...payload, id: result.id, slug: result.slug };
    toast('已创建');
  }
  drawEditor();
}

async function togglePreview() {
  const box = document.getElementById('e-preview');
  if (!box.hidden) {
    box.hidden = true;
    return;
  }
  const { html } = await api('/api/admin/preview', {
    method: 'POST',
    body: JSON.stringify({ content_md: document.getElementById('e-body').value }),
  });
  box.innerHTML = html || '<p class="empty">（空）</p>';
  box.hidden = false;
  box.scrollIntoView({ block: 'nearest' });
}

async function openMediaPicker(onPick) {
  const data = await api('/api/admin/media');
  if (!data.items.length) {
    toast('媒体库还是空的，先去上传图片');
    return;
  }
  const modal = document.createElement('div');
  modal.className = 'gate';
  modal.style.position = 'fixed';
  modal.style.inset = '0';
  modal.style.background = 'rgba(0,0,0,.45)';
  modal.style.zIndex = '70';
  modal.innerHTML = `
    <div class="gate-card" style="width:min(92vw,46rem)">
      <h2 style="margin-bottom:1rem">选择封面</h2>
      <div class="media-grid">
        ${data.items.map((item) => `
          <button class="media-card" type="button" data-url="${esc(item.url)}" style="padding:0;text-align:left;cursor:pointer">
            <img src="${esc(item.url)}" alt="${esc(item.filename)}" loading="lazy">
            <div class="meta"><span class="name">${esc(item.filename)}</span></div>
          </button>`).join('')}
      </div>
      <button class="btn" type="button" style="margin-top:1rem" data-close>取消</button>
    </div>`;
  modal.addEventListener('click', (event) => {
    const card = event.target.closest('[data-url]');
    if (card) {
      onPick(card.dataset.url);
      modal.remove();
      return;
    }
    if (event.target === modal || event.target.closest('[data-close]')) modal.remove();
  });
  document.body.append(modal);
}

function pickCover() {
  return openMediaPicker((url) => {
    const input = document.getElementById('e-cover');
    if (input) input.value = url;
  });
}

/* ------------------------------------------------------------------ 评论 */
async function renderComments() {
  const filter = state.comments.filter;
  const data = await api(`/api/admin/comments${filter ? `?status=${filter}` : ''}`);
  state.comments.items = data.items;
  const counts = data.counts;
  el.content.innerHTML = `
    <div class="page-head">
      <div><h1>评论</h1><p>待审 ${counts.pending} · 已通过 ${counts.approved} · 垃圾 ${counts.spam}</p></div>
    </div>
    <div class="card">
      <div class="tabs">
        ${[['pending', '待审'], ['approved', '已通过'], ['spam', '垃圾'], ['', '全部']].map(([value, label]) => `
          <button data-filter="${value}" class="${filter === value ? 'active' : ''}">${label}</button>`).join('')}
      </div>
      ${data.items.length ? data.items.map((comment) => `
        <article class="comment-item">
          <header>
            <span class="author">${esc(comment.author)}</span>
            <span class="meta">${esc(comment.post_title || '文章已删除')} · ${fmt(comment.created_at)}${comment.website ? ` · <a href="${esc(comment.website)}" target="_blank" rel="nofollow noopener noreferrer">网站</a>` : ''}</span>
            <span class="pill ${comment.status === 'approved' ? 'ok' : comment.status === 'spam' ? 'danger' : 'warn'}">${comment.status === 'approved' ? '已通过' : comment.status === 'spam' ? '垃圾' : '待审'}</span>
          </header>
          <p>${esc(comment.content)}</p>
          <div class="actions">
            ${comment.status !== 'approved' ? `<button class="btn small" data-action="comment-status" data-id="${comment.id}" data-status="approved">通过</button>` : ''}
            ${comment.status !== 'spam' ? `<button class="btn small" data-action="comment-status" data-id="${comment.id}" data-status="spam">标为垃圾</button>` : ''}
            <button class="btn small danger" data-action="comment-delete" data-id="${comment.id}">删除</button>
          </div>
        </article>`).join('') : '<p class="empty">这里还没有评论。</p>'}
    </div>`;

  el.content.querySelectorAll('[data-filter]').forEach((button) => {
    button.addEventListener('click', () => {
      state.comments.filter = button.dataset.filter;
      switchPanel('comments');
    });
  });
  bind('comment-status', async (button) => {
    await api(`/api/admin/comments/${button.dataset.id}`, {
      method: 'PUT', body: JSON.stringify({ status: button.dataset.status }),
    });
    await refreshBadge();
    toast('已更新');
    await switchPanel('comments');
  });
  bind('comment-delete', async (button) => {
    if (!window.confirm('删除这条评论？')) return;
    await api(`/api/admin/comments/${button.dataset.id}`, { method: 'DELETE' });
    await refreshBadge();
    toast('已删除');
    await switchPanel('comments');
  });
}

/* ------------------------------------------------------------------ 媒体 */
async function renderMedia() {
  const data = await api('/api/admin/media');
  state.media = data.items;
  el.content.innerHTML = `
    <div class="page-head">
      <div><h1>媒体库</h1><p>${data.total} 个文件 · 只接受 PNG / JPEG / GIF / WebP</p></div>
      <div class="head-actions">
        <label class="btn primary" style="cursor:pointer">上传图片
          <input type="file" id="media-input" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden>
        </label>
      </div>
    </div>
    <div class="dropzone" id="dropzone">把图片拖到这里，或点击右上角「上传图片」</div>
    <div class="media-grid">
      ${data.items.length ? data.items.map((item) => `
        <figure class="media-card" style="margin:0">
          <img src="${esc(item.url)}" alt="${esc(item.filename)}" loading="lazy">
          <figcaption class="meta">
            <span class="name" title="${esc(item.filename)}">${esc(item.filename)}</span>
            <span>${bytes(item.size)}</span>
            <span style="display:flex;gap:.3rem">
              <button class="btn small" data-action="copy-media" data-url="${esc(item.url)}">复制链接</button>
              <button class="btn small danger" data-action="delete-media" data-id="${item.id}">删除</button>
            </span>
          </figcaption>
        </figure>`).join('') : '<p class="empty">还没有上传任何图片。</p>'}
    </div>`;

  const input = document.getElementById('media-input');
  input.addEventListener('change', () => uploadFiles(input.files));
  const zone = document.getElementById('dropzone');
  zone.addEventListener('click', () => input.click());
  zone.addEventListener('dragover', (event) => {
    event.preventDefault();
    zone.classList.add('drag');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('drag'));
  zone.addEventListener('drop', (event) => {
    event.preventDefault();
    zone.classList.remove('drag');
    uploadFiles(event.dataTransfer.files);
  });

  bind('copy-media', async (button) => {
    const url = `${window.location.origin}${button.dataset.url}`;
    try {
      await navigator.clipboard.writeText(url);
      toast('链接已复制');
    } catch (error) {
      window.prompt('复制这个链接：', url);
    }
  });
  bind('delete-media', async (button) => {
    if (!window.confirm('删除这张图片？引用它的文章会显示不出来。')) return;
    await api(`/api/admin/media/${button.dataset.id}`, { method: 'DELETE' });
    toast('已删除');
    await switchPanel('media');
  });
}

async function uploadFiles(files) {
  if (!files || !files.length) return;
  let done = 0;
  for (const file of files) {
    const form = new FormData();
    form.append('file', file);
    try {
      await api('/api/admin/media', { method: 'POST', body: form });
      done += 1;
    } catch (error) {
      toast(`${file.name}：${error.message}`, 'error');
    }
  }
  if (done) toast(`已上传 ${done} 个文件`);
  await switchPanel('media');
}

/* ------------------------------------------------------------------ 设置 */
async function renderSettings() {
  const settings = (await api('/api/admin/settings')).settings;
  state.settings = settings;
  const text = (name, label, value, hint = '') => `
    <label class="field"><span>${label}</span>
      <input name="${name}" value="${esc(value)}">
      ${hint ? `<small class="muted" style="color:var(--muted);font-size:.75rem">${hint}</small>` : ''}
    </label>`;
  const check = (name, label, value) => `
    <label class="field" style="grid-auto-flow:column;justify-content:start;align-items:center;gap:.5rem">
      <input type="checkbox" name="${name}"${value ? ' checked' : ''} style="width:auto">
      <span>${label}</span>
    </label>`;

  el.content.innerHTML = `
    <div class="page-head"><div><h1>设置</h1><p>站点信息、评论策略与账号安全</p></div></div>
    <form class="form" data-form="settings">
      <div class="card">
        <h2>站点</h2>
        <div class="grid cols-2">
          ${text('site_title', '站点标题', settings.site_title)}
          ${text('site_subtitle', '副标题 / 首页大标题', settings.site_subtitle)}
          ${text('site_author', '作者', settings.site_author)}
          ${text('site_accent', '强调色（链接与高亮，CSS 颜色）', settings.site_accent)}
          ${text('social_github', 'GitHub 链接', settings.social_github)}
          ${text('social_email', '联系邮箱', settings.social_email)}
        </div>
        <div class="grid" style="margin-top:.9rem">
          <label class="field"><span>侧栏头像地址（留空显示站点名首字母）</span>
            <input name="site_avatar" value="${esc(settings.site_avatar || '')}" placeholder="/media/1">
          </label>
          <div><button class="btn small" type="button" data-action="pick-avatar">从媒体库选择头像</button></div>
          <label class="field"><span>站点描述</span><textarea name="site_description" rows="2" maxlength="300">${esc(settings.site_description)}</textarea></label>
          ${text('footer_text', '页脚文字（留空用默认版权）', settings.footer_text)}
          ${text('icp_number', '备案号', settings.icp_number)}
        </div>
      </div>
      <div class="card">
        <h2>阅读与评论</h2>
        <div class="grid cols-2">
          ${text('posts_per_page', '每页文章数（1-50）', settings.posts_per_page)}
          <div></div>
          ${check('comments_enabled', '开启评论', settings.comments_enabled)}
          ${check('comments_need_review', '评论需要审核', settings.comments_need_review)}
        </div>
      </div>
      <div class="head-actions"><button class="btn primary" type="submit">保存设置</button></div>
    </form>
    <form class="form" data-form="password" style="margin-top:1.4rem">
      <div class="card">
        <h2>修改密码</h2>
        <div class="grid cols-2">
          <label class="field"><span>当前密码</span><input type="password" name="current_password" autocomplete="current-password" required></label>
          <label class="field"><span>新密码（至少 10 位）</span><input type="password" name="new_password" autocomplete="new-password" minlength="10" required></label>
        </div>
        <button class="btn" type="submit" style="margin-top:.9rem">更新密码</button>
        <p class="muted" style="color:var(--muted);font-size:.78rem;margin:.6rem 0 0">更新后所有设备都需要重新登录。</p>
      </div>
    </form>`;

  bind('pick-avatar', async () => {
    await openMediaPicker((url) => {
      const input = document.querySelector('input[name="site_avatar"]');
      if (input) input.value = url;
    });
  });

  bind('form:settings', async (form) => {
    const payload = {};
    new FormData(form).forEach((value, key) => {
      payload[key] = value;
    });
    form.querySelectorAll('input[type="checkbox"]').forEach((box) => {
      payload[box.name] = box.checked;
    });
    payload.posts_per_page = Number(payload.posts_per_page || 10);
    await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify(payload) });
    toast('设置已保存');
  });

  bind('form:password', async (form) => {
    await api('/api/auth/password', {
      method: 'POST',
      body: JSON.stringify({
        current_password: form.current_password.value,
        new_password: form.new_password.value,
      }),
    });
    toast('密码已更新，请重新登录');
    window.setTimeout(() => window.location.reload(), 1200);
  });
}

/* ------------------------------------------------------------------ 备份 */
async function renderBackup() {
  el.content.innerHTML = `
    <div class="page-head"><div><h1>备份</h1><p>导出/恢复文章、评论、设置与媒体索引（不含图片文件本身）</p></div></div>
    <div class="card">
      <h2>导出</h2>
      <p class="muted" style="color:var(--muted);font-size:.85rem">下载一个 JSON 文件，包含全部内容数据。建议定期保存到本地。</p>
      <button class="btn primary" data-action="export-backup" style="margin-top:.6rem">下载备份</button>
    </div>
    <div class="card">
      <h2>恢复</h2>
      <p class="muted" style="color:var(--muted);font-size:.85rem">恢复会<strong>清空并替换</strong>现有文章、评论和设置。图片文件需要另外从 <code>data/media</code> 复制。</p>
      <input type="file" id="restore-file" accept="application/json,.json" style="margin-top:.6rem">
      <div><button class="btn danger" data-action="restore-backup" style="margin-top:.6rem">从文件恢复</button></div>
    </div>`;

  bind('export-backup', async () => {
    const response = await fetch('/api/admin/backup', { credentials: 'same-origin' });
    if (!response.ok) throw new Error('导出失败');
    const blob = await response.blob();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `kv-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    toast('备份已下载');
  });

  bind('restore-backup', async () => {
    const input = document.getElementById('restore-file');
    if (!input.files.length) throw new Error('先选择一个备份文件');
    if (!window.confirm('确定用该文件覆盖现有数据？现有文章和评论会被替换。')) return;
    const text = await input.files[0].text();
    let payload;
    try { payload = JSON.parse(text); } catch (error) { throw new Error('文件不是合法 JSON'); }
    const result = await api('/api/admin/restore', { method: 'POST', body: JSON.stringify(payload) });
    toast(`已恢复 ${result.restored.posts} 篇文章`);
    await refreshBadge();
  });
}

/* ------------------------------------------------------------------ 启动 */
async function boot() {
  const authState = await api('/api/auth/state');
  if (!authState.initialized) {
    showGate('setup', '第一次使用：用服务器上的授权码创建管理员。');
    return;
  }
  if (!authState.user) {
    showGate('login');
    return;
  }
  state.user = authState.user;
  el.boot.hidden = true;
  el.gate.hidden = true;
  el.app.hidden = false;
  await refreshBadge();
  await switchPanel('overview');
}

boot().catch((error) => {
  el.boot.textContent = `加载失败：${error.message}`;
});
