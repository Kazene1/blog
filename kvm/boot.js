/* =====================================================================
 * KVM_LC · 挂载与启动：mount / 路由 / boot（页面必须先穿过虚拟机）+ KVM 门面对象
 * 从内核单文件按层拆出；公共 API 统一经 kvm.js 门面导出。
 * ================================================================== */
import { fail, faults, VERSION, TAGS, SKIN_PROPS, EVENTS, KERNEL_CSS } from './core.js';
import { parse, verify, resolveUses } from './parser.js';
import { createRuntime } from './runtime.js';
import { render } from './render.js';
import { translate, assemble } from './codegen.js';
/* ==================================================================
 * 挂载与启动：网页必须先经过 kvm 虚拟机才能出现。
 * ================================================================== */
export const DEFAULT_PAGE = 'blog.kvm';

function countNodes(el) {
  if (!el) return 0;
  let n = 1;
  for (const c of el.childNodes) n += countNodes(c);
  return n;
}

export function mount(source, root, opts = {}) {
  const prog = typeof source === 'string' ? parse(source, opts.sourceName || '<kvm>') : source;
  const doc = opts.document || globalThis.document;
  if (!doc) fail('mount 需要 document 环境', 0, 0, prog.sourceName);
  const runtime = createRuntime(prog, opts.hooks || {}, {
    maxEffects: opts.maxEffects,
    maxLoop: opts.maxLoop,
  });
  const view = render(prog, root, runtime, doc);
  return {
    prog,
    runtime,
    view,
    call: (...a) => runtime.call(...a),
    get: (n) => runtime.get(n),
    set: (n, v) => runtime.set(n, v),
    state: () => runtime.inspect(),
    stats() {
      const s = runtime.stats();
      s.domNodes = view.stage && view.stage.parentNode ? countNodes(view.stage) : 0;
      return s;
    },
    sweep: () => runtime.sweep(),
    faults: () => faults.snapshot(),
    dispose() {
      view.dispose();
      runtime.dispose();
    },
  };
}

function sleep(ms) { return ms <= 0 ? Promise.resolve() : new Promise((r) => setTimeout(r, ms)); }

function clearEl(el) { while (el.firstChild) el.removeChild(el.firstChild); }

