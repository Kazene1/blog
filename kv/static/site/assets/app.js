/* KV 前台脚本：原生 ES 模块 + History 路由，无框架、无构建。
   所有来自 API 的文本都经过 esc() 转义；正文 HTML 由服务端渲染（已消毒）。 */

const state = {
  site: null,
  tags: [],
};

const view = document.getElementById('view');
const loading = document.getElementById('loading');

/* ------------------------------------------------------------------ 工具 */
const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));

const fmtDate = (iso, style = 'long') => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  if (style === 'short') return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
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
    const detail = data && data.detail ? data.detail : `请求失败（${response.status}）`;
    const err = new Error(typeof detail === 'string' ? detail : '请求失败');
    err.status = response.status;
    throw err;
  }
  return data;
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

function tagChips(tags, active) {
  if (!tags.length) return '';
  const chips = tags.slice(0, 14).map((tag) => `
    <a class="chip" href="/?tag=${encodeURIComponent(tag.name)}" data-link
       aria-pressed="${active === tag.name ? 'true' : 'false'}">
      ${esc(tag.name)}<span class="n">${tag.count}</span>
    </a>`).join('');
  return `<div class="filters" role="group" aria-label="按标签筛选">
    <a class="chip" href="/" data-link aria-pressed="${active ? 'false' : 'true'}">全部</a>${chips}
  </div>`;
}

function postCard(post) {
  const tags = (post.tags || []).map((tag) => `<span class="tag">${esc(tag)}</span>`).join('');
  return `<li class="post-item">
    <a href="/post/${encodeURIComponent(post.slug)}" data-link>
      <span class="when">${fmtDate(post.published_at || post.created_at, 'short')}</span>
      <span>
        <h3>${esc(post.title)}${post.pinned ? ' <span class="pin-flag">置顶</span>' : ''}</h3>
        <p class="summary">${esc(post.summary)}</p>
        <span class="meta">
          <span>${post.reading_minutes} 分钟阅读</span>
          <span>${post.views} 次浏览</span>
          ${tags ? `<span class="tag-list">${tags}</span>` : ''}
        </span>
      </span>
    </a>
  </li>`;
}

function postList(items) {
  if (!items.length) {
    return '<p class="empty">还没有文章。到 <a href="/admin" rel="nofollow">管理后台</a> 写第一篇吧。</p>';
  }
  return `<ul class="post-list">${items.map(postCard).join('')}</ul>`;
}

/* ------------------------------------------------------------------ 页面 */
async function renderHome(params) {
  const page = Math.max(1, Number(params.get('page') || 1));
  const tag = params.get('tag') || '';
  const query = new URLSearchParams({ page: String(page) });
  if (tag) query.set('tag', tag);
  const data = await api(`/api/posts?${query}`);

  const total = data.total;
  const heroTitle = state.site.site_subtitle || state.site.site_title;
  const tags = state.tags;
  const pager = data.pages > 1 ? `
    <nav class="pager" aria-label="分页">
      <a class="btn" ${page <= 1 ? 'aria-disabled="true" tabindex="-1"' : ''}
         href="${page <= 1 ? '#' : `/?page=${page - 1}${tag ? `&tag=${encodeURIComponent(tag)}` : ''}`}" data-link>← 上一页</a>
      <span class="status">第 ${data.page} / ${data.pages} 页</span>
      <a class="btn" ${page >= data.pages ? 'aria-disabled="true" tabindex="-1"' : ''}
         href="${page >= data.pages ? '#' : `/?page=${page + 1}${tag ? `&tag=${encodeURIComponent(tag)}` : ''}`}" data-link>下一页 →</a>
    </nav>` : '';

  view.innerHTML = `
    <section class="hero">
      <p class="hero-eyebrow">${esc(state.site.site_title)}</p>
      <h1>${esc(heroTitle)}</h1>
      <p>${esc(state.site.site_description)}</p>
      <div class="hero-meta">
        <span>${total} 篇文章</span>
        ${state.site.site_author ? `<span>${esc(state.site.site_author)}</span>` : ''}
        <span><a href="/rss.xml">RSS 订阅</a></span>
      </div>
    </section>
    ${tagChips(tags, tag)}
    <div class="section-head">
      <h2>${tag ? `标签 · ${esc(tag)}` : '最新文章'}</h2>
      <span class="count">${total} 篇</span>
    </div>
    ${postList(data.items)}
    ${pager}`;

  setMeta(
    tag ? `${tag} · ${state.site.site_title}` : `${state.site.site_title} · ${heroTitle}`,
    state.site.site_description,
  );
}

