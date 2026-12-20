/* ===================================================================== *
 * KVM_LC · 能力层（caps）—— 页面调用浏览器功能的唯一通道
 * ---------------------------------------------------------------------
 * 政策：
 *   1. 页面源码永远拼不出原生 API（无成员访问、无 eval、无全局对象）；
 *   2. 想用浏览器功能必须在文件头 `@need 能力名` 声明，编译期静态卡；
 *   3. 未声明 → 运行期也没有这个函数（默认拒绝，双保险）；
 *   4. 所有原生交互集中在本文件 —— 审计、修漏洞、AI 改动只看这一层；
 *   5. 每个调用都做特性检测（浏览器没有就受控报错，绝不裸崩）；
 *   6. 能力表 CAPS 是唯一事实源：加能力 = 表里加一行 + 运行时/导出各一份
 *      实现，parity 测试会卡住任何遗漏。
 *
 * 依赖方向：caps → core（仅错误与字符串工具），不依赖其他内核层。
 * ================================================================== */
import { KvmError, strOf } from './core.js';

/* ---------------------------------------------------------- 能力总表 */
export const CAPS = [
  { need: 'store', label: '本地存储', fns: ['save', 'load', 'drop', 'storeKeys'] },
  { need: 'net', label: '网络请求', fns: ['httpGet', 'httpPost'] },
  { need: 'clip', label: '剪贴板', fns: ['clipWrite', 'clipRead'] },
  { need: 'notice', label: '系统通知', fns: ['notify'] },
  { need: 'shake', label: '振动', fns: ['shake'] },
  { need: 'where', label: '定位', fns: ['geo'] },
  { need: 'full', label: '全屏', fns: ['fullOn', 'fullOff'] },
  { need: 'share', label: '系统分享', fns: ['share'] },
  { need: 'file', label: '文件下载', fns: ['saveFile'] },
  { need: 'print', label: '打印', fns: ['printPage'] },
  { need: 'view', label: '视口', fns: ['vw', 'vh', 'toTop'] },
  { need: 'device', label: '设备信息', fns: ['lang', 'online', 'platform'] },
  { need: 'sound', label: '声音', fns: ['beep'] },
  { need: 'socket', label: '长连接', fns: ['sockOpen', 'sockSend', 'sockClose'] },
];

/* 函数名 → 所需能力（编译期静态门） */
export const CAP_GATE = {};
for (const c of CAPS) for (const f of c.fns) CAP_GATE[f] = c.need;

export const NEED_NAMES = CAPS.map((c) => c.need);

/* ------------------------------------------------------- 运行时侧实现 */
const noWindow = (cap) => new KvmError(`浏览器不提供窗口环境（${cap} 能力不可用）`);
const noNative = (cap, what) => new KvmError(`浏览器不提供 ${what}（${cap} 能力不可用）`);

/** http(s) 白名单：其余协议一律拒绝（javascript:/data:/file: 等）。 */
function checkHttpUrl(u) {
  const s = String(u).trim();
  const m = s.match(/^([A-Za-z][A-Za-z0-9+.-]*):/);
  if (m) {
    const scheme = m[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') {
      throw new KvmError(`网络请求只允许 http/https 地址（收到 ${scheme}:）`);
    }
  }
  return s; // 相对地址交给 fetch
}

function fnName(x) {
  if (typeof x === 'string') return x;
  if (x && typeof x === 'object' && typeof x.__fn === 'string') return x.__fn;
  return null;
}

/**
 * 按声明的能力创建能力环境。
 * ctx: { pageName, faults, callFn(name, values), defer(fn), warn(msg) }
 * 返回 { fns, dispose } —— dispose 在页面离场时调用（关闭连接等）。
 */