/** 从 hash 解析应用名：#/counter.kvm → counter.kvm（只允许纯文件名）。 */
export function routePage(hash, opts = {}) {
  if (opts.page) return opts.page;
  const h = typeof hash === 'string' ? hash : (typeof location !== 'undefined' ? location.hash : '');
  const m = h.match(/^#\/?(.*)$/);
  const raw = m ? m[1] : '';
  if (!raw) return DEFAULT_PAGE;
  if (!/^[A-Za-z0-9_-]+\.kvm$/.test(raw)) return `__invalid__:${raw}`;
  return raw;
}

function showFatal(root, doc, title, detail) {
  clearEl(root);
  const box = doc.createElement('div');
  box.style.cssText = 'max-width:560px;margin:12vh auto;padding:24px 28px;border:1px solid #7f1d1d;border-radius:12px;background:#1c1014;color:#fecaca;font-family:ui-monospace,Menlo,Consolas,monospace';
  const h = doc.createElement('div');
  h.textContent = '⚠ ' + title;
  h.style.cssText = 'font-size:18px;font-weight:700;margin-bottom:10px;color:#fca5a5';
  const d = doc.createElement('div');
  d.textContent = detail;
  d.style.cssText = 'white-space:pre-wrap;font-size:13px;line-height:1.7;color:#f5d0d0';
  const f = doc.createElement('div');
  f.textContent = `KVM_LC 只认 .kvm 应用 · 可用应用：${DEFAULT_PAGE}`;
  f.style.cssText = 'margin-top:14px;font-size:12px;color:#9f5a62';
  box.appendChild(h); box.appendChild(d); box.appendChild(f);
  root.appendChild(box);
}

/** 虚拟机启动：BIOS → 获取 .kvm → 编译 → 渲染。页面在此之后才出现。 */
export async function boot(root, opts = {}) {
  const doc = opts.document || (typeof document !== 'undefined' ? document : null);
  if (!doc) fail('boot 需要浏览器环境', 0, 0, '');
  const delay = opts.delay === undefined ? 60 : opts.delay;
  const fetchFn = opts.fetch || (typeof fetch === 'function' ? (...a) => fetch(...a) : null);

  /* 故障浮层：任何兜底事件都画到页面右下角（可 opts.faultOverlay=false 关闭） */
  faults.setHook((msg) => {
    if (opts.faultOverlay === false) return;
    const chip = doc.createElement('div');
    chip.textContent = `⚡ ${msg}`;
    chip.style.cssText = 'position:fixed;right:14px;bottom:14px;max-width:420px;z-index:99999;'
      + 'background:#1c1014;color:#fca5a5;border:1px solid #7f1d1d;border-radius:10px;'
      + 'padding:10px 14px;font:12px/1.6 ui-monospace,Menlo,Consolas,monospace;box-shadow:0 8px 24px #00000080';
    root.appendChild(chip);
    const t = setTimeout(() => { if (chip.parentNode) chip.parentNode.removeChild(chip); }, 4500);
    if (t.unref) t.unref();
  });

  /* hash 路由监听：每次打开/切换应用都重新走一遍虚拟机 */
  if (!root.__kvmHashBound) {
    root.__kvmHashBound = true;
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('hashchange', () => {
        if (root.__kvmBooting) return;
        boot(root, opts).catch((err) => showFatal(root, doc, '虚拟机启动失败', String(err && err.message || err)));
      });
    }
  }
  if (root.__kvmHandle) { root.__kvmHandle.dispose(); root.__kvmHandle = null; }
  if (root.__kvmSweep) { clearInterval(root.__kvmSweep); root.__kvmSweep = null; }
  root.__kvmBooting = true;

  try {
    clearEl(root);

    /* ---- BIOS：先让虚拟机自己出现 ---- */
    const bios = doc.createElement('div');
    bios.style.cssText = 'font-family:ui-monospace,Menlo,Consolas,monospace;padding:14vh 8vw;color:#a7f3d0';
    const logo = doc.createElement('div');
    logo.textContent = 'KVM_LC // 网页虚拟机';
    logo.style.cssText = 'font-size:22px;font-weight:800;letter-spacing:2px;color:#34d399';
    const ver = doc.createElement('div');
    ver.textContent = `kernel ${VERSION} · 每一个网页都必须先穿过这里`;
    ver.style.cssText = 'font-size:12px;color:#6ee7b7;margin-top:6px;opacity:.8';
    const list = doc.createElement('div');
    list.style.cssText = 'margin-top:22px;font-size:13px;line-height:2.1';
    bios.appendChild(logo); bios.appendChild(ver); bios.appendChild(list);
    root.appendChild(bios);

    const steps = ['核心 kvm.js 载入 …', '词法 / 语法分析器就绪', '渲染器 / 样式引擎就绪'];
    for (const s of steps) {
      const line = doc.createElement('div');
      line.textContent = '· ' + s;
      line.style.cssText = 'opacity:.35';
      list.appendChild(line);
      await sleep(delay);
      line.textContent = '✓ ' + s;
      line.style.opacity = '1';
    }

    /* ---- 路由 ---- */
    const page = routePage(typeof location !== 'undefined' ? location.hash : '', opts);
    if (page.startsWith('__invalid__:')) {
      showFatal(root, doc, '非法的应用地址', `KVM 路由只接受 #/名字.kvm 形式，收到：${page.slice(12)}`);
      return null;
    }

    const fetching = doc.createElement('div');
    fetching.textContent = `· 获取应用 ${page} …`;
    fetching.style.cssText = 'opacity:.35';
    list.appendChild(fetching);
    await sleep(delay);

    if (!page.endsWith('.kvm')) {
      showFatal(root, doc, '后缀不被接受', `KVM_LC 不认这个后缀：${page}（只认 .kvm）`);
      return null;
    }
    if (!fetchFn) {
      showFatal(root, doc, '无法获取应用', '当前环境没有 fetch');
      return null;
    }

    let res, source;
    try {
      res = await fetchFn(opts.base || `apps/${page}`);
    } catch (err) {
      showFatal(root, doc, '获取应用失败', String(err && err.message || err));
      return null;
    }
    if (!res.ok) {
      showFatal(root, doc, `${res.status} · 应用不存在`, `KVM 找不到 ${page}。仓库里只有 .kvm 应用（apps/*.kvm）。`);
      return null;
    }
    source = await res.text();
    fetching.textContent = `✓ 获取应用 ${page}`;
    fetching.style.opacity = '1';

    /* ---- @use 解析：.kvs 样式 / .kvl 逻辑 按需拉取并合并 ---- */
    let usesNote = '';
    try {
      const before = source;
      source = await resolveUses(source, {
        sourceName: page,
        read: async (name) => {
          const r = await fetchFn(`${opts.base || 'apps/'}${name}`);
          if (!r || !r.ok) fail(`@use 引入的 ${name} 读取失败（${r ? r.status : '无响应'}）`, 1, 1, page);
          return r.text();
        },
      });
      if (source !== before) usesNote = '（含 @use 合并）';
    } catch (err) {
      showFatal(root, doc, '@use 解析失败', String(err && err.message || err));
      return null;
    }

    const compiling = doc.createElement('div');
    compiling.textContent = `· 编译 & 挂载${usesNote} …`;
    compiling.style.cssText = 'opacity:.35';
    list.appendChild(compiling);
    await sleep(delay);

    /* ---- 编译 + 渲染：页面到这里才诞生 ---- */
    let handle;
    try {
      handle = mount(source, root, { ...opts, sourceName: page, document: doc });
    } catch (err) {
      showFatal(root, doc, '编译失败', String(err && err.message || err));
      return null;
    }
    compiling.textContent = '✓ 编译 & 挂载';
    compiling.style.opacity = '1';
    /* BIOS 与页面共存一瞬，随后 BIOS 让位 */
    await sleep(delay);
    if (handle.view && handle.view.stage && handle.view.stage.parentNode === root) {
      /* 页面在 root 里与 bios 并列 —— 移除 bios */
      if (bios.parentNode) bios.parentNode.removeChild(bios);
    }
    root.__kvmHandle = handle;

    /* 自动泄漏清扫：哪怕页面写得臃肿，虚拟机也定期兜底回收 */
    if (opts.autoSweep !== false) {
      root.__kvmSweep = setInterval(() => {
        try { if (root.__kvmHandle) root.__kvmHandle.sweep(); } catch { /* 清扫自身绝不影响页面 */ }
      }, opts.sweepInterval || 30000);
      if (root.__kvmSweep.unref) root.__kvmSweep.unref();
    }
    return handle;
  } finally {
    root.__kvmBooting = false;
  }
}

/* ------------------------------------------------------------------ 门面 */
export const KVM = {
  version: VERSION,
  parse,
  verify,
  resolveUses,
  translate,
  assemble,
  mount,
  boot,
  createRuntime,
  render,
  routePage,
  faults,
  DEFAULT_PAGE,
  TAGS,
  SKIN_PROPS,
  EVENTS,
  KERNEL_CSS,
};

if (typeof window !== 'undefined') window.KVM = KVM;

export default KVM;

