/* KV 前台脚本（原生 ES 模块 + History 路由）。
   版式参考 Chirpy：固定侧栏 + 顶栏面包屑/搜索 + 主区卡片 + 右侧面板。
   所有 API 文本经 esc() 转义；正文 HTML 由服务端渲染并已消毒。 */

const state = {
  site: null,
  tags: [],
  tocObserver: null,
};

const $ = (id) => document.getElementById(id);
const view = $('view');
const loading = $('loading');
const panelBody = $('panel-body');
const breadcrumb = $('breadcrumb');
const topbarTitle = $('topbar-title');

/* ------------------------------------------------------------------ 工具 */
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

const icon = (name, cls = '') => `<svg class="icon ${cls}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;

const fmtDate = (iso) => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
};

const fmtShort = (iso) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return { month: '', day: '', year: '' };
  return {
    month: `${String(date.getMonth() + 1).padStart(2, '0')} 月`,
    day: String(date.getDate()).padStart(2, '0'),
    year: String(date.getFullYear()),
  };
};

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: 'same-origin',
    headers: options.body ? { 'Content-Type': 'application/json' } : {},
    ...options,
  });
  let data = null;
  try { data = await response.json(); } catch (error) { /* 空响应 */ }
  if (!response.ok) {
    const detail = data && data.detail;
    const err = new Error(typeof detail === 'string' ? detail : `请求失败（${response.status}）`);
    err.status = response.status;
    throw err;
  }
  return data;
}

function setBreadcrumb(items) {
  breadcrumb.innerHTML = items.map((item, index) => {
    const last = index === items.length - 1;
    if (last || !item.href) return `<span>${esc(item.label)}</span>`;
    return `<span><a href="${esc(item.href)}" data-link>${esc(item.label)}</a></span>`;
  }).join('');
  topbarTitle.textContent = items[items.length - 1].label;
}

function setMeta(title, description) {
  document.title = title;
  let tag = document.querySelector('meta[name="description"]');
  if (!tag) {
    tag = document.createElement('meta');
    tag.name = 'description';
    document.head.append(tag);
  }
  tag.content = description || '';
}

function markNav(kind) {
  document.querySelectorAll('.nav-item').forEach((item) => {
    item.classList.toggle('active', item.dataset.nav === kind);
  });
}

/* ------------------------------------------------------------------ 组件 */
function postMeta(post, { showViews = false } = {}) {
  const tags = (post.tags || []).map((tag) =>
    `<a href="/?tag=${encodeURIComponent(tag)}" data-link>${esc(tag)}</a>`).join('、');
  return `<div class="post-meta">
    <span class="meta-item">${icon('calendar')}<time datetime="${esc(post.published_at || post.created_at)}">${fmtDate(post.published_at || post.created_at)}</time></span>
    ${post.tags && post.tags.length
      ? `<span class="meta-item">${icon('tag')}<span>${tags}</span></span>` : ''}
    ${showViews ? `<span class="meta-item">${icon('clock')}<span>${post.reading_minutes} 分钟</span></span>` : ''}
    ${post.pinned ? `<span class="pin-flag" title="置顶">${icon('pin')}</span>` : ''}
  </div>`;
}

function postCard(post) {
  const cover = post.cover
    ? `<div class="preview-img"><img src="${esc(post.cover)}" alt="" loading="lazy"></div>`
    : '';
  return `<article class="post-preview">
    <a href="/post/${encodeURIComponent(post.slug)}" data-link>
      <div class="post-body">
        <h2>${esc(post.title)}</h2>
        <p class="summary">${esc(post.summary)}</p>
        ${postMeta(post)}
      </div>
      ${cover}
    </a>
  </article>`;
}

function postList(items, emptyText = '还没有文章。') {
  if (!items.length) return `<p class="empty">${emptyText}</p>`;
  return `<div id="post-list">${items.map(postCard).join('')}</div>`;
}

function pagination(data, base) {
  if (data.pages <= 1) return '';
  const { page, pages } = data;
  const href = (target) => {
    const params = new URLSearchParams(base);
    params.set('page', String(target));
    return `/?${params.toString()}`;
  };
  const parts = [];
  parts.push(page > 1
    ? `<a href="${href(page - 1)}" data-link aria-label="上一页">${icon('arrow-left')}</a>`
    : `<span class="disabled">${icon('arrow-left')}</span>`);

  const push = (n) => parts.push(n === page
    ? `<span class="current" aria-current="page">${n}</span>`
    : `<a href="${href(n)}" data-link>${n}</a>`);
  const gap = () => parts.push('<span class="gap">…</span>');

  const numbers = new Set([1, pages, page, page - 1, page + 1].filter((n) => n >= 1 && n <= pages));
  const sorted = [...numbers].sort((a, b) => a - b);
  let previous = 0;
  for (const n of sorted) {
    if (previous && n - previous > 1) gap();
    push(n);
    previous = n;
  }

  parts.push(page < pages
    ? `<a href="${href(page + 1)}" data-link aria-label="下一页">${icon('arrow-right')}</a>`
    : `<span class="disabled">${icon('arrow-right')}</span>`);

  return `<nav class="pagination" aria-label="分页">${parts.join('')}</nav>`;
}

function panelBlock(title, inner) {
  return `<section class="panel-block"><h2 class="panel-title">${esc(title)}</h2>${inner}</section>`;
}

async function recentPanel(exclude = []) {
  try {
    const data = await api('/api/posts?page=1');
    const items = data.items.filter((post) => !exclude.includes(post.slug)).slice(0, 5);
    if (!items.length) return '';
    return panelBlock('最近更新', `<ul class="panel-list">${items.map((post) =>
      `<li><a href="/post/${encodeURIComponent(post.slug)}" data-link>${esc(post.title)}</a></li>`).join('')}</ul>`);
  } catch (error) {
    return '';
  }
}

/* ------------------------------------------------------------------ 首页 */
async function renderHome(params) {
  markNav('home');
  const page = Math.max(1, Number(params.get('page') || 1));
  const tag = params.get('tag') || '';
  const query = params.get('q') || '';

  const search = new URLSearchParams({ page: String(page) });
  if (tag) search.set('tag', tag);
  if (query) search.set('q', query);
  const data = await api(`/api/posts?${search}`);

  if (tag) {
    setBreadcrumb([{ label: '首页', href: '/' }, { label: `标签：${tag}` }]);
    setMeta(`${tag} · ${state.site.site_title}`, `标签 ${tag} 下的文章`);
  } else if (query) {
    setBreadcrumb([{ label: '首页', href: '/' }, { label: `搜索：${query}` }]);
    setMeta(`搜索 ${query} · ${state.site.site_title}`, '');
  } else {
    setBreadcrumb([{ label: '首页' }]);
    setMeta(`${state.site.site_title} · ${state.site.site_subtitle || ''}`.replace(/ · $/, ''), state.site.site_description);
  }

  const heading = tag
    ? `<h1 class="page-title">标签：${esc(tag)}</h1><p class="page-desc">共 ${data.total} 篇文章</p>`
    : query
      ? `<h1 class="page-title">搜索：${esc(query)}</h1><p class="page-desc">找到 ${data.total} 篇文章</p>`
      : '';

  view.innerHTML = `${heading}${postList(data.items,
    query ? '没有找到匹配的文章。' : '还没有文章，去后台写第一篇吧。')}
    ${pagination(data, query ? { q: query } : tag ? { tag } : {})}`;

  panelBody.innerHTML = `${await recentPanel()}${panelBlock('热门标签', tagsPanelInner())}`;
}

function tagsPanelInner() {
  const tags = state.tags.slice(0, 18);
  if (!tags.length) return '<p class="empty">暂无标签</p>';
  return `<div class="tag-cloud">${tags.map((tag) =>
    `<a class="tag-chip" href="/?tag=${encodeURIComponent(tag.name)}" data-link>${esc(tag.name)}<span class="count">${tag.count}</span></a>`).join('')}</div>`;
}

/* ------------------------------------------------------------------ 归档 */
async function renderArchive() {
  markNav('archive');
  setBreadcrumb([{ label: '首页', href: '/' }, { label: '归档' }]);
  setMeta(`归档 · ${state.site.site_title}`, '按年份浏览全部文章');

  const all = [];
  let page = 1;
  let pages = 1;
  do {
    const data = await api(`/api/posts?page=${page}`);
    all.push(...data.items);
    pages = data.pages;
    page += 1;
  } while (page <= pages && page <= 30);

  const byYear = new Map();
  for (const post of all) {
    const date = new Date(post.published_at || post.created_at);
    const year = String(date.getFullYear());
    if (!byYear.has(year)) byYear.set(year, []);
    byYear.get(year).push(post);
  }

  const timeline = [...byYear.entries()].map(([year, posts]) => `
    <li>
      <div class="year">${year}</div>
      <ul class="year-posts">
        ${posts.map((post) => {
          const day = fmtShort(post.published_at || post.created_at);
          return `<li><a href="/post/${encodeURIComponent(post.slug)}" data-link>
            <time>${day.month}${day.day}</time><span>${esc(post.title)}</span></a></li>`;
        }).join('')}
      </ul>
    </li>`).join('');

  view.innerHTML = `
    <h1 class="page-title">归档</h1>
    <p class="page-desc">共 ${all.length} 篇文章</p>
    ${all.length ? `<ul class="timeline">${timeline}</ul>` : '<p class="empty">还没有文章。</p>'}`;

  panelBody.innerHTML = `${await recentPanel()}${panelBlock('热门标签', tagsPanelInner())}`;
}

/* ------------------------------------------------------------------ 标签页 */
async function renderTags() {
  markNav('tags');
  setBreadcrumb([{ label: '首页', href: '/' }, { label: '标签' }]);
  setMeta(`标签 · ${state.site.site_title}`, '全部文章标签');

  const data = await api('/api/tags');
  const items = data.items || [];
  state.tags = items;

  view.innerHTML = `
    <h1 class="page-title">标签</h1>
    <p class="page-desc">共 ${items.length} 个标签</p>
    ${items.length
      ? `<div class="tag-index">${items.map((tag) => `
          <a href="/?tag=${encodeURIComponent(tag.name)}" data-link>
            <span>${esc(tag.name)}</span><span class="count">${tag.count}</span></a>`).join('')}</div>`
      : '<p class="empty">还没有标签。</p>'}`;

  panelBody.innerHTML = `${await recentPanel()}${panelBlock('热门标签', tagsPanelInner())}`;
}

/* ------------------------------------------------------------------ 关于 */
async function renderAbout() {
  markNav('about');
  setBreadcrumb([{ label: '首页', href: '/' }, { label: '关于' }]);
  setMeta(`关于 · ${state.site.site_title}`, state.site.site_description);

  let total = 0;
  try { total = (await api('/api/posts?page=1')).total; } catch (error) { /* 忽略 */ }

  const links = [];
  if (state.site.social_github) links.push(`<a class="btn" href="${esc(state.site.social_github)}" target="_blank" rel="noopener noreferrer">${icon('github')} GitHub</a>`);
  if (state.site.social_email) links.push(`<a class="btn" href="mailto:${esc(state.site.social_email)}">${icon('mail')} 邮件</a>`);
  links.push(`<a class="btn" href="/rss.xml">${icon('rss')} RSS</a>`);

  view.innerHTML = `
    <h1 class="page-title">关于</h1>
    <p class="page-desc">${esc(state.site.site_subtitle || state.site.site_title)}</p>
    <div class="about-card">
      <h2>${esc(state.site.site_title)}</h2>
      <p>${esc(state.site.site_description || '这里还没有介绍。')}</p>
      <div class="post-meta">
        <span class="meta-item">${icon('info')}<span>${total} 篇文章</span></span>
        ${state.site.site_author ? `<span class="meta-item">${icon('tag')}<span>${esc(state.site.site_author)}</span></span>` : ''}
      </div>
      <div class="about-links">${links.join('')}</div>
    </div>`;

  panelBody.innerHTML = `${await recentPanel()}${panelBlock('热门标签', tagsPanelInner())}`;
}

/* ------------------------------------------------------------------ 文章页 */
function buildToc(contentEl) {
  const headings = [...contentEl.querySelectorAll('h2, h3')];
  if (headings.length < 2) return '';
  const used = new Set();
  const entries = headings.map((heading, index) => {
    let id = heading.id;
    if (!id) {
      id = `h-${index}-${(heading.textContent || '').trim().slice(0, 24).replace(/\s+/g, '-')}`;
      heading.id = id;
    }
    while (used.has(id)) id = `${id}-x`;
    used.add(id);
    return { id, text: heading.textContent.trim(), level: Number(heading.tagName.slice(1)) };
  });

  const links = entries.map((entry) =>
    `<li class="toc-h${entry.level}"><a href="#${esc(entry.id)}">${esc(entry.text)}</a></li>`).join('');
  return `<nav id="toc" aria-label="目录"><h2 class="toc-title">目录</h2><ul>${links}</ul></nav>`;
}

function observeToc(contentEl) {
  if (state.tocObserver) state.tocObserver.disconnect();
  const links = [...document.querySelectorAll('#toc a')];
  if (!links.length) return;
  const map = new Map(links.map((link) => [decodeURIComponent(link.hash.slice(1)), link]));
  state.tocObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      links.forEach((link) => link.classList.remove('active'));
      const link = map.get(entry.target.id);
      if (link) link.classList.add('active');
    }
  }, { rootMargin: '-15% 0px -70% 0px', threshold: [0, 1] });
  document.querySelectorAll('.content h2, .content h3').forEach((heading) => {
    if (map.has(heading.id)) state.tocObserver.observe(heading);
  });
}

function commentBlock(post) {
  if (!post.comments_open) return '';
  const items = post.comments;
  const list = items.length
    ? `<ul class="comment-list">${items.map((comment) => `
        <li class="comment">
          <div class="comment-head">
            <span class="comment-author">${comment.website
              ? `<a href="${esc(comment.website)}" target="_blank" rel="nofollow noopener noreferrer">${esc(comment.author)}</a>`
              : esc(comment.author)}</span>
            <span class="comment-time">${fmtDate(comment.created_at)}</span>
          </div>
          <p class="comment-body">${esc(comment.content)}</p>
        </li>`).join('')}</ul>`
    : '<p class="no-comments">还没有评论，来说点什么吧。</p>';

  return `<section class="comments" id="comments">
    <h2>评论 · ${items.length}</h2>
    ${list}
    <form class="comment-form" id="comment-form" novalidate>
      <h3>写下你的想法</h3>
      <div class="field-row">
        <div class="field"><label for="c-author">昵称 *</label><input id="c-author" name="author" maxlength="40" required></div>
        <div class="field"><label for="c-email">邮箱（不公开）</label><input id="c-email" name="email" type="email" maxlength="200"></div>
        <div class="field"><label for="c-site">网站</label><input id="c-site" name="website" type="url" maxlength="300" placeholder="https://"></div>
      </div>
      <div class="field"><label for="c-content">内容 *</label><textarea id="c-content" name="content" maxlength="2000" required></textarea></div>
      <div class="hp" aria-hidden="true"><label for="c-hp">请勿填写</label><input id="c-hp" name="hp" tabindex="-1" autocomplete="off"></div>
      <div class="form-foot">
        <span class="form-note">支持纯文本，提交后可能需要审核。</span>
        <button class="btn primary" type="submit">提交评论</button>
      </div>
      <div id="comment-notice" hidden></div>
    </form>
  </section>`;
}

function postNavigation(post) {
  const newer = post.neighbours && post.neighbours.newer;
  const older = post.neighbours && post.neighbours.older;
  if (!newer && !older) return '';
  return `<nav class="post-navigation" aria-label="上一篇 / 下一篇">
    ${older
      ? `<a class="nav-btn" href="/post/${encodeURIComponent(older.slug)}" data-link>${icon('arrow-left')}<span>${esc(older.title)}</span></a>`
      : '<span class="nav-btn placeholder" aria-hidden="true"></span>'}
    ${newer
      ? `<a class="nav-btn next" href="/post/${encodeURIComponent(newer.slug)}" data-link><span>${esc(newer.title)}</span>${icon('arrow-right')}</a>`
      : '<span class="nav-btn placeholder" aria-hidden="true"></span>'}
  </nav>`;
}

async function renderPost(slug) {
  markNav('home');
  let post;
  try {
    post = await api(`/api/posts/${encodeURIComponent(slug)}`);
  } catch (error) {
    setBreadcrumb([{ label: '首页', href: '/' }, { label: '文章不存在' }]);
    setMeta('文章不存在', '');
    view.innerHTML = `<p class="empty">${esc(error.message)}<br><a class="btn" href="/" data-link>返回首页</a></p>`;
    panelBody.innerHTML = await recentPanel();
    return;
  }

  setBreadcrumb([{ label: '首页', href: '/' }, { label: post.title }]);
  setMeta(`${post.title} · ${state.site.site_title}`, post.summary);

  const tags = (post.tags || []).map((tag) =>
    `<a class="tag-chip" href="/?tag=${encodeURIComponent(tag)}" data-link>${esc(tag)}</a>`).join('');

  view.innerHTML = `
    <article>
      <header class="post-header">
        <h1>${esc(post.title)}</h1>
        ${post.summary ? `<p class="post-desc">${esc(post.summary)}</p>` : ''}
        <div class="post-meta">
          <span class="meta-item">${icon('calendar')}<time datetime="${esc(post.published_at || post.created_at)}">${fmtDate(post.published_at || post.created_at)}</time></span>
          <span class="meta-item dot">${icon('clock')}<span>${post.reading_minutes} 分钟阅读</span></span>
          ${post.tags && post.tags.length ? `<span class="meta-item dot">${icon('tag')}<span>${(post.tags || []).map(esc).join('、')}</span></span>` : ''}
        </div>
      </header>
      <div class="content">${post.content_html}</div>
      <div class="post-tail">
        <div class="post-tags">${tags || '<span>无标签</span>'}</div>
        <div>${post.views} 次浏览${post.updated_at && post.updated_at !== post.created_at ? ` · 更新于 ${fmtDate(post.updated_at)}` : ''}</div>
      </div>
      ${postNavigation(post)}
    </article>
    ${commentBlock(post)}`;

  panelBody.innerHTML = buildToc(document.querySelector('.content')) || await recentPanel([post.slug]);
  observeToc();
  bindCommentForm(post);
}

function bindCommentForm(post) {
  const form = $('comment-form');
  if (!form) return;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const notice = $('comment-notice');
    const button = form.querySelector('button[type="submit"]');
    const payload = {
      post_slug: post.slug,
      author: form.author.value.trim(),
      email: form.email.value.trim(),
      website: form.website.value.trim(),
      content: form.content.value.trim(),
      hp: form.hp.value,
    };
    if (!payload.author || !payload.content) {
      notice.hidden = false;
      notice.className = 'notice error';
      notice.textContent = '昵称和内容不能为空。';
      return;
    }
    button.disabled = true;
    try {
      const result = await api('/api/comments', { method: 'POST', body: JSON.stringify(payload) });
      notice.hidden = false;
      notice.className = 'notice';
      notice.textContent = result.message || '评论已提交。';
      form.reset();
      if (result.status === 'approved') {
        window.setTimeout(async () => {
          await renderPost(post.slug);
          $('comments')?.scrollIntoView({ block: 'start' });
        }, 350);
      }
    } catch (error) {
      notice.hidden = false;
      notice.className = 'notice error';
      notice.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
}

/* ------------------------------------------------------------------ 路由 */
const ROUTES = {
  '/': renderHome,
  '/archive': renderArchive,
  '/tags': renderTags,
  '/about': renderAbout,
};

async function render() {
  const { pathname, search } = window.location;
  const params = new URLSearchParams(search);
  loading.hidden = false;
  view.hidden = true;
  closeSidebar();

  try {
    if (pathname.startsWith('/post/')) {
      await renderPost(decodeURIComponent(pathname.slice(6)));
    } else if (ROUTES[pathname] || pathname === '') {
      await ROUTES[pathname || '/'](params);
    } else {
      setBreadcrumb([{ label: '首页', href: '/' }, { label: '页面不存在' }]);
      view.innerHTML = '<h1 class="page-title">页面不存在</h1><p class="empty"><a class="btn" href="/" data-link>返回首页</a></p>';
      setMeta('页面不存在', '');
    }
  } catch (error) {
    view.innerHTML = `<p class="empty">加载失败：${esc(error.message)}<br><a class="btn" href="${esc(pathname + search)}">重试</a></p>`;
  } finally {
    loading.hidden = true;
    view.hidden = false;
    window.scrollTo(0, 0);
  }
}

function navigate(url, replace = false) {
  if (replace) window.history.replaceState({}, '', url);
  else window.history.pushState({}, '', url);
  render();
}

document.addEventListener('click', (event) => {
  const link = event.target.closest('a');
  if (!link) return;
  const href = link.getAttribute('href') || '';
  if (link.target === '_blank' || link.hasAttribute('download')) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey) return;
  if (!href.startsWith('/') || href.startsWith('//')) return;
  if (/^\/(admin|static|media|api)\b|^\/(rss|sitemap|robots)/.test(href)) return;
  event.preventDefault();
  const target = href;
  if (target === window.location.pathname + window.location.search) return;
  navigate(target);
});

window.addEventListener('popstate', render);

/* ------------------------------------------------------------------ 主题 */
const modeMenu = $('mode-menu');
const modeToggle = $('mode-toggle');

function applyMode(mode) {
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const dark = mode === 'dark' || (mode === 'system' && systemDark);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.themeMode = mode;
  try { localStorage.setItem('kv-theme-mode', mode); } catch (error) { /* 忽略 */ }
  modeMenu.querySelectorAll('[data-set-mode]').forEach((button) => {
    button.classList.toggle('active', button.dataset.setMode === mode);
  });
  modeToggle.setAttribute('aria-label', `切换主题（当前：${{ light: '浅色', dark: '深色', system: '跟随系统' }[mode]}）`);
}

modeToggle.addEventListener('click', (event) => {
  event.stopPropagation();
  const open = modeMenu.hidden;
  modeMenu.hidden = !open;
  modeToggle.setAttribute('aria-expanded', String(open));
});

modeMenu.addEventListener('click', (event) => {
  const button = event.target.closest('[data-set-mode]');
  if (!button) return;
  applyMode(button.dataset.setMode);
  modeMenu.hidden = true;
  modeToggle.setAttribute('aria-expanded', 'false');
});

document.addEventListener('click', (event) => {
  if (!modeMenu.hidden && !event.target.closest('.mode-group')) {
    modeMenu.hidden = true;
    modeToggle.setAttribute('aria-expanded', 'false');
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    modeMenu.hidden = true;
    closeSidebar();
  }
});

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (document.documentElement.dataset.themeMode === 'system') applyMode('system');
});

/* ------------------------------------------------------------------ 侧栏 / 顶栏 */
const sidebarTrigger = $('sidebar-trigger');
const mask = $('mask');

function openSidebar() {
  document.body.classList.add('sidebar-open');
  mask.hidden = false;
  sidebarTrigger.setAttribute('aria-expanded', 'true');
}

function closeSidebar() {
  document.body.classList.remove('sidebar-open');
  mask.hidden = true;
  sidebarTrigger.setAttribute('aria-expanded', 'false');
}

sidebarTrigger.addEventListener('click', () => {
  if (document.body.classList.contains('sidebar-open')) closeSidebar();
  else openSidebar();
});
mask.addEventListener('click', closeSidebar);

$('sidebar').addEventListener('click', (event) => {
  if (window.innerWidth < 1024 && event.target.closest('a')) closeSidebar();
});

const searchInput = $('search-input');
searchInput.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  const value = searchInput.value.trim();
  navigate(value ? `/?q=${encodeURIComponent(value)}` : '/');
});

const backToTop = $('back-to-top');
backToTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
window.addEventListener('scroll', () => {
  backToTop.classList.toggle('show', window.scrollY > 400);
}, { passive: true });

/* ------------------------------------------------------------------ 启动 */
function applySiteChrome() {
  const site = state.site;
  document.documentElement.style.setProperty('--accent', site.site_accent || '#0056b2');
  $('site-title').textContent = site.site_title;
  $('site-subtitle').textContent = site.site_subtitle || '';
  document.documentElement.lang = site.site_language || 'zh-CN';

  const avatar = document.querySelector('.avatar');
  if (site.site_avatar) {
    const img = $('avatar-img');
    img.src = site.site_avatar;
    img.alt = site.site_title;
    img.hidden = false;
  } else {
    $('avatar-img').remove();
    const fallback = document.createElement('div');
    fallback.className = 'avatar-fallback';
    fallback.textContent = (site.site_title || 'K').trim().slice(0, 1).toUpperCase();
    avatar.append(fallback);
  }

  if (site.social_github) {
    const link = $('side-github');
    link.href = site.social_github;
    link.hidden = false;
  }
  if (site.social_email) {
    const link = $('side-email');
    link.href = `mailto:${site.social_email}`;
    link.hidden = false;
  }

  const note = $('footer-note');
  note.textContent = site.footer_text || `© ${new Date().getFullYear()} ${site.site_title}`;
  if (site.icp_number) {
    const icp = document.createElement('a');
    icp.href = 'https://beian.miit.gov.cn/';
    icp.target = '_blank';
    icp.rel = 'noopener noreferrer nofollow';
    icp.textContent = site.icp_number;
    icp.style.marginLeft = '.6rem';
    note.append(icp);
  }
}

async function boot() {
  try {
    const [siteData, tagData] = await Promise.all([api('/api/site'), api('/api/tags')]);
    state.site = siteData.site;
    state.tags = tagData.items || [];
  } catch (error) {
    state.site = { site_title: 'KV', site_subtitle: '', site_description: '', site_accent: '#0056b2' };
  }
  applySiteChrome();
  applyMode(document.documentElement.dataset.themeMode || 'system');
  render();
}

boot();