export function createCapEnv(needs, ctx) {
  const fns = {};
  const disposers = [];
  const page = strOf(ctx.pageName || 'page');
  const pfx = `kvm:${page}:`;

  /* ---- store：命名空间隔离的本地存储 ---- */
  if (needs.has('store')) {
    const ls = () => {
      if (typeof localStorage === 'undefined') throw noNative('store', '本地存储 localStorage');
      return localStorage;
    };
    const ser = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
    const de = (s) => {
      if (s === null || s === undefined) return null;
      try { return JSON.parse(s); } catch { return s; }
    };
    fns.save = (k, v) => { ls().setItem(pfx + strOf(k), ser(v)); return true; };
    fns.load = (k) => { const raw = ls().getItem(pfx + strOf(k)); return raw === null ? null : de(raw); };
    fns.drop = (k) => { ls().removeItem(pfx + strOf(k)); return true; };
    fns.storeKeys = () => {
      const out = [];
      const l = ls();
      for (let i = 0; i < l.length; i++) {
        const k = l.key(i);
        if (k && k.startsWith(pfx)) out.push(k.slice(pfx.length));
      }
      return out;
    };
  }

  /* ---- net：受白名单约束的 HTTP ---- */
  if (needs.has('net')) {
    const fetchOrThrow = () => {
      if (typeof fetch !== 'function') throw noNative('net', '网络 fetch');
      return fetch;
    };
    const done = (cb, args) => { if (fnName(cb)) ctx.defer(() => ctx.callFn(fnName(cb), args)); };
    const failCb = (cb, msg) => {
      const name = fnName(cb);
      if (name) ctx.defer(() => ctx.callFn(name, [strOf(msg)]));
      else ctx.warn(`网络请求失败：${msg}`);
    };
    /* 网络护栏：15 秒超时（悬挂请求不再吃内存）+ 32 路并发上限 */
    let pending = 0;
    const doHttp = (u, init, ok, bad) => {
      if (pending >= 32) {
        failCb(bad, '并发网络请求超过 32 个上限');
        return true;
      }
      pending++;
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      let timedOut = false;
      const timer = ctrl ? setTimeout(() => { timedOut = true; ctrl.abort(); }, 15000) : null;
      fetchOrThrow()(u, ctrl ? Object.assign({}, init, { signal: ctrl.signal }) : init)
        .then((r) => r.text().then((t) => {
          if (timer) clearTimeout(timer);
          pending--;
          if (t.length > 2 * 1024 * 1024) {
            failCb(bad, '响应超过 2MB 上限');
            return;
          }
          done(ok, [t, r.status]);
        }))
        .catch((e) => {
          if (timer) clearTimeout(timer);
          pending--;
          failCb(bad, timedOut ? '网络请求超时（15 秒已中止）' : (e && e.message || e));
        });
      return true;
    };
    fns.httpGet = (url, ok, bad) => doHttp(checkHttpUrl(url), { method: 'GET' }, ok, bad);
    fns.httpPost = (url, body, ok, bad) => doHttp(checkHttpUrl(url), {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=utf-8' },
      body: strOf(body),
    }, ok, bad);
  }

  /* ---- clip：剪贴板 ---- */
  if (needs.has('clip')) {
    fns.clipWrite = (s) => {
      const c = typeof navigator !== 'undefined' && navigator.clipboard;
      if (!c || !c.writeText) throw noNative('clip', '剪贴板 clipboard');
      c.writeText(strOf(s)).catch((e) => ctx.warn(`写入剪贴板失败：${e && e.message || e}`));
      return true;
    };
    fns.clipRead = (ok, bad) => {
      const c = typeof navigator !== 'undefined' && navigator.clipboard;
      if (!c || !c.readText) throw noNative('clip', '剪贴板 clipboard');
      c.readText()
        .then((t) => { const n = fnName(ok); if (n) ctx.defer(() => ctx.callFn(n, [t])); })
        .catch((e) => {
          const n = fnName(bad);
          const msg = strOf(e && e.message || e);
          if (n) ctx.defer(() => ctx.callFn(n, [msg])); else ctx.warn(`读取剪贴板失败：${msg}`);
        });
      return true;
    };
  }

  /* ---- notice：系统通知 ---- */
  if (needs.has('notice')) {
    fns.notify = (title, body) => {
      if (typeof Notification === 'undefined') throw noNative('notice', '系统通知 Notification');
      const fire = () => { try { new Notification(strOf(title), { body: strOf(body || '') }); } catch (e) { ctx.warn(`通知失败：${e && e.message || e}`); } };
      if (Notification.permission === 'granted') fire();
      else if (Notification.permission === 'default' && Notification.requestPermission) {
        Notification.requestPermission().then((p) => { if (p === 'granted') ctx.defer(fire); }).catch(() => {});
      } else throw new KvmError('系统通知权限被拒绝（notice 能力不可用）');
      return true;
    };
  }

  /* ---- shake：振动 ---- */
  if (needs.has('shake')) {
    fns.shake = (ms) => {
      const nav = typeof navigator !== 'undefined' ? navigator : null;
      if (!nav || typeof nav.vibrate !== 'function') throw noNative('shake', '振动 vibrate');
      nav.vibrate(Math.max(0, Math.floor(Number(ms) || 0)));
      return true;
    };
  }

  /* ---- where：定位 ---- */
  if (needs.has('where')) {
    fns.geo = (ok, bad) => {
      const g = typeof navigator !== 'undefined' && navigator.geolocation;
      if (!g) throw noNative('where', '定位 geolocation');
      g.getCurrentPosition(
        (pos) => {
          const n = fnName(ok);
          const v = { lat: pos.coords.latitude, lon: pos.coords.longitude, acc: pos.coords.accuracy };
          if (n) ctx.defer(() => ctx.callFn(n, [v]));
        },
        (err) => {
          const n = fnName(bad);
          const msg = `定位失败（${err && err.code || '?'}）`;
          if (n) ctx.defer(() => ctx.callFn(n, [msg])); else ctx.warn(msg);
        },
        { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
      );
      return true;
    };
  }

  /* ---- full：全屏 ---- */
  if (needs.has('full')) {
    fns.fullOn = () => {
      if (typeof document === 'undefined' || !document.documentElement) throw noFull();
      const el = document.documentElement;
      const p = el.requestFullscreen || el.webkitRequestFullscreen;
      if (!p) throw noNative('full', '全屏 fullscreen');
      const r = p.call(el);
      if (r && r.catch) r.catch((e) => ctx.warn(`进入全屏失败：${e && e.message || e}`));
      return true;
    };
    fns.fullOff = () => {
      if (typeof document === 'undefined') throw noFull();
      const p = document.exitFullscreen || document.webkitExitFullscreen;
      if (!p) throw noNative('full', '全屏 fullscreen');
      const r = p.call(document);
      if (r && r.catch) r.catch(() => {});
      return true;
    };
    function noFull() { return noNative('full', '全屏 fullscreen'); }
  }

  /* ---- share：系统分享 ---- */
  if (needs.has('share')) {
    fns.share = (title, text, ok, bad) => {
      const nav = typeof navigator !== 'undefined' ? navigator : null;
      if (!nav || typeof nav.share !== 'function') throw noNative('share', '系统分享 share');
      nav.share({ title: strOf(title), text: strOf(text || '') })
        .then(() => { const n = fnName(ok); if (n) ctx.defer(() => ctx.callFn(n, ['ok'])); })
        .catch((e) => {
          if (e && e.name === 'AbortError') return; // 用户取消不算故障
          const n = fnName(bad);
          const msg = strOf(e && e.message || e);
          if (n) ctx.defer(() => ctx.callFn(n, [msg])); else ctx.warn(`分享失败：${msg}`);
        });
      return true;
    };
  }

  /* ---- file：下载文件 ---- */
  if (needs.has('file')) {
    fns.saveFile = (name, content) => {
      if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
        throw noNative('file', '文件下载 Blob');
      }
      const blob = new Blob([strOf(content)], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = strOf(name) || 'download';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    };
  }

  /* ---- print：打印 ---- */
  if (needs.has('print')) {
    fns.printPage = () => {
      if (typeof window === 'undefined' || typeof window.print !== 'function') throw noNative('print', '打印 print');
      window.print();
      return true;
    };
  }

  /* ---- view：视口 ---- */
  if (needs.has('view')) {
    const win = () => { if (typeof window === 'undefined') throw noWindow('view'); return window; };
    fns.vw = () => win().innerWidth;
    fns.vh = () => win().innerHeight;
    fns.toTop = () => { win().scrollTo(0, 0); return true; };
  }

  /* ---- device：设备信息 ---- */
  if (needs.has('device')) {
    fns.lang = () => {
      const nav = typeof navigator !== 'undefined' ? navigator : null;
      return (nav && (nav.language || nav.userLanguage)) || 'und';
    };
    fns.online = () => {
      const nav = typeof navigator !== 'undefined' ? navigator : null;
      return !nav || nav.onLine !== false;
    };
    fns.platform = () => {
      const nav = typeof navigator !== 'undefined' ? navigator : null;
      if (!nav) return 'unknown';
      if (nav.userAgentData && nav.userAgentData.platform) return nav.userAgentData.platform;
      return nav.platform || 'unknown';
    };
  }

  /* ---- sound：蜂鸣（WebAudio，带前缀兼容） ---- */
  if (needs.has('sound')) {
    fns.beep = (freq, ms) => {
      const W = typeof window !== 'undefined' ? window : null;
      const AC = W && (W.AudioContext || W.webkitAudioContext);
      if (!AC) throw noNative('sound', '声音 AudioContext');
      const ctxA = new AC();
      const osc = ctxA.createOscillator();
      const gain = ctxA.createGain();
      osc.type = 'square';
      osc.frequency.value = Math.max(20, Math.min(8000, Number(freq) || 440));
      gain.gain.value = 0.05;
      osc.connect(gain);
      gain.connect(ctxA.destination);
      const dur = Math.max(20, Math.min(5000, Number(ms) || 120));
      osc.start();
      osc.stop(ctxA.currentTime + dur / 1000);
      osc.onended = () => { try { ctxA.close(); } catch { /* 已关闭 */ } };
      return true;
    };
  }

  /* ---- socket：每页一条长连接 ---- */
  if (needs.has('socket')) {
    let sock = null;
    fns.sockOpen = (url, onMsg, onOpen) => {
      if (typeof WebSocket === 'undefined') throw noNative('socket', '长连接 WebSocket');
      const s = String(url).trim();
      const m = s.match(/^([A-Za-z][A-Za-z0-9+.-]*):/);
      if (m && !['ws', 'wss'].includes(m[1].toLowerCase())) {
        throw new KvmError(`长连接只允许 ws/wss 地址（收到 ${m[1]}:）`);
      }
      if (sock) { try { sock.close(); } catch { /* 旧连接 */ } sock = null; }
      sock = new WebSocket(s);
      const msgName = fnName(onMsg);
      const openName = fnName(onOpen);
      sock.onmessage = (ev) => { if (msgName) ctx.defer(() => ctx.callFn(msgName, [String(ev.data)])); };
      sock.onopen = () => { if (openName) ctx.defer(() => ctx.callFn(openName, [])); };
      sock.onerror = () => ctx.warn('长连接出错（页面继续运行）');
      sock.onclose = () => { sock = null; };
      return true;
    };
    fns.sockSend = (data) => {
      if (!sock || sock.readyState !== 1) throw new KvmError('长连接未就绪（先 sockOpen）');
      sock.send(strOf(data));
      return true;
    };
    fns.sockClose = () => { if (sock) { try { sock.close(); } catch { /* 忽略 */ } sock = null; } return true; };
    disposers.push(() => { if (sock) { try { sock.close(); } catch { /* 忽略 */ } sock = null; } });
  }

  return {
    fns,
    dispose() { for (const d of disposers) { try { d(); } catch { /* 清理绝不影响页面 */ } } },
  };
}

/* ------------------------------------------------ 导出通道（离线产物）
 * 与 createCapEnv 同语义的独立实现：拼进 translate() 的 PRELUDE，
 * 让 dist 单文件产物拥有同样的能力面。parity 测试卡住两边一致。
 * 依赖的 __capctx 由生成代码提供：
 *   { page, call(name, args), defer(fn), warn(msg) }
 * ================================================================== */
export const CAPS_PRELUDE_SRC = `
function __fnname(x) { return typeof x === 'string' ? x : (x && x.__fn) || null; }
function __httpurl(u) {
  u = String(u).trim();
  var m = u.match(/^([A-Za-z][A-Za-z0-9+.-]*):/);
  if (m && m[1].toLowerCase() !== 'http' && m[1].toLowerCase() !== 'https') throw new Error('网络请求只允许 http/https 地址');
  return u;
}
function save(k, v) {
  if (typeof localStorage === 'undefined') throw new Error('浏览器不提供本地存储（store 能力不可用）');
  localStorage.setItem('kvm:' + __capctx.page + ':' + k, typeof v === 'string' ? v : JSON.stringify(v));
  return true;
}
function load(k) {
  if (typeof localStorage === 'undefined') throw new Error('浏览器不提供本地存储（store 能力不可用）');
  var raw = localStorage.getItem('kvm:' + __capctx.page + ':' + k);
  if (raw === null) return null;
  try { return JSON.parse(raw); } catch (e) { return raw; }
}
function drop(k) {
  if (typeof localStorage === 'undefined') throw new Error('浏览器不提供本地存储（store 能力不可用）');
  localStorage.removeItem('kvm:' + __capctx.page + ':' + k);
  return true;
}
function storeKeys() {
  if (typeof localStorage === 'undefined') throw new Error('浏览器不提供本地存储（store 能力不可用）');
  var pfx = 'kvm:' + __capctx.page + ':', out = [];
  for (var i = 0; i < localStorage.length; i++) {
    var k = localStorage.key(i);
    if (k && k.indexOf(pfx) === 0) out.push(k.slice(pfx.length));
  }
  return out;
}
var __httppending = 0;
function __httpdo(u, init, ok, bad) {
  if (__httppending >= 32) { var nb = __fnname(bad); if (nb) __capctx.defer(function () { __capctx.call(nb, ['并发网络请求超过 32 个上限']); }); else __capctx.warn('并发网络请求超过 32 个上限'); return true; }
  __httppending++;
  var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  var timedOut = false;
  var timer = ctrl ? setTimeout(function () { timedOut = true; ctrl.abort(); }, 15000) : null;
  var fin = function (fn) { if (timer) clearTimeout(timer); __httppending--; fn(); };
  fetch(u, ctrl ? Object.assign({}, init, { signal: ctrl.signal }) : init)
    .then(function (r) { return r.text().then(function (t) {
      if (t.length > 2097152) {
        fin(function () { __capctx.defer(function () { var n = __fnname(bad); if (n) __capctx.call(n, ['响应超过 2MB 上限']); else __capctx.warn('响应超过 2MB 上限'); }); });
        return;
      }
      fin(function () { __capctx.defer(function () { __capctx.call(__fnname(ok), [t, r.status]); }); });
    }); })
    .catch(function (e) { fin(function () { var n = __fnname(bad); var msg = timedOut ? '网络请求超时（15 秒已中止）' : String(e && e.message || e); if (n) __capctx.defer(function () { __capctx.call(n, [msg]); }); else __capctx.warn('网络请求失败：' + msg); }); });
  return true;
}
function httpGet(url, ok, bad) {
  if (typeof fetch !== 'function') throw new Error('浏览器不提供网络能力（net 能力不可用）');
  return __httpdo(__httpurl(url), { method: 'GET' }, ok, bad);
}
function httpPost(url, body, ok, bad) {
  if (typeof fetch !== 'function') throw new Error('浏览器不提供网络能力（net 能力不可用）');
  return __httpdo(__httpurl(url), { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' }, body: String(body == null ? '' : body) }, ok, bad);
}
function clipWrite(s) {
  var c = typeof navigator !== 'undefined' && navigator.clipboard;
  if (!c || !c.writeText) throw new Error('浏览器不提供剪贴板（clip 能力不可用）');
  c.writeText(String(s)).catch(function (e) { __capctx.warn('写入剪贴板失败：' + e); });
  return true;
}
function clipRead(ok, bad) {
  var c = typeof navigator !== 'undefined' && navigator.clipboard;
  if (!c || !c.readText) throw new Error('浏览器不提供剪贴板（clip 能力不可用）');
  c.readText().then(function (t) { var n = __fnname(ok); if (n) __capctx.defer(function () { __capctx.call(n, [t]); }); })
    .catch(function (e) { var n = __fnname(bad); var m = String(e && e.message || e); if (n) __capctx.defer(function () { __capctx.call(n, [m]); }); else __capctx.warn('读取剪贴板失败：' + m); });
  return true;
}
function notify(title, body) {
  if (typeof Notification === 'undefined') throw new Error('浏览器不提供系统通知（notice 能力不可用）');
  function fire() { try { new Notification(String(title), { body: String(body || '') }); } catch (e) { __capctx.warn('通知失败：' + e); } }
  if (Notification.permission === 'granted') fire();
  else if (Notification.permission === 'default' && Notification.requestPermission) Notification.requestPermission().then(function (p) { if (p === 'granted') __capctx.defer(fire); }).catch(function () {});
  else throw new Error('系统通知权限被拒绝（notice 能力不可用）');
  return true;
}
function shake(ms) {
  var nav = typeof navigator !== 'undefined' ? navigator : null;
  if (!nav || typeof nav.vibrate !== 'function') throw new Error('浏览器不提供振动（shake 能力不可用）');
  nav.vibrate(Math.max(0, Math.floor(Number(ms) || 0)));
  return true;
}
function geo(ok, bad) {
  var g = typeof navigator !== 'undefined' && navigator.geolocation;
  if (!g) throw new Error('浏览器不提供定位（where 能力不可用）');
  g.getCurrentPosition(function (pos) {
    var n = __fnname(ok);
    if (n) __capctx.defer(function () { __capctx.call(n, [{ lat: pos.coords.latitude, lon: pos.coords.longitude, acc: pos.coords.accuracy }]); });
  }, function (err) {
    var n = __fnname(bad); var m = '定位失败（' + (err && err.code || '?') + '）';
    if (n) __capctx.defer(function () { __capctx.call(n, [m]); }); else __capctx.warn(m);
  }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 });
  return true;
}
function fullOn() {
  if (typeof document === 'undefined' || !document.documentElement) throw new Error('浏览器不提供全屏（full 能力不可用）');
  var el = document.documentElement;
  var p = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!p) throw new Error('浏览器不提供全屏（full 能力不可用）');
  var r = p.call(el); if (r && r.catch) r.catch(function (e) { __capctx.warn('进入全屏失败：' + e); });
  return true;
}
function fullOff() {
  if (typeof document === 'undefined') throw new Error('浏览器不提供全屏（full 能力不可用）');
  var p = document.exitFullscreen || document.webkitExitFullscreen;
  if (!p) throw new Error('浏览器不提供全屏（full 能力不可用）');
  var r = p.call(document); if (r && r.catch) r.catch(function () {});
  return true;
}
function share(title, text, ok, bad) {
  var nav = typeof navigator !== 'undefined' ? navigator : null;
  if (!nav || typeof nav.share !== 'function') throw new Error('浏览器不提供系统分享（share 能力不可用）');
  nav.share({ title: String(title), text: String(text || '') }).then(function () {
    var n = __fnname(ok); if (n) __capctx.defer(function () { __capctx.call(n, ['ok']); });
  }).catch(function (e) {
    if (e && e.name === 'AbortError') return;
    var n = __fnname(bad); var m = String(e && e.message || e);
    if (n) __capctx.defer(function () { __capctx.call(n, [m]); }); else __capctx.warn('分享失败：' + m);
  });
  return true;
}
function saveFile(name, content) {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) throw new Error('浏览器不提供文件下载（file 能力不可用）');
  var blob = new Blob([String(content == null ? '' : content)], { type: 'application/octet-stream' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url; a.download = String(name) || 'download';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  return true;
}
function printPage() {
  if (typeof window === 'undefined' || typeof window.print !== 'function') throw new Error('浏览器不提供打印（print 能力不可用）');
  window.print(); return true;
}
function vw() { if (typeof window === 'undefined') throw new Error('浏览器不提供窗口（view 能力不可用）'); return window.innerWidth; }
function vh() { if (typeof window === 'undefined') throw new Error('浏览器不提供窗口（view 能力不可用）'); return window.innerHeight; }
function toTop() { if (typeof window === 'undefined') throw new Error('浏览器不提供窗口（view 能力不可用）'); window.scrollTo(0, 0); return true; }
function lang() { var n = typeof navigator !== 'undefined' ? navigator : null; return (n && (n.language || n.userLanguage)) || 'und'; }
function online() { var n = typeof navigator !== 'undefined' ? navigator : null; return !n || n.onLine !== false; }
function platform() {
  var n = typeof navigator !== 'undefined' ? navigator : null;
  if (!n) return 'unknown';
  if (n.userAgentData && n.userAgentData.platform) return n.userAgentData.platform;
  return n.platform || 'unknown';
}
function beep(freq, ms) {
  var W = typeof window !== 'undefined' ? window : null;
  var AC = W && (W.AudioContext || W.webkitAudioContext);
  if (!AC) throw new Error('浏览器不提供声音（sound 能力不可用）');
  var a = new AC(), osc = a.createOscillator(), gain = a.createGain();
  osc.type = 'square';
  osc.frequency.value = Math.max(20, Math.min(8000, Number(freq) || 440));
  gain.gain.value = 0.05;
  osc.connect(gain); gain.connect(a.destination);
  var dur = Math.max(20, Math.min(5000, Number(ms) || 120));
  osc.start(); osc.stop(a.currentTime + dur / 1000);
  osc.onended = function () { try { a.close(); } catch (e) {} };
  return true;
}
var __sock = null;
function sockOpen(url, onMsg, onOpen) {
  if (typeof WebSocket === 'undefined') throw new Error('浏览器不提供长连接（socket 能力不可用）');
  var s = String(url).trim();
  var m = s.match(/^([A-Za-z][A-Za-z0-9+.-]*):/);
  if (m && m[1].toLowerCase() !== 'ws' && m[1].toLowerCase() !== 'wss') throw new Error('长连接只允许 ws/wss 地址');
  if (__sock) { try { __sock.close(); } catch (e) {} __sock = null; }
  __sock = new WebSocket(s);
  var msgName = __fnname(onMsg), openName = __fnname(onOpen);
  __sock.onmessage = function (ev) { if (msgName) __capctx.defer(function () { __capctx.call(msgName, [String(ev.data)]); }); };
  __sock.onopen = function () { if (openName) __capctx.defer(function () { __capctx.call(openName, []); }); };
  __sock.onerror = function () { __capctx.warn('长连接出错（页面继续运行）'); };
  __sock.onclose = function () { __sock = null; };
  return true;
}
function sockSend(data) {
  if (!__sock || __sock.readyState !== 1) throw new Error('长连接未就绪（先 sockOpen）');
  __sock.send(String(data)); return true;
}
function sockClose() { if (__sock) { try { __sock.close(); } catch (e) {} __sock = null; } return true; }
`;
