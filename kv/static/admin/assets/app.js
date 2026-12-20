/* 后台入口：认证门禁 + 面板路由 + 主题。

   新增一个后台页面 = 在 `static/admin/assets/panels/` 加一个模块并注册到 PANELS，
   再在 index.html 侧栏加一个按钮；不需要改动这里的任何逻辑。 */

import { createApi } from '/static/shared/js/api.js';
import { qs } from '/static/shared/js/dom.js';
import { createThemeController } from '/static/shared/js/theme.js';
import { createAuth } from './auth.js';
import * as ui from './ui.js';
import * as backup from './panels/backup.js';
import * as comments from './panels/comments.js';
import * as media from './panels/media.js';
import * as overview from './panels/overview.js';
import * as posts from './panels/posts.js';
import * as settings from './panels/settings.js';

const PANELS = { overview, posts, comments, media, settings, backup };

const api = createApi();
let current = 'overview';
let site = null;

async function refreshSite() {
  try {
    site = (await api.get('/api/site')).site;
  } catch (error) {
    console.warn('[kv admin] 站点信息读取失败', error);
  }
}

async function refreshBadge() {
  try {
    const data = await api.get('/api/admin/comments?status=pending&limit=1');
    ui.setBadge(data.counts?.pending ?? 0);
  } catch (error) {
    ui.setBadge(0);
  }
}

const ctx = {
  api,
  get site() { return site; },
  toast: ui.toast,
  refreshSite,
  async open(name = current, options = {}) {
    const panel = PANELS[name];
    if (!panel) return;
    current = name;
    ui.setActive(name);
    ui.setContent('<p class="muted">加载中…</p>');
    try {
      const result = await panel.render(ctx, options);
      const root = ui.setContent(result.html);
      result.setup?.(root, ctx);
      if (name === 'comments' || name === 'overview') refreshBadge();
    } catch (error) {
      if (error.status === 401) {
        auth.gate('login', '登录已过期，请重新登录。');
        return;
      }
      console.error('[kv admin] 面板渲染失败', error);
      ui.setContent(`<p class="empty">加载失败：${error.message}<button class="btn" data-retry>重试</button></p>`);
      qs('[data-retry]')?.addEventListener('click', () => ctx.open(name));
    }
  },
};

const auth = createAuth({
  api,
  onReady: async () => {
    const me = await api.get('/api/auth/me');
    qs('#who').textContent = me.user.username;
    await refreshSite();
    ui.showApp();
    await refreshBadge();
    await ctx.open('overview');
  },
});

function initChrome() {
  document.querySelectorAll('.side-nav button').forEach((button) => {
    button.addEventListener('click', () => ctx.open(button.dataset.panel));
  });

  qs('#logout').addEventListener('click', () => auth.logout());

  createThemeController({
    toggle: qs('#mode-toggle'),
    menu: qs('#mode-menu'),
    storageKey: 'kv-admin-theme',
  });

  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      qs('#content form button[type="submit"], #content [data-action="save"]')?.click();
    }
  });
}

async function boot() {
  initChrome();
  const ready = await auth.start();
  if (ready) ui.showApp();
}

boot();
