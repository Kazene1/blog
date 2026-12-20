/* 纯逻辑单测：不依赖浏览器、不依赖服务器。
   运行：node --test tests/frontend/unit.test.mjs */

import test from 'node:test';
import assert from 'node:assert/strict';

import { esc, html, raw, toHtml } from '../../static/shared/js/dom.js';
import { buildQuery, formatBytes, formatDate, formatIso, formatParts } from '../../static/shared/js/format.js';
import { matchPath, matchRoute } from '../../static/shared/js/router.js';
import { ApiError, createApi } from '../../static/shared/js/api.js';

test('esc 转义全部 HTML 敏感字符', () => {
  assert.equal(esc(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  assert.equal(esc(null), '');
  assert.equal(esc(0), '0');
});

test('html 模板默认转义插值，raw 原样输出', () => {
  const title = '<script>alert(1)</script>';
  const output = toHtml(html`<h1>${title}</h1>`);
  assert.ok(output.includes('&lt;script&gt;'));
  assert.ok(!output.includes('<script>'));

  const trusted = toHtml(html`<div>${raw('<b>ok</b>')}</div>`);
  assert.equal(trusted, '<div><b>ok</b></div>');
});

test('html 模板展开数组并跳过空值', () => {
  const items = [html`<li>a</li>`, html`<li>b</li>`];
  assert.equal(toHtml(html`<ul>${items}</ul>`), '<ul><li>a</li><li>b</li></ul>');
  assert.equal(toHtml(html`<p>${null}${undefined}${false}x</p>`), '<p>x</p>');
});

test('日期格式化容错', () => {
  assert.equal(formatDate('2026-12-20T10:00:00'), '2026 年 12 月 20 日');
  assert.equal(formatIso('2026-01-05'), '2026-01-05');
  assert.equal(formatDate('nonsense'), '');
  assert.deepEqual(formatParts('2026-03-09'), { year: '2026', month: '03 月', day: '09' });
});

test('字节与查询串格式化', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(buildQuery({ page: 2, tag: '', q: '中文', x: null }), '?page=2&q=%E4%B8%AD%E6%96%87');
  assert.equal(buildQuery({}), '');
});

test('路由匹配支持参数与尾斜杠', () => {
  assert.deepEqual(matchPath('/post/:slug', '/post/hello-world'), { slug: 'hello-world' });
  assert.deepEqual(matchPath('/post/:slug', '/post/%E4%B8%AD%E6%96%87'), { slug: '中文' });
  assert.equal(matchPath('/post/:slug', '/post'), null);
  assert.deepEqual(matchPath('/archive', '/archive/'), {});
  assert.deepEqual(matchPath('/', '/'), {});
  assert.equal(matchPath('/', '/archive'), null);
});

test('路由表按顺序命中第一个匹配', () => {
  const routes = [{ path: '/' }, { path: '/post/:slug' }];
  assert.equal(matchRoute(routes, '/').route.path, '/');
  assert.deepEqual(matchRoute(routes, '/post/a').params, { slug: 'a' });
  assert.equal(matchRoute(routes, '/nope'), null);
});

test('api 客户端解析 JSON 并把 code/status 带到错误上', async () => {
  const fetchImpl = async (url, init) => {
    if (url.endsWith('/api/site')) {
      return new Response(JSON.stringify({ site: { site_title: 'KV' } }), { status: 200 });
    }
    return new Response(JSON.stringify({ detail: '请求太频繁', code: 'rate_limited', retry_after: 30 }), {
      status: 429,
      headers: { 'content-type': 'application/json' },
    });
  };

  const api = createApi({ baseUrl: 'http://example.test', fetchImpl });
  assert.deepEqual(await api.get('/api/site'), { site: { site_title: 'KV' } });

  await assert.rejects(api.get('/api/whatever'), (error) => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.status, 429);
    assert.equal(error.code, 'rate_limited');
    assert.equal(error.message, '请求太频繁');
    assert.equal(error.isRateLimited, true);
    assert.equal(error.retryAfter, 30);
    return true;
  });
});

test('api 客户端把网络异常包装成 network_error', async () => {
  const api = createApi({ fetchImpl: async () => { throw new Error('boom'); } });
  await assert.rejects(api.get('/api/site'), (error) => {
    assert.equal(error.code, 'network_error');
    assert.equal(error.status, 0);
    return true;
  });
});