async function renderArchive() {
  const all = [];
  let page = 1;
  let pages = 1;
  do {
    const data = await api(`/api/posts?page=${page}`);
    all.push(...data.items);
    pages = data.pages;
    page += 1;
  } while (page <= pages && page <= 30);

  const groups = new Map();
  for (const post of all) {
    const year = String(new Date(post.published_at || post.created_at).getFullYear());
    if (!groups.has(year)) groups.set(year, []);
    groups.get(year).push(post);
  }
  const blocks = [...groups.entries()].map(([year, items]) => `
    <div class="section-head"><h2>${year}</h2><span class="count">${items.length} 篇</span></div>
    ${postList(items)}`).join('');

  view.innerHTML = `
    <section class="hero">
      <p class="hero-eyebrow">归档</p>
      <h1>全部文章</h1>
      <p>共 ${all.length} 篇，按年份排列。</p>
    </section>
    ${blocks || '<p class="empty">还没有文章。</p>'}
    <div class="pager"><a class="btn" href="/" data-link>← 返回首页</a></div>`;
  setMeta(`归档 · ${state.site.site_title}`, state.site.site_description);
}

function commentBlock(post) {
  if (!post.comments_open) return '';
  const list = post.comments.length
    ? `<ul class="comment-list">${post.comments.map((c) => `
        <li class="comment">
          <div class="comment-head">
            <span class="comment-author">${c.website
              ? `<a href="${esc(c.website)}" target="_blank" rel="nofollow noopener noreferrer">${esc(c.author)}</a>`
              : esc(c.author)}</span>
            <span class="comment-time">${fmtDate(c.created_at)}</span>
          </div>
          <p class="comment-body">${esc(c.content)}</p>
        </li>`).join('')}</ul>`
    : '<p class="no-comments">还没有评论，来说点什么吧。</p>';

  return `<section class="comments" id="comments">
    <h2>评论 <span class="count">${post.comments.length}</span></h2>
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
        <button class="btn btn-primary" type="submit">提交评论</button>
      </div>
      <div id="comment-notice" hidden></div>
    </form>
  </section>`;
}

function neighbourLinks(post) {
  const newer = post.neighbours && post.neighbours.newer;
  const older = post.neighbours && post.neighbours.older;
  if (!newer && !older) return '';
  return `<nav class="neighbours" aria-label="上一篇 / 下一篇">
    ${older
      ? `<a class="neighbour prev" href="/post/${encodeURIComponent(older.slug)}" data-link><span class="label">← 上一篇</span><strong>${esc(older.title)}</strong></a>`
      : '<span></span>'}
    ${newer
      ? `<a class="neighbour next" href="/post/${encodeURIComponent(newer.slug)}" data-link><span class="label">下一篇 →</span><strong>${esc(newer.title)}</strong></a>`
      : ''}
  </nav>`;
}

