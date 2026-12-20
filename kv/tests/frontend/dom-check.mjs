/* 单页 DOM 冒烟检查：node dom-check.mjs <baseUrl> <path>

   用 jsdom 加载真实页面，然后 import 真实的 ES 模块（loader 把 /static/* 指到磁盘），
   等首屏渲染完成后断言结构。每个页面单独一个进程，见 run-dom-checks.mjs。 */

import { createRequire } from 'node:module';
import path from 'node:path';

const nativeFetch = globalThis.fetch;
const [base, targetPath = '/'] = process.argv.slice(2);
const url = new URL(targetPath, base);

function loadJsdom() {
  const candidates = [
    process.env.KV_JSDOM_DIR,
    '/tmp/domcheck',
    path.resolve('node_modules'),
    path.resolve('tests/frontend/node_modules'),
  ].filter(Boolean);

  for (const dir of candidates) {
    try {
      const require = createRequire(path.join(dir, 'noop.js'));
      return require('jsdom');
    } catch (error) { /* 继续找下一个 */ }
  }
  throw new Error('未找到 jsdom：请先 `npm i jsdom`，或用 KV_JSDOM_DIR 指定 node_modules 所在目录');
}

const { JSDOM, VirtualConsole } = loadJsdom();
const virtualConsole = new VirtualConsole();
virtualConsole.on('jsdomError', (error) => console.error('[jsdom]', error.message));

const html = await (await nativeFetch(url)).text();
const dom = new JSDOM(html, { url: url.href, pretendToBeVisual: true, virtualConsole });
const { window } = dom;

/* ---- 浏览器 API 补丁 ---- */
window.matchMedia = (query) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
window.IntersectionObserver = class {
  constructor(callback) { this.callback = callback; }
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.scrollTo = () => {};
window.CSS = { escape: (value) => String(value).replace(/[^\w-]/g, '\\$&') };
window.confirm = () => true;
window.alert = () => {};

let cookie = '';
window.fetch = (input, init = {}) => {
  const headers = { ...(init.headers || {}) };
  if (cookie) headers.cookie = cookie;
  return nativeFetch(new URL(input, base).href, { ...init, headers });
};

/* ---- 安装为 node 全局，模块里的裸 document/window 才能取到 ---- */
globalThis.window = window;
globalThis.document = window.document;
globalThis.location = window.location;
globalThis.fetch = window.fetch;
globalThis.CSS = window.CSS;
globalThis.IntersectionObserver = window.IntersectionObserver;
globalThis.matchMedia = window.matchMedia;
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });

const failures = [];
const ok = (condition, message) => { if (!condition) throw new Error(message); };
const check = (name, fn) => {
  try { fn(); } catch (error) { failures.push(`${name}: ${error.message}`); }
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const qs = (selector) => window.document.querySelector(selector);
const qsa = (selector) => [...window.document.querySelectorAll(selector)];
const text = (selector) => qs(selector)?.textContent.trim() || '';
const navTo = (panel) => qsa('.side-nav button').find((button) => button.dataset.panel === panel)?.click();

async function goto(pathName) {
  window.history.pushState({}, '', pathName);
  window.dispatchEvent(new window.PopStateEvent('popstate'));
  await wait(200);
}

/* ---- 后台需要会话 ---- */
async function login() {
  const response = await nativeFetch(new URL('/api/auth/login', base), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      username: process.env.KV_ADMIN_USER || 'admin',
      password: process.env.KV_ADMIN_PASSWORD || 'kv-demo-2026',
    }),
  });
  if (!response.ok) throw new Error(`登录失败：${response.status}`);
  const list = response.headers.getSetCookie ? response.headers.getSetCookie() : [response.headers.get('set-cookie')];
  cookie = list.filter(Boolean).map((item) => item.split(';')[0]).join('; ');
}

const isAdmin = url.pathname.startsWith('/admin');

if (isAdmin) await login();
await import(isAdmin ? '/static/admin/assets/app.js' : '/static/site/assets/app.js');
await wait(900);

