/* 前台「外壳」：侧栏、顶栏、面板、回顶、搜索等与页面内容无关的部分。 */

import { html, mount, qs, qsa, raw, toHtml } from '/static/shared/js/dom.js';

const el = {
  view: qs('#view'),
  loading: qs('#loading'),
  panel: qs('#panel-body'),
  breadcrumb: qs('#breadcrumb'),
  topbarTitle: qs('#topbar-title'),
  search: qs('#search-input'),
  backToTop: qs('#back-to-top'),
  avatar: qs('.avatar'),
  avatarImg: qs('#avatar-img'),
};

export function setBreadcrumb(items) {
  const content = items.map((item, index) => {
    const last = index === items.length - 1;
    if (last || !item.href) return html`<span>${item.label}</span>`;
    return html`<span><a href="${item.href}">${item.label}</a></span>`;
  });
  mount(el.breadcrumb, content);
  el.topbarTitle.textContent = items[items.length - 1].label;
}

export function setDocumentMeta(title, description = '') {
  document.title = title;
  let tag = qs('meta[name="description"]');
  if (!tag) {
    tag = document.createElement('meta');
    tag.name = 'description';
    document.head.append(tag);
  }
  tag.content = description;
}

export function setNav(kind) {
  qsa('.nav-item').forEach((item) => {
    item.classList.toggle('active', item.dataset.nav === kind);
  });
}

export function setPanel(content) {
  mount(el.panel, content || '');
}

export function setLoading(isLoading) {
  el.loading.hidden = !isLoading;
  if (isLoading) el.view.hidden = true;
}

/** 渲染页面内容；返回挂载后的根节点，方便 setup 里查询。 */
export function setView(content) {
  el.view.innerHTML = toHtml(content);
  el.loading.hidden = true;
  el.view.hidden = false;
  window.scrollTo(0, 0);
  return el.view;
}

export function errorView(error, { path = '' } = {}) {
  return html`<p class="empty">加载失败：${error.message}<br>
    <a class="btn" href="${path || window.location.pathname + window.location.search}">重试</a></p>`;
}

/** 站点级别的 chrome：标题、头像、社交图标、页脚。 */
export function applySiteChrome(site) {
  document.documentElement.style.setProperty('--accent', site.site_accent || '#0056b2');
  document.documentElement.lang = site.site_language || 'zh-CN';

  const title = qs('#site-title');
  if (title) title.textContent = site.site_title;
  const subtitle = qs('#site-subtitle');
  if (subtitle) subtitle.textContent = site.site_subtitle || '';

  if (site.site_avatar) {
    el.avatarImg.src = site.site_avatar;
    el.avatarImg.alt = site.site_title;
  } else if (el.avatarImg) {
    el.avatarImg.remove();
    const fallback = document.createElement('div');
    fallback.className = 'avatar-fallback';
    fallback.textContent = (site.site_title || 'K').trim().slice(0, 1).toUpperCase();
    el.avatar.append(fallback);
  }

  const github = qs('#side-github');
  if (github && site.social_github) {
    github.href = site.social_github;
    github.hidden = false;
  }
  const email = qs('#side-email');
  if (email && site.social_email) {
    email.href = `mailto:${site.social_email}`;
    email.hidden = false;
  }

  const note = qs('#footer-note');
  if (note) {
    note.textContent = site.footer_text || `© ${new Date().getFullYear()} ${site.site_title}`;
    if (site.icp_number) {
      const icp = document.createElement('a');
      icp.href = 'https://beian.miit.gov.cn/';
      icp.target = '_blank';
      icp.rel = 'noopener noreferrer nofollow';
      icp.textContent = site.icp_number;
      icp.style.marginInlineStart = '.6rem';
      note.append(icp);
    }
  }
}

export function initBackToTop() {
  el.backToTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
  window.addEventListener('scroll', () => {
    el.backToTop.classList.toggle('show', window.scrollY > 400);
  }, { passive: true });
}

export function initSearch(onSubmit) {
  el.search.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    onSubmit(el.search.value.trim());
  });
}

export function initSidebar() {
  const trigger = qs('#sidebar-trigger');
  const mask = qs('#mask');
  const open = () => {
    document.body.classList.add('sidebar-open');
    mask.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
  };
  const close = () => {
    document.body.classList.remove('sidebar-open');
    mask.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
  };
  trigger.addEventListener('click', () => {
    if (document.body.classList.contains('sidebar-open')) close();
    else open();
  });
  mask.addEventListener('click', close);
  qs('#sidebar').addEventListener('click', (event) => {
    if (window.innerWidth < 1024 && event.target.closest('a')) close();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
  });
  return { open, close };
}

export const layoutIcon = (name) => raw(`<svg class="icon" aria-hidden="true"><use href="#i-${name}"></use></svg>`);
export { html };
