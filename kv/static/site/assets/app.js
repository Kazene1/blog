/* 前台入口：装配依赖、注册路由、启动。

   职责边界：
   - 这里只做「接线」：创建 api/data/store/router，把页面渲染结果套进外壳；
   - 页面（pages/*）只负责数据与内容，不碰面包屑/面板以外的 chrome；
   - 壳层（ui.js）只负责 DOM 结构，不请求数据。 */

import { createApi } from '/static/shared/js/api.js';
import { qs } from '/static/shared/js/dom.js';
import { createRouter } from '/static/shared/js/router.js';
import { createStore } from '/static/shared/js/store.js';
import { createThemeController } from '/static/shared/js/theme.js';
import { createData } from './data.js';
import * as ui from './ui.js';
import { renderAbout } from './pages/about.js';
import { renderArchive } from './pages/archive.js';
import { renderHome } from './pages/home.js';
import { renderPost } from './pages/post.js';
import { renderTags } from './pages/tags.js';

const FALLBACK_SITE = {
  site_title: 'KV',
  site_subtitle: '',
  site_description: '',
  site_accent: '#0056b2',
};

const api = createApi();
const data = createData(api);
const store = createStore({ site: FALLBACK_SITE, tags: [] });

const context = () => ({ data, site: store.get().site });

let router;

const routes = [
  { path: '/', render: (ctx) => renderHome({ ...ctx, ...context() }) },
  { path: '/archive', render: (ctx) => renderArchive({ ...ctx, ...context() }) },
  { path: '/tags', render: (ctx) => renderTags({ ...ctx, ...context() }) },
  { path: '/about', render: (ctx) => renderAbout({ ...ctx, ...context() }) },
  { path: '/post/:slug', render: (ctx) => renderPost({ ...ctx, ...context(), router }) },
];

function mountPage(result) {
  ui.setNav(result.nav);
  ui.setBreadcrumb(result.breadcrumb);
  ui.setDocumentMeta(result.title, result.description || '');
  const root = ui.setView(result.html);
  ui.setPanel(result.panel || '');
  try {
    result.setup?.(root);
  } catch (error) {
    /* 局部增强（目录、评论）失败时保留正文，只在控制台留痕 */
    console.error('[kv] 页面增强失败', error);
  }
}

function notFoundPage() {
  return {
    nav: 'home',
    breadcrumb: [{ label: '首页', href: '/' }, { label: '页面不存在' }],
    title: '页面不存在',
    description: '',
    html: ui.html`<h1 class="page-title">页面不存在</h1>
      <p class="empty"><a class="btn" href="/">返回首页</a></p>`,
  };
}

function errorPage(error) {
  return {
    nav: 'home',
    breadcrumb: [{ label: '首页', href: '/' }, { label: '出错了' }],
    title: '出错了',
    description: '',
    html: ui.errorView(error),
  };
}

/** 只接管前台路径；后台、静态资源、订阅源交给浏览器正常跳转。 */
function shouldIntercept(href) {
  return !/^\/(admin|static|media|api)\b|^\/(rss\.xml|sitemap\.xml|robots\.txt)/.test(href);
}

async function boot() {
  try {
    const [site, tags] = await Promise.all([data.site(), data.tags()]);
    store.set({ site, tags });
  } catch (error) {
    console.warn('[kv] 站点信息加载失败，使用默认值', error);
  }

  ui.applySiteChrome(store.get().site);
  ui.initSidebar();
  ui.initBackToTop();
  ui.initSearch((value) => {
    router.navigate(value ? `/?q=${encodeURIComponent(value)}` : '/');
  });
  ui.setLoading(false);

  createThemeController({
    toggle: qs('#mode-toggle'),
    menu: qs('#mode-menu'),
    storageKey: 'kv-theme-mode',
  });

  router = createRouter({
    routes,
    mount: mountPage,
    onError: (error) => {
      if (error.status === 404) {
        mountPage(notFoundPage());
        return;
      }
      console.error('[kv] 渲染失败', error);
      mountPage(errorPage(error));
    },
    shouldIntercept,
    onBeforeRender: () => ui.setLoading(true),
  });

  router.start();
}

boot();