if (isAdmin) {
  check('后台进入主界面', () => {
    ok(qs('#app') && !qs('#app').hidden, '#app 仍然隐藏');
    ok(qs('#gate').hidden, '登录门禁仍然可见');
    ok(text('#who').length > 0, '用户名未显示');
  });

  check('概览面板渲染统计卡片', () => {
    ok(qsa('.stat-card').length >= 3, `统计卡片数量 ${qsa('.stat-card').length}`);
    ok(qsa('.side-nav button').length === 6, '侧栏导航项数量不对');
  });

  navTo('posts');
  await wait(500);
  check('文章列表渲染', () => {
    ok(qsa('.table tbody tr').length > 0, '文章表格为空');
    ok(text('.panel-head h1').includes('文章'), '标题不是文章');
  });

  qs('[data-new]')?.click();
  await wait(300);
  check('编辑器渲染', () => {
    ok(!!qs('[name="content_md"]'), '缺少正文输入框');
    ok(!!qs('[data-action="publish"]'), '缺少发布按钮');
  });

  navTo('settings');
  await wait(500);
  check('设置面板渲染表单', () => {
    ok(!!qs('#settings-form'), '缺少设置表单');
    ok(!!qs('[name="site_title"]'), '缺少站点标题字段');
  });

  navTo('comments');
  await wait(500);
  check('评论面板渲染', () => ok(!!qs('.chips'), '缺少状态筛选'));

  navTo('media');
  await wait(500);
  check('媒体面板渲染', () => ok(!!qs('#media-upload'), '缺少上传入口'));

  navTo('backup');
  await wait(400);
  check('备份面板渲染', () => ok(!!qs('#restore-file'), '缺少恢复文件输入'));

  const before = window.document.documentElement.dataset.theme;
  qs('#mode-toggle').click();
  check('后台主题菜单展开', () => ok(!qs('#mode-menu').hidden, '菜单未展开'));
  qsa('[data-set-mode]').find((button) => button.dataset.setMode === 'dark').click();
  check('后台主题切换生效', () => {
    ok(window.document.documentElement.dataset.theme === 'dark', `主题仍是 ${before}`);
    ok(qsa('#mode-menu [data-set-mode="dark"]')[0].classList.contains('active'), '菜单未标记当前项');
  });
} else {
  switch (url.pathname) {
    case '/':
      check('首页渲染文章列表', () => {
        ok(qsa('#post-list article').length > 0, '文章列表为空');
        ok(text('#breadcrumb').includes('首页'), '面包屑缺失');
        ok(document.title.length > 0, '页面标题为空');
      });
      check('侧栏面板渲染', () => {
        ok(qsa('.panel-block').length >= 2, '面板数量不足');
        ok(qsa('.tag-chip, .tag-cloud a').length > 0, '标签为空');
      });

      qs('#mode-toggle').click();
      check('主题菜单展开', () => ok(!qs('#mode-menu').hidden, '菜单未展开'));
      qsa('[data-set-mode]').find((button) => button.dataset.setMode === 'dark').click();
      check('切换到深色', () => {
        ok(window.document.documentElement.dataset.theme === 'dark', 'data-theme 未切换');
        ok(window.document.documentElement.dataset.themeMode === 'dark', 'data-theme-mode 未记录');
      });

      const input = qs('#search-input');
      input.value = '博客';
      input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await wait(600);
      check('搜索跳转有结果', () => {
        ok(window.location.search.includes('q='), `查询串没变：${window.location.search}`);
        ok(text('.page-title').includes('搜索'), '标题不是搜索结果');
      });

      await goto('/tags');
      check('客户端路由到 /tags', () => {
        ok(qsa('.tag-index a').length > 0, '标签索引为空');
        ok(text('.page-title').includes('标签'), '页面标题不对');
      });

      await goto('/archive');
      check('客户端路由到 /archive', () => ok(qsa('.timeline li').length > 0, '归档时间线为空'));

      await goto('/about');
      check('客户端路由到 /about', () => ok(!!qs('.about-card'), '缺少关于卡片'));

      await goto('/nope');
      check('未知路径显示 404', () => ok(document.body.textContent.includes('页面不存在'), '未显示 404'));
      break;

    case '/post/为什么我又重写了一遍博客':
      check('文章页渲染正文', () => {
        ok(text('.post-header h1').length > 0, '标题缺失');
        ok(qsa('.content h2, .content p').length > 0, '正文为空');
      });
      check('目录由正文标题生成', () => ok(qsa('#toc a').length > 1, '目录为空'));
      check('评论区存在', () => ok(!!qs('#comment-form'), '缺少评论表单'));
      check('上下篇导航存在', () => ok(qsa('.post-navigation .nav-btn:not(.placeholder)').length > 0, '缺少上下篇导航'));
      break;

    case '/tags':
      check('标签页渲染索引', () => ok(qsa('.tag-index a').length > 0, '标签索引为空'));
      break;

    case '/archive':
      check('归档页渲染时间线', () => ok(qsa('.timeline li').length > 0, '时间线为空'));
      break;

    case '/about':
      check('关于页渲染卡片', () => ok(!!qs('.about-card'), '缺少关于卡片'));
      break;

    default:
      check('页面有内容', () => ok(document.body.textContent.trim().length > 0, '空白页'));
  }
}

if (failures.length) {
  console.error(`✗ ${targetPath}`);
  failures.forEach((failure) => console.error(`   - ${failure}`));
  process.exit(1);
}
console.log(`✓ ${targetPath}`);