async function renderPost(slug) {
  let post;
  try {
    post = await api(`/api/posts/${encodeURIComponent(slug)}`);
  } catch (error) {
    view.innerHTML = `<section class="article">
      <a class="back" href="/" data-link>← 返回首页</a>
      <h1>找不到这篇文章</h1>
      <p class="empty">${esc(error.message)}</p>
    </section>`;
    setMeta('文章不存在', '');
    return;
  }

  const tags = (post.tags || []).map((tag) =>
    `<a class="tag" href="/?tag=${encodeURIComponent(tag)}" data-link>${esc(tag)}</a>`).join('');

  view.innerHTML = `
    <article class="article">
      <a class="back" href="/" data-link>← 返回首页</a>
      <h1>${esc(post.title)}</h1>
      <div class="article-meta">
        <span>${fmtDate(post.published_at || post.created_at)}</span>
        <span>${post.reading_minutes} 分钟阅读</span>
        <span>${post.views} 次浏览</span>
        ${post.updated_at && post.updated_at !== post.created_at ? `<span>更新于 ${fmtDate(post.updated_at)}</span>` : ''}
      </div>
      ${post.summary ? `<p class="article-summary">${esc(post.summary)}</p>` : ''}
      <div class="prose">${post.content_html}</div>
      ${tags ? `<div class="article-tags">${tags}</div>` : ''}
      ${neighbourLinks(post)}
    </article>
    ${commentBlock(post)}`;

  setMeta(`${post.title} · ${state.site.site_title}`, post.summary);

  const form = document.getElementById('comment-form');
  if (form) {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const notice = document.getElementById('comment-notice');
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
          // 已直接通过审核：重新拉取详情，让新评论立即可见
          window.setTimeout(async () => {
            await renderPost(post.slug);
            document.getElementById('comments')?.scrollIntoView({ block: 'start' });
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
}

/* ------------------------------------------------------------------ 路由 */
async function render() {
  const { pathname, search } = window.location;
  const params = new URLSearchParams(search);
  loading.hidden = false;
  view.hidden = true;

  document.querySelectorAll('.site-nav a[data-nav]').forEach((link) => {
    const active = (pathname === '/' && link.dataset.nav === 'home')
      || (pathname === '/archive' && link.dataset.nav === 'archive');
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });

  try {
    if (pathname === '/' || pathname === '') {
      await renderHome(params);
    } else if (pathname === '/archive') {
      await renderArchive();
    } else if (pathname.startsWith('/post/')) {
      await renderPost(decodeURIComponent(pathname.slice(6)));
    } else {
      view.innerHTML = `<section class="article"><h1>页面不存在</h1><p class="empty"><a href="/" data-link>返回首页</a></p></section>`;
      setMeta('页面不存在', '');
    }
  } catch (error) {
    view.innerHTML = `<p class="empty">加载失败：${esc(error.message)}<br><a class="btn" href="${esc(window.location.pathname + window.location.search)}">重试</a></p>`;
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
  if (link.target === '_blank' || link.hasAttribute('download') || event.metaKey || event.ctrlKey || event.shiftKey) return;
  if (!href.startsWith('/') || href.startsWith('//')) return;
  if (href.startsWith('/admin') || href.startsWith('/static') || href.startsWith('/media')
      || href.startsWith('/rss') || href.startsWith('/sitemap') || href.startsWith('/api')) return;
  event.preventDefault();
  if (href === window.location.pathname + window.location.search) return;
  navigate(href);
});

window.addEventListener('popstate', render);

/* ------------------------------------------------------------------ 主题 */
const themeToggle = document.getElementById('theme-toggle');
themeToggle.addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme === 'dark';
  document.documentElement.dataset.theme = dark ? 'light' : 'dark';
  try { localStorage.setItem('kv-theme', dark ? 'light' : 'dark'); } catch (error) {}
  themeToggle.setAttribute('aria-label', dark ? '切换到深色' : '切换到浅色');
});

/* ------------------------------------------------------------------ 启动 */
async function boot() {
  try {
    const [siteData, tagData] = await Promise.all([api('/api/site'), api('/api/tags')]);
    state.site = siteData.site;
    state.tags = tagData.items || [];
    document.documentElement.style.setProperty('--accent', state.site.site_accent || '#4f7cff');
    document.getElementById('brand-title').textContent = state.site.site_title;
    document.getElementById('footer-note').textContent =
      state.site.footer_text || `© ${new Date().getFullYear()} ${state.site.site_title}`;
    if (state.site.icp_number) {
      const icp = document.createElement('a');
      icp.href = 'https://beian.miit.gov.cn/';
      icp.target = '_blank';
      icp.rel = 'noopener noreferrer nofollow';
      icp.textContent = state.site.icp_number;
      icp.style.marginLeft = '0.75rem';
      document.getElementById('footer-note').append(icp);
    }
  } catch (error) {
    state.site = { site_title: 'KV', site_subtitle: '', site_description: '', site_accent: '#4f7cff' };
  }
  render();
}

boot();
