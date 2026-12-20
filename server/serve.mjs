/* =====================================================================
 * KVM_LC 零依赖静态服务器
 * ---------------------------------------------------------------------
 * 后缀接管政策（在这里强制执行）：
 *   - 仓库与站点里不存在 .html / .css 页面文件 —— 请求一律 404 并说明；
 *   - 任何 .js 只允许内核 /kvm.js 与内核模块 /kvm/*.js，其余 .js 一律拒绝；
 *   - 页面只有一种后缀：.kvm（apps/*.kvm，按 text/plain 提供，无执行权）；
 *   - 首页外壳由本服务器生成（不是仓库里的文件），只含根节点 + 引导脚本：
 *     浏览器必须先加载 kvm 虚拟机，页面才会出现。
 *
 * 用法：node server/serve.mjs [--port 8080]
 * ===================================================================== */
import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MIME = {
  '.kvm': 'text/plain; charset=utf-8',
  '.kvs': 'text/plain; charset=utf-8',
  '.kvl': 'text/plain; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};

/* 三后缀体系：.kvm 页面（替身 html）· .kvs 样式（替身 css）· .kvl 逻辑（替身 js） */
const APP_EXT = /\.(kvm|kvs|kvl)$/;

/* 内核分层白名单：kvm.js 门面 + kvm/ 目录下的内核模块 */
const KERNEL_MODULES = new Set(['core', 'caps', 'mind', 'parser', 'runtime', 'render', 'codegen', 'boot']);

async function serveKernel(dir, file) {
  try {
    const data = await fs.readFile(path.join(dir, file));
    return { status: 200, body: data, type: MIME['.js'], cache: 'no-cache' };
  } catch {
    return policyPage(500, '内核缺失', `找不到 ${file} —— 虚拟机内核不完整。`);
  }
}

/* ------------------------- 引导外壳（原生最小固件，非网页内容） ------------------------- */
function shell() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>KVM_LC</title>
<style>
  html, body { margin: 0; min-height: 100%; background: #070b12; color: #c9d7e8; }
  #kvm-root { min-height: 100vh; font-family: ui-monospace, Menlo, Consolas, monospace; }
  .kvm-nofirmware { padding: 14vh 8vw; color: #fca5a5; font-family: ui-monospace, Menlo, Consolas, monospace; }
</style>
</head>
<body>
<div id="kvm-root"></div>
<script type="module">
/* 固件：只做一件事 —— 把虚拟机叫醒。页面内容一律由虚拟机生成。 */
const root = document.getElementById('kvm-root');
if (location.pathname.startsWith('/admin') || location.hostname.startsWith('admin.')) location.hash = '#/admin.kvm';
try {
  const mod = await import('./kvm.js');
  await mod.KVM.boot(root);
} catch (err) {
  root.textContent = '';
  const box = document.createElement('div');
  box.className = 'kvm-nofirmware';
  const h = document.createElement('div');
  h.textContent = '⚠ KVM 虚拟机未能启动，页面拒绝显示';
  h.style.fontWeight = '700';
  const d = document.createElement('div');
  d.textContent = String(err && (err.stack || err.message) || err);
  d.style.whiteSpace = 'pre-wrap';
  d.style.fontSize = '13px';
  d.style.marginTop = '10px';
  d.style.opacity = '.8';
  box.appendChild(h); box.appendChild(d);
  root.appendChild(box);
  console.error('[KVM] 虚拟机加载失败：', err);
}
</script>
<noscript>
  <div class="kvm-nofirmware">KVM_LC 需要 JavaScript 才能启动虚拟机 —— 网页不会以原生形态出现。</div>
</noscript>
</body>
</html>
`;
}

const esc = (v) => String(v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function policyPage(status, title, detail) {
  const body = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title>
<style>body{margin:0;padding:14vh 8vw;background:#0c0a09;color:#fca5a5;font-family:ui-monospace,Menlo,Consolas,monospace}
h1{font-size:20px}p{color:#a8a29e;font-size:14px;line-height:1.8;max-width:640px}
code{color:#fdba74}</style></head>
<body><h1>⛔ ${title}</h1><p>${detail}</p>
<p>KVM_LC 的站点里只有三种合法地址：<code>/</code>（引导外壳）、<code>/kvm.js</code>（虚拟机内核）、
<code>/apps/*.kvm</code>（页面）与它 <code>@use</code> 的 <code>*.kvs</code>（样式）、<code>*.kvl</code>（逻辑）。</p>
<p>想看页面？打开 <code>/#/counter.kvm</code> —— 虚拟机先启动，然后才把页面翻译出来。</p>
</body></html>`;
  return { status, body: Buffer.from(body, 'utf8'), type: 'text/html; charset=utf-8' };
}

const TAKEOVER_DETAIL = {
  '.html': '.html 后缀已被 KVM_LC 接管 —— 站点里不再有 HTML 页面，页面一律写成 .kvm，由虚拟机翻译。',
  '.htm': '.htm 后缀已被 KVM_LC 接管 —— 站点里不再有 HTML 页面，页面一律写成 .kvm，由虚拟机翻译。',
  '.css': '.css 后缀已被 KVM_LC 接管 —— 样式写在 .kvm 的 @skin 段里，由虚拟机翻译成原生 CSS。',
  '.js': '.js 后缀已被 KVM_LC 接管 —— 逻辑写在 .kvm 的 @mind 段（或 .kvl）里；只放行虚拟机内核 /kvm.js 与 /kvm/*.js。',
};

async function route(pathname) {
  if (pathname === '/' || pathname === '/admin' || pathname === '/admin/') {
    return { status: 200, body: Buffer.from(shell(), 'utf8'), type: 'text/html; charset=utf-8' };
  }
  if (pathname === '/favicon.ico') return { status: 204, body: Buffer.alloc(0), type: 'image/x-icon' };

  const ext = path.extname(pathname).toLowerCase();

  if (ext === '.html' || ext === '.htm' || ext === '.css') {
    return policyPage(404, '后缀已被接管', TAKEOVER_DETAIL[ext]);
  }
  if (ext === '.js') {
    /* 内核白名单：/kvm.js（门面）+ /kvm/<模块>.js（内核分层），其余一律接管 */
    if (pathname === '/kvm.js') return await serveKernel(ROOT, 'kvm.js');
    const m = pathname.match(/^\/kvm\/([a-z]+)\.js$/);
    if (m && KERNEL_MODULES.has(m[1])) return await serveKernel(path.join(ROOT, 'kvm'), `${m[1]}.js`);
    return policyPage(404, '后缀已被接管', TAKEOVER_DETAIL['.js']);
  }

  if (APP_EXT.test(ext)) {
    /* 只允许 apps/ 下的纯文件名，拒绝任何路径穿越 */
    const rel = pathname.replace(/^\/+/, '');
    if (!/^apps\/[A-Za-z0-9_-]+\.(kvm|kvs|kvl)$/.test(rel)) {
      return policyPage(404, '应用地址不合法', `只允许 apps/纯名字.kvm / .kvs / .kvl，收到：<code>${esc(rel)}</code>`);
    }
    const file = path.join(ROOT, rel);
    if (!file.startsWith(path.join(ROOT, 'apps'))) return policyPage(400, '路径非法', '路径穿越被拒绝。');
    try {
      const data = await fs.readFile(file);
      /* text/plain：源码直接打开时只有文本，没有任何执行权 */
      return { status: 200, body: data, type: MIME[ext] || MIME['.kvm'], cache: 'no-cache' };
    } catch {
      return policyPage(404, '应用不存在', `没有这个文件：<code>${esc(rel)}</code>`);
    }
  }

  if (ext === '.mjs' || ext === '.md' || ext === '.json') {
    return policyPage(404, '不对外提供', `站点不提供 <code>${esc(ext)}</code> 文件（服务器工具不参与网页运行）。`);
  }

  return policyPage(404, '未知地址', `KVM 站点没有这个地址：<code>${esc(pathname)}</code>`);
}

export function createServer() {
  return http.createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const p = policyPage(405, '方法不被允许', `KVM 站点只接受 GET，收到：${req.method}。`);
      res.writeHead(p.status, { 'Content-Type': p.type });
      res.end(req.method === 'HEAD' ? undefined : p.body);
      return;
    }
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch {
      res.writeHead(400); res.end('bad request'); return;
    }
    try {
      const r = await route(pathname);
      const headers = {
        'Content-Type': r.type,
        'X-Powered-By': 'KVM_LC',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      };
      if (r.cache) headers['Cache-Control'] = r.cache;
      res.writeHead(r.status, headers);
      res.end(req.method === 'HEAD' ? undefined : r.body);
      console.log(`${req.method} ${pathname.replace(/[\r\n]/g, ' ')} -> ${r.status}`);
    } catch (err) {
      console.error(err);
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('KVM server error');
    }
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const idx = process.argv.indexOf('--port');
  const port = idx >= 0 ? Number(process.argv[idx + 1]) : Number(process.env.PORT || 8080);
  const srv = createServer();
  srv.listen(port, '0.0.0.0', () => {
    const actual = srv.address().port;
    console.log(`KVM_LC server listening on http://localhost:${actual}/`);
    console.log(`  shell : /            (generated, no .html in repo)`);
    console.log(`  kernel: /kvm.js + /kvm/*.js（内核白名单）`);
    fs.readdir(path.join(ROOT, 'apps'))
      .then((names) => names.filter((n) => n.endsWith('.kvm')).sort())
      .then((names) => console.log(`  apps  : ${names.map((n) => '/#/' + n).join('  ')}`))
      .catch(() => console.log('  apps  : (apps/ 不可读)'));
    console.log(`LISTENING ${actual}`);
  });
}
