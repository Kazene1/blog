/* 前端路由：纯函数负责匹配，createRouter 负责 history / 点击拦截 / 渲染循环。

   路由表就是数据（见各 app.js），新增页面 = 加一行 + 写一个 render 函数，
   不需要改拦截逻辑。 */

/** '/post/:slug' 匹配 '/post/hello' → { slug: 'hello' }；不匹配返回 null。 */
export function matchPath(pattern, path) {
  const patternParts = splitPath(pattern);
  const pathParts = splitPath(path);
  if (patternParts.length !== pathParts.length) return null;

  const params = {};
  for (let index = 0; index < patternParts.length; index += 1) {
    const expected = patternParts[index];
    const actual = pathParts[index];
    if (expected.startsWith(':')) {
      params[expected.slice(1)] = decodeURIComponent(actual);
    } else if (expected !== actual) {
      return null;
    }
  }
  return params;
}

function splitPath(path) {
  return String(path || '/').replace(/\/+$/, '').split('/').filter((part, index) => index > 0 || part !== '');
}

/** 在路由表里找第一个匹配项。 */
export function matchRoute(routes, path) {
  for (const route of routes) {
    const params = matchPath(route.path, path);
    if (params) return { route, params };
  }
  return null;
}

/**
 * @param {object} options
 * @param {Array<{path: string, render: Function, [key: string]: any}>} options.routes
 * @param {(html: string) => void} options.mount   渲染回调
 * @param {(error: Error) => void} options.onError
 * @param {(href: string) => boolean} options.shouldIntercept
 */
export function createRouter({ routes, mount, onError, shouldIntercept, onBeforeRender }) {
  async function renderCurrent() {
    const { pathname, search } = window.location;
    const matched = matchRoute(routes, pathname);
    const query = new URLSearchParams(search);
    if (onBeforeRender) onBeforeRender(matched, query);

    if (!matched) {
      const error = new Error('页面不存在');
      error.status = 404;
      onError(error, { path: pathname, search });
      return;
    }

    try {
      const output = await matched.route.render({ params: matched.params, query, path: pathname });
      mount(output);
    } catch (error) {
      onError(error, { path: pathname, search });
    }
  }

  function navigate(target, { replace = false } = {}) {
    if (replace) window.history.replaceState({}, '', target);
    else window.history.pushState({}, '', target);
    renderCurrent();
  }

  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest('a[href]');
    if (!link || link.target === '_blank' || link.hasAttribute('download')) return;
    const href = link.getAttribute('href');
    if (!href || !href.startsWith('/') || href.startsWith('//')) return;
    if (shouldIntercept && !shouldIntercept(href)) return;
    event.preventDefault();
    if (href === window.location.pathname + window.location.search) return;
    navigate(href);
  });

  window.addEventListener('popstate', () => renderCurrent());

  return { start: renderCurrent, navigate, refresh: renderCurrent };
}
