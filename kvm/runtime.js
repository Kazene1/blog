/* =====================================================================
 * KVM_LC · 运行时解释器：状态信号 + 依赖收集 + flush + 语句执行（DOM 无关）
 * 从内核单文件按层拆出；公共 API 统一经 kvm.js 门面导出。
 * ================================================================== */
import {
  fail, KvmError, strOf, faults,
  EFFECT_FAULT_LIMIT, HANDLER_FAULT_LIMIT, STORM_ROUNDS,
  MAX_STR, MAX_ARR, MAX_TIMERS, BLOCKED_KEYS,
} from './core.js';
import { lvalueRoot, lvaluePath } from './mind.js';
import { createCapEnv } from './caps.js';
/* ==================================================================
 * 运行时解释器：状态信号 + 依赖收集 + 脏队列 flush + 语句执行
 * 完全 DOM 无关，可在 Node 里直接测试。
 * ================================================================== */
export function createRuntime(prog, hooks = {}, limits = {}) {
  const cells = new Map();      // name -> cell
  const fnTable = new Map();    // name -> {params, body}
  let collector = null;         // 正在收集依赖的 effect
  const dirty = new Set();
  let flushScheduled = false;
  let alive = true;
  const MAX_STEPS = 200000;
  let budget = MAX_STEPS;
  const MAX_CALL_DEPTH = 100;
  const MAX_LOOP = limits.maxLoop || 10000;
  const MAX_EFFECTS = limits.maxEffects || 100000;
  let callDepth = 0;

  /* 故障内核账本 */
  const counters = { flushes: 0, elements: 0, scopes: 0, timers: 0, caps: 0 };
  const capAudit = {}; // 按能力函数逐项记账：stats().caps.save 等
  const disposers = new Set();   // 页面级清理（window 监听、hotkey 等）
  const pointer = { x: 0, y: 0 }; // 最近一次指针坐标（mouseX/mouseY 数据源）
  const dragState = { payload: '' }; // 最近一次拖放载荷（dropped() 数据源）
  const allEffects = new Set();
  let aliveEffects = 0;
  let warned80 = false;
  const handlerFaults = new Map(); // 事件 AST / 回调名 → 连续出错次数
  const timerFaults = new Map();       // 定时器 AST → 连续出错次数
  const timerStops = new Set();        // 所有在跑的定时器的停止句柄

  const log = hooks.log || ((...a) => { if (typeof console !== 'undefined') console.log(...a); });
  const toast = hooks.toast || ((m) => { if (typeof console !== 'undefined') console.log('[toast]', strOf(m)); });
  const setTitle = hooks.title || ((s) => { if (typeof document !== 'undefined') document.title = strOf(s); });
  const gotoPage = hooks.goto || ((p) => { if (typeof location !== 'undefined') location.hash = '#/' + p; });

  function step() {
    if (--budget < 0) fail('执行超出步数上限（防止死循环）', 0, 0, prog.sourceName);
  }

  /* ---- 信号 ----
   * track=false 的单元是「局部变量」（参数 / let / 循环变量）：
   * 它们的读写绝不进入依赖收集 —— 否则渲染效果会订阅临时局部单元，
   * 在函数执行中被写一次就自我脏化，造成无限重算。 */
  function makeCell(name, value, track = true) {
    const cell = { name, value, subs: new Set(), track };
    cell.get = () => {
      if (collector && cell.track) { collector.deps.add(cell); cell.subs.add(collector); }
      return cell.value;
    };
    cell.set = (v) => {
      if (Object.is(cell.value, v)) return;
      cell.value = v;
      for (const e of cell.subs) dirty.add(e);
      schedule();
    };
    return cell;
  }

  function schedule() {
    if (flushScheduled || !alive) return;
    flushScheduled = true;
    queueMicrotask(() => { flushScheduled = false; flush(); });
  }

  let flushing = false;
  function flush() {
    if (flushing) return; // 重入保护：内层（如 map 回调）交由外层循环处理脏队列
    flushing = true;
    try {
    budget = MAX_STEPS;
    counters.flushes++;
    let guard = 0;
    while (dirty.size) {
      if (++guard > STORM_ROUNDS) {
        /* 熔断兜底：回收自我触发的源头效果、清空队列，页面继续活着 */
        const culprits = [...dirty];
        dirty.clear();
        for (const e of culprits) if (e.alive) e.kill();
        faults.report(`更新风暴已熔断：依赖自我触发超过 ${STORM_ROUNDS} 轮，${culprits.length} 个源头效果已回收，页面继续运行`);
        return;
      }
      const batch = [...dirty];
      dirty.clear();
      for (const e of batch) {
        if (!e.alive) continue;
        try {
          runEffect(e);
          e.faults = 0;
        } catch (err) {
          /* 单个效果出错：隔离它，绝不让页面陪葬 */
          budget = MAX_STEPS;
          e.faults = (e.faults || 0) + 1;
          const detail = err && (err.msg || err.message) || String(err);
          if (e.faults >= EFFECT_FAULT_LIMIT) {
            e.kill();
            faults.report(`渲染效果连续出错 ${EFFECT_FAULT_LIMIT} 次，已熔断回收：${detail}`);
          } else {
            faults.report(`渲染效果出错（已隔离，页面继续运行）：${detail}`);
          }
        }
      }
    }
    } finally {
      flushing = false;
    }
  }

  function runEffect(e) {
    for (const d of e.deps) d.subs.delete(e);
    e.deps.clear();
    const prev = collector;
    collector = e;
    try {
      e.apply(e.read());
    } finally {
      collector = prev;
    }
  }

  /** 注册一个“读取依赖 → 写出结果”的渲染效果。scope 为 null 表示页面级。 */
  function effect(read, apply, scope) {
    if (aliveEffects >= MAX_EFFECTS) {
      throw new KvmError(`效果配额用尽（maxEffects=${MAX_EFFECTS}），拒绝创建新渲染效果`, 0, 0, prog.sourceName);
    }
    if (!warned80 && aliveEffects >= Math.floor(MAX_EFFECTS * 0.8)) {
      warned80 = true;
      faults.report(`渲染效果已达配额 80%（${aliveEffects}/${MAX_EFFECTS}）—— 页面可能过于臃肿`);
    }
    const e = { deps: new Set(), alive: true, read, apply, faults: 0, scope: scope || null };
    e.kill = () => {
      if (!e.alive) return;
      e.alive = false;
      aliveEffects--;
      for (const d of e.deps) d.subs.delete(e);
      e.deps.clear();
      dirty.delete(e);
    };
    allEffects.add(e);
    aliveEffects++;
    if (scope) scope.effects.push(e);
    budget = MAX_STEPS;
    runEffect(e); // 首次渲染保持严格：mount 边界把错误变成错误页
    return e;
  }

  function newScope(parent) {
    const sc = { effects: [], cleanups: [], parent: parent || null, alive: true };
    counters.scopes++;
    sc.kill = () => {
      if (!sc.alive) return;
      sc.alive = false;
      counters.scopes--;
      for (const e of sc.effects) e.kill();
      sc.effects.length = 0;
      for (const fn of sc.cleanups) { try { fn(); } catch { /* 单个清理失败不扩散 */ } }
      sc.cleanups.length = 0;
      if (sc.children) for (const c of sc.children) c.kill();
      if (sc.parent && sc.parent.children) {
        const i = sc.parent.children.indexOf(sc);
        if (i >= 0) sc.parent.children.splice(i, 1);
      }
    };
    sc.children = [];
    if (sc.parent) sc.parent.children.push(sc);
    return sc;
  }

  /* ---- 内建函数 ---- */
  const builtins = {
    log: (...a) => { log(...a); return null; },
    len: (x) => (x == null ? 0 : x.length),
    str: (v) => {
      if (Array.isArray(v)) {
        let est = 0;
        for (const x of v) {
          est += (x == null ? 0 : String(x).length) + 1;
          if (est > MAX_STR) fail(`字符串超过 ${MAX_STR} 字符上限`, 0, 0, prog.sourceName);
        }
      }
      const s = strOf(v);
      if (s.length > MAX_STR) fail(`字符串超过 ${MAX_STR} 字符上限`, 0, 0, prog.sourceName);
      return s;
    },
    num: (v) => { const n = Number(v); return Number.isNaN(n) ? 0 : n; },
    upper: (s) => String(s ?? '').toUpperCase(),
    lower: (s) => String(s ?? '').toLowerCase(),
    trim: (s) => String(s ?? '').trim(),
    join: (a, sep) => {
      const xs = Array.isArray(a) ? a : [];
      const s = sep === undefined ? ',' : strOf(sep);
      let out = '';
      for (let i = 0; i < xs.length; i++) {
        const piece = strOf(xs[i]);
        if (out.length + piece.length + s.length > MAX_STR) {
          fail(`字符串超过 ${MAX_STR} 字符上限`, 0, 0, prog.sourceName);
        }
        out += (i ? s : '') + piece;
      }
      return out;
    },
    push: (a, x) => {
      if (Array.isArray(a)) {
        if (a.length >= MAX_ARR) fail(`数组超过 ${MAX_ARR} 项上限`, 0, 0, prog.sourceName);
        return a.concat([x]);
      }
      return [...String(a), x];
    },
    remove: (a, i) => {
      if (Array.isArray(a)) { const n = a.slice(); n.splice(Number(i), 1); return n; }
      fail('remove 需要数组', 0, 0, prog.sourceName);
    },
    has: (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k),
    keys: (o) => (o == null ? [] : Object.keys(o)),
    values: (o) => (o == null ? [] : Object.keys(o).map((k) => o[k])),
    now: () => Date.now(),
    min: (...v) => Math.min(...v),
    max: (...v) => Math.max(...v),
    abs: Math.abs,
    floor: Math.floor,
    ceil: Math.ceil,
    round: Math.round,
    range: (a, b) => {
      if (b - a > MAX_LOOP) fail(`range 超过 ${MAX_LOOP} 项`, 0, 0, prog.sourceName); // 先检查再分配
      const r = [];
      for (let i = a; i < b; i++) r.push(i);
      return r;
    },
    title: (s) => { setTitle(strOf(s)); return null; },
    toast: (s) => { toast(strOf(s)); return null; },
    goto: (p) => { gotoPage(strOf(p)); return null; },

    /* —— v0.4 表达力扩容：字符串 —— */
    split: (s, sep) => {
      const out = String(s ?? '').split(String(sep ?? ''));
      if (out.length > MAX_ARR) fail(`数组超过 ${MAX_ARR} 项上限`, 0, 0, prog.sourceName);
      return out;
    },
    replace: (s, from, to) => {
      const f = String(from ?? '');
      if (f === '') return String(s ?? ''); // 空模式：原样返回
      return String(s ?? '').split(f).join(String(to ?? ''));
    },
    at: (s, i) => {
      const str = String(s ?? '');
      let n = Number(i) || 0;
      if (n < 0) n = str.length + n; // 负数从尾部数
      return str.charAt(n);
    },
    startsWith: (s, p) => String(s ?? '').startsWith(String(p ?? '')),
    endsWith: (s, p) => String(s ?? '').endsWith(String(p ?? '')),
    includes: (x, y) => (Array.isArray(x) ? x.includes(y) : String(x ?? '').includes(String(y ?? ''))),
    repeat: (s, n) => {
      const k = Math.max(0, Math.min(100000, Math.floor(Number(n) || 0)));
      const out = String(s ?? '').repeat(k);
      if (out.length > MAX_STR) fail(`字符串超过 ${MAX_STR} 字符上限`, 0, 0, prog.sourceName);
      return out;
    },
    /* —— 数组与算法 —— */
    slice: (a, from, to) => {
      const to2 = to === undefined ? undefined : Number(to);
      return Array.isArray(a) ? a.slice(Number(from), to2) : String(a ?? '').slice(Number(from), to2);
    },
    concat: (a, b) => {
      if (Array.isArray(a)) {
        const out = a.concat(Array.isArray(b) ? b : [b]);
        if (out.length > MAX_ARR) fail(`数组超过 ${MAX_ARR} 项上限`, 0, 0, prog.sourceName);
        return out;
      }
      const out = String(a ?? '') + String(b ?? '');
      if (out.length > MAX_STR) fail(`字符串超过 ${MAX_STR} 字符上限`, 0, 0, prog.sourceName);
      return out;
    },
    idxOf: (a, x) => (Array.isArray(a) ? a.indexOf(x) : String(a ?? '').indexOf(String(x))),
    first: (a) => (Array.isArray(a) ? (a.length ? a[0] : null) : String(a ?? '').charAt(0)),
    last: (a) => (Array.isArray(a) ? (a.length ? a[a.length - 1] : null) : String(a ?? '').slice(-1)),
    rev: (a) => (Array.isArray(a) ? a.slice().reverse() : String(a ?? '').split('').reverse().join('')),
    sortBy: (a, key) => {
      /* sortBy(列表) 升序；sortBy(列表, "字段") 按字段；"-字段" 降序；sortBy(列表, fn) 按键函数 */
      const out = (Array.isArray(a) ? a : []).slice();
      let dec = false;
      let kf;
      if (key && typeof key === 'object' && typeof key.__fn === 'string') {
        const n = key.__fn;
        kf = (x) => invokeNamed(n, [x], 0);
      } else if (typeof key === 'function') {
        kf = key;
      } else {
        const ks = strOf(key);
        dec = ks.charAt(0) === '-';
        const field = dec ? ks.slice(1) : ks;
        kf = field ? (x) => (x != null ? x[field] : null) : (x) => x;
      }
      out.sort((x, y) => {
        const vx = kf(x);
        const vy = kf(y);
        const cmp = (typeof vx === 'number' && typeof vy === 'number')
          ? vx - vy
          : strOf(vx).localeCompare(strOf(vy));
        return dec ? -cmp : cmp;
      });
      return out;
    },
    sum: (a) => (Array.isArray(a) ? a : []).reduce((s, x) => s + (Number(x) || 0), 0),
    map: (a, f) => {
      const name = fnNameOf(f);
      const src = Array.isArray(a) ? a : String(a ?? '');
      const out = [];
      for (let i = 0; i < src.length; i++) out.push(invokeNamed(name, [src[i], i], 0));
      return out;
    },
    filter: (a, f) => {
      const name = fnNameOf(f);
      const src = Array.isArray(a) ? a : String(a ?? '');
      const out = [];
      for (let i = 0; i < src.length; i++) if (invokeNamed(name, [src[i], i], 0)) out.push(src[i]);
      return out;
    },
    /* —— 数学 / 类型 / 编码 —— */
    clamp: (v, lo, hi) => Math.min(Math.max(Number(v), Number(lo)), Number(hi)),
    type: (v) => {
      if (v === null || v === undefined) return 'null';
      if (Array.isArray(v)) return 'arr';
      if (typeof v === 'number') return 'num';
      if (typeof v === 'string') return 'str';
      if (typeof v === 'boolean') return 'bool';
      return 'obj';
    },
    encode: (v) => {
      const s = JSON.stringify(v);
      if (s && s.length > MAX_STR) fail(`字符串超过 ${MAX_STR} 字符上限`, 0, 0, prog.sourceName);
      return s;
    },
    decode: (s) => {
      const raw = String(s ?? '');
      if (raw.length > MAX_STR) fail(`字符串超过 ${MAX_STR} 字符上限`, 0, 0, prog.sourceName);
      try { return JSON.parse(raw); } catch { fail('decode 不是合法 JSON', 0, 0, prog.sourceName); }
    },
    fixed: (n, d) => (Number(n) || 0).toFixed(Math.max(0, Math.min(20, Math.floor(Number(d) || 0)))),
    sqrt: (x) => Math.sqrt(Number(x) || 0),
    pow: (a, b) => Math.pow(Number(a) || 0, Number(b) || 0),
    rand: () => Math.random(),
    /* —— 时间 —— */
    stats: () => stats(),
    mouseX: () => pointer.x,
    mouseY: () => pointer.y,
    dropped: () => dragState.payload,
    hotkey: (spec, fn) => {
      /* 应用级快捷键：hotkey("ctrl+s", 处理函数) —— 虚拟机登记，dispose 全部回收 */
      const name = fnNameOf(fn);
      const parts = String(spec ?? '').toLowerCase().split('+').map((s) => s.trim()).filter(Boolean);
      const key = parts[parts.length - 1] || '';
      const need = {
        ctrl: parts.includes('ctrl') || parts.includes('control'),
        alt: parts.includes('alt'),
        shift: parts.includes('shift'),
        meta: parts.includes('meta') || parts.includes('cmd') || parts.includes('win'),
      };
      if (!key) fail('hotkey 写法：hotkey("ctrl+s", 处理函数)', 0, 0, prog.sourceName);
      const view = typeof window !== 'undefined' ? window : null;
      if (!view) return false;
      const h = (ev) => {
        if (!alive) { cleanup(); return; }
        if (String(ev.key ?? '').toLowerCase() !== key) return;
        if (!!ev.ctrlKey !== need.ctrl || !!ev.altKey !== need.alt
            || !!ev.shiftKey !== need.shift || !!ev.metaKey !== need.meta) return;
        ev.preventDefault();
        invokeNamed(name, [], 0);
      };
      const cleanup = () => view.removeEventListener('keydown', h);
      view.addEventListener('keydown', h);
      disposers.add(cleanup);
      return true;
    },
    day: () => {
      const d = new Date();
      const p = (x) => String(x).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    },
    clock: () => {
      const d = new Date();
      const p = (x) => String(x).padStart(2, '0');
      return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    },
    weekday: () => new Date().getDay(),
  };

  /* ---- 能力层：按 @need 声明注入浏览器能力（未声明 = 运行期也没有） ---- */
  const capEnv = createCapEnv(prog.needs || new Set(), {
    pageName: prog.sourceName || (prog.page && prog.page.name) || 'page',
    faults,
    callFn: (name, values) => invokeNamed(name, values, 0),
    defer: (fn) => {
      const run = () => {
        if (!alive) return;
        try {
          budget = MAX_STEPS;
          fn();
        } catch (err) {
          budget = MAX_STEPS;
          faults.report(`延迟回调出错（已隔离，页面继续运行）：${err && (err.msg || err.message) || err}`);
        }
      };
      if (typeof queueMicrotask === 'function') queueMicrotask(run);
      else Promise.resolve().then(run);
    },
    warn: (msg) => faults.report(strOf(msg)),
  });
  /* 画板内建占位：runtime 与 DOM 无关；渲染器启动后由 provideBuiltins 覆盖 */
  for (const bn of ['boardClr', 'boardPen', 'boardLine', 'boardBox', 'boardFill', 'boardDot', 'boardTxt', 'boardX', 'boardY']) {
    builtins[bn] = () => fail('画板需要先渲染页面（DOM 环境）', 0, 0, prog.sourceName);
  }
  Object.assign(builtins, capEnv.fns);
  /* 能力调用审计：每次经虚拟机的浏览器功能调用都计数（stats().caps） */
  for (const k of Object.keys(capEnv.fns)) {
    const orig = capEnv.fns[k];
    builtins[k] = (...a) => {
      counters.caps++;
      capAudit[k] = (capAudit[k] || 0) + 1;
      return orig(...a);
    };
  }

  /** 回调引用解析：函数名字符串或 {__fn} 标记 */
  function fnNameOf(x) {
    if (typeof x === 'string') return x;
    if (x && typeof x === 'object' && typeof x.__fn === 'string') return x.__fn;
    fail('这里需要一个函数名（直接写 fn 名）', 0, 0, prog.sourceName);
  }

  /* ---- 名字解析 ---- */
  function lookup(name, env) {
    if (env && env.locals.has(name)) return { kind: 'local', cell: env.locals.get(name) };
    if (fnTable.has(name)) return { kind: 'fn' };
    if (cells.has(name)) return { kind: 'state', cell: cells.get(name) };
    if (builtins[name]) return { kind: 'builtin' };
    fail(`未定义的名字 ${name}`, 0, 0, prog.sourceName);
  }

  /* ---- 表达式求值 ---- */
  function evalExpr(e, env) {
    step();
    switch (e.k) {
      case 'num': return e.v;
      case 'str': return e.v;
      case 'bool': return e.v;
      case 'null': return null;
      case 'ident': {
        const r = lookup(e.name, env);
        if (r.kind === 'state' || r.kind === 'local') return r.cell.get();
        if (r.kind === 'fn') return { __fn: e.name }; // 函数名作值 = 能力回调引用
        fail(`${e.name} 是内建函数，不能当值使用`, e.line, 1, prog.sourceName);
      }
      case 'call': return callByName(e.name, e.args.map((a) => evalExpr(a, env)), env, e.line);
      case 'bin': {
        const op = e.op;
        if (op === 'and') { const l = evalExpr(e.l, env); return l ? evalExpr(e.r, env) : l; }
        if (op === 'or') { const l = evalExpr(e.l, env); return l ? l : evalExpr(e.r, env); }
        const l = evalExpr(e.l, env);
        const r = evalExpr(e.r, env);
        switch (op) {
          case '+': {
            const sum = l + r;
            if (typeof sum === 'string' && sum.length > MAX_STR) {
              fail(`字符串超过 ${MAX_STR} 字符上限（防 s=s+s 膨胀）`, e.line, 1, prog.sourceName);
            }
            return sum;
          }
          case '-': return l - r;
          case '*': return l * r;
          case '/': return l / r;
          case '%': return l % r;
          case 'is': return Object.is(l, r);
          case 'isnt': return !Object.is(l, r);
          case '<': return l < r;
          case '<=': return l <= r;
          case '>': return l > r;
          case '>=': return l >= r;
          default: fail(`未知运算符 ${op}`, e.line, 1, prog.sourceName);
        }
        break;
      }
      case 'un': {
        const x = evalExpr(e.x, env);
        if (e.op === 'not') return !x;
        if (e.op === '-') return -x;
        fail(`未知一元运算 ${e.op}`, e.line, 1, prog.sourceName);
      }
      case 'mem': {
        if (BLOCKED_KEYS.has(e.key)) fail(`禁止访问原型链属性 ${e.key}`, e.line, 1, prog.sourceName);
        const obj = evalExpr(e.obj, env);
        if (obj == null) fail(`读取字段 ${e.key} 失败：值是 ${obj === null ? 'null' : 'undefined'}`, e.line, 1, prog.sourceName);
        return obj[e.key];
      }
      case 'idx': {
        const obj = evalExpr(e.obj, env);
        const i = evalExpr(e.idx, env);
        if (typeof i === 'string' && BLOCKED_KEYS.has(i)) fail(`禁止访问原型链属性 ${i}`, e.line, 1, prog.sourceName);
        if (obj == null) fail('下标读取失败：值是 null/undefined', e.line, 1, prog.sourceName);
        return obj[i];
      }
      case 'arr': return e.items.map((x) => evalExpr(x, env));
      case 'obj': {
        const o = {};
        for (const [k, v] of e.pairs) {
          if (BLOCKED_KEYS.has(k)) fail(`对象字面量禁止写 ${k}（原型链保护）`, e.line, 1, prog.sourceName);
          o[k] = evalExpr(v, env);
        }
        return o;
      }
      default:
        fail(`未知表达式节点 ${e.k}`, e.line || 0, 1, prog.sourceName);
    }
    fail('不可达', e.line || 0, 1, prog.sourceName);
  }

  function callByName(name, args, env, line) {
    if (fnTable.has(name)) {
      const fn = fnTable.get(name);
      if (args.length !== fn.params.length) {
        fail(`${name}() 需要 ${fn.params.length} 个参数，收到 ${args.length}`, line || fn.line, 1, prog.sourceName);
      }
      if (callDepth >= MAX_CALL_DEPTH) fail('函数调用层数超过 100（可能无限递归）', line || fn.line, 1, prog.sourceName);
      const locals = new Map();
      fn.params.forEach((p, i) => locals.set(p, makeCell(`$${p}`, args[i], false)));
      callDepth++;
      try {
        return execStmts(fn.body, { locals, ret: { done: false, value: null } }, true);
      } finally {
        callDepth--;
      }
    }
    if (builtins[name]) {
      if (env && env.budgetHook) env.budgetHook();
      return builtins[name](...args);
    }
    fail(`未定义的函数 ${name}()`, line || 0, 1, prog.sourceName);
  }

  /* 按名字调用用户函数（能力回调入口）：带错误边界与按名熔断。 */
  function invokeNamed(name, values, line) {
    const key = 'cb:' + name;
    if ((handlerFaults.get(key) || 0) >= HANDLER_FAULT_LIMIT) return null; // 已熔断
    const prevBudget = budget;
    budget = MAX_STEPS;
    try {
      const fnDef = fnTable.get(name);
      let vals = values;
      if (fnDef) {
        const need = fnDef.params.length;
        vals = values.slice(0, need);
        while (vals.length < need) vals.push(null);
      }
      const res = callByName(name, vals, null, line || 0);
      flush();
      return res;
    } catch (err) {
      budget = MAX_STEPS;
      const n = (handlerFaults.get(key) || 0) + 1;
      handlerFaults.set(key, n);
      const detail = err && (err.msg || err.message) || String(err);
      if (n >= HANDLER_FAULT_LIMIT) faults.report(`回调 ${name}() 连续出错 ${HANDLER_FAULT_LIMIT} 次，已熔断停用：${detail}`);
      else faults.report(`回调 ${name}() 出错（已隔离，页面继续运行）：${detail}`);
      try { flush(); } catch { /* flush 自带熔断 */ }
      return null;
    } finally {
      budget = prevBudget;
    }
  }

  /* 事件入口：执行一个调用表达式并同步 flush。 */
  function runCall(callAst, env) {
    const prevBudget = budget;
    budget = MAX_STEPS;
    try {
      const args = callAst.args.map((a) => evalExpr(a, env));
      const r = callByName(callAst.name, args, env, callAst.line);
      flush();
      return r;
    } catch (err) {
      /* 事件错误边界：坏掉的只是这个处理器，页面继续活着 */
      budget = MAX_STEPS;
      const n = (handlerFaults.get(callAst) || 0) + 1;
      handlerFaults.set(callAst, n);
      const detail = err && (err.msg || err.message) || String(err);
      if (n >= HANDLER_FAULT_LIMIT) {
        faults.report(`事件处理器连续出错 ${HANDLER_FAULT_LIMIT} 次，已熔断停用（该 on: 不再响应）：${detail}`);
      } else {
        faults.report(`事件处理出错（已隔离，页面继续运行）：${detail}`);
      }
      try { flush(); } catch { /* flush 自带熔断，不应再抛 */ }
      return null;
    } finally {
      budget = prevBudget;
    }
  }

  /** 该事件处理器是否已被熔断停用。 */
  function isTripped(callAst) {
    return (handlerFaults.get(callAst) || 0) >= HANDLER_FAULT_LIMIT;
  }

  /* ---- 语句执行 ---- */
  function execStmts(stmts, env, inFn) {
    for (const s of stmts) {
      if (env.ctl) return; // break/continue 已触发：向上传播
      step();
      switch (s.k) {
        case 'state':
        case 'fn':
          fail('函数体里不能声明 state / fn', s.line, 1, prog.sourceName);
          break;
        case 'let': {
          const v = evalExpr(s.init, env);
          if (env.locals.has(s.name)) fail(`变量 ${s.name} 重复声明`, s.line, 1, prog.sourceName);
          env.locals.set(s.name, makeCell(`$${s.name}`, v, false));
          break;
        }
        case 'if': {
          const t = evalExpr(s.test, env);
          if (t) execStmts(s.then, env, inFn);
          else if (s.alt) execStmts(s.alt, env, inFn);
          break;
        }
        case 'for': {
          const it = evalExpr(s.iter, env);
          if (it == null) fail('for 的表达式结果是 null', s.line, 1, prog.sourceName);
          const arr = Array.isArray(it) ? it : (typeof it === 'string' ? it : fail('for 需要数组或字符串', s.line, 1, prog.sourceName));
          if (arr.length > MAX_LOOP) fail(`for 超过 ${MAX_LOOP} 项`, s.line, 1, prog.sourceName);
          for (let i = 0; i < arr.length; i++) {
            step();
            const inner = { locals: new Map(env.locals), ret: env.ret };
            inner.locals.set(s.varName, makeCell(`$${s.varName}`, arr[i], false));
            if (s.idxName) inner.locals.set(s.idxName, makeCell(`$${s.idxName}`, i, false));
            execStmts(s.body, inner, inFn);
            if (env.ret && env.ret.done) return env.ret.value;
            if (inner.ctl === 'break') break;
            if (inner.ctl === 'continue') continue;
          }
          break;
        }
        case 'while': {
          let w = 0;
          for (;;) {
            step();
            if (!evalExpr(s.test, env)) break;
            if (++w > MAX_LOOP) fail(`while 超过 ${MAX_LOOP} 轮`, s.line, 1, prog.sourceName);
            execStmts(s.body, env, inFn);
            if (env.ret && env.ret.done) return env.ret.value;
            if (env.ctl === 'break') { env.ctl = null; break; }
            if (env.ctl === 'continue') { env.ctl = null; }
          }
          break;
        }
        case 'break':
          env.ctl = 'break';
          return;
        case 'continue':
          env.ctl = 'continue';
          return;
        case 'after':
        case 'every': {
          /* 页面级定时器：受虚拟机登记，dispose 全部清理；连错 5 次熔断 */
          const msVal = Number(evalExpr(s.ms, env));
          const ms = Number.isFinite(msVal) ? Math.max(0, Math.floor(msVal)) : 0;
          let stopped = false;
          const stop = () => {
            if (stopped) return;
            stopped = true;
            if (s.k === 'after') clearTimeout(id); else clearInterval(id);
            timerStops.delete(stop);
          };
          const run = () => {
            if (!alive || stopped) return;
            try {
              budget = MAX_STEPS;
              execStmts(s.body, env, false);
              timerFaults.set(s, 0);
              flush();
            } catch (err) {
              budget = MAX_STEPS;
              const n = (timerFaults.get(s) || 0) + 1;
              timerFaults.set(s, n);
              const detail = err && (err.msg || err.message) || String(err);
              if (n >= 5) {
                stop();
                faults.report(`定时器连续出错 5 次，已熔断停止：${detail}`);
              } else {
                faults.report(`定时器出错（已隔离，页面继续运行）：${detail}`);
              }
              try { flush(); } catch { /* flush 自带熔断 */ }
            }
            if (s.k === 'after') stop(); // 一次性定时器触发后销账（释放配额）
          };
          if (timerStops.size >= MAX_TIMERS) {
            fail(`定时器超过 ${MAX_TIMERS} 个上限`, s.line, 1, prog.sourceName);
          }
          const id = s.k === 'after' ? setTimeout(run, ms) : setInterval(run, Math.max(1, ms));
          counters.timers++;
          timerStops.add(stop);
          break;
        }
        case 'return': {
          if (!inFn) fail('return 只能写在 fn 里面', s.line, 1, prog.sourceName);
          env.ret.done = true;
          env.ret.value = s.value ? evalExpr(s.value, env) : null;
          return env.ret.value;
        }
        case 'assign': {
          const v = evalAssignValue(s, env); // 复合赋值在这里算出最终值
          applyAssign(s.target, v, env, s.line);
          break;
        }
        case 'expr':
          evalExpr(s.expr, env);
          break;
        default:
          fail(`未知语句 ${s.k}`, s.line, 1, prog.sourceName);
      }
      if (env.ret && env.ret.done) return env.ret.value;
    }
    return inFn ? null : undefined;
  }

  function evalAssignValue(s, env) {
    if (s.op === '=') return evalExpr(s.value, env);
    const cur = evalLvalue(s.target, env);
    const rhs = evalExpr(s.value, env);
    switch (s.op) {
      case '+=': return cur + rhs;
      case '-=': return cur - rhs;
      case '*=': return cur * rhs;
      case '/=': return cur / rhs;
      case '%=': return cur % rhs;
      default: fail(`未知赋值运算 ${s.op}`, s.line, 1, prog.sourceName);
    }
  }

  function evalLvalue(target, env) {
    const rootName = lvalueRoot(target);
    const path = lvaluePath(target);
    const r = lookup(rootName, env);
    if (r.kind !== 'state' && r.kind !== 'local') {
      fail(`${rootName} 不能被赋值`, 0, 0, prog.sourceName);
    }
    let cur = r.cell.get();
    for (const key of path) {
      const k = typeof key === 'object' ? evalExpr(key, env) : key;
      if (cur == null) fail(`赋值路径经过 null：${rootName}`, 0, 0, prog.sourceName);
      cur = cur[k];
    }
    return cur;
  }

  /** 路径赋值：value 必须是最终值；沿路径结构复制（copy-on-write）后写回根。 */
  function applyAssign(target, value, env, line) {
    const rootName = lvalueRoot(target);
    const path = lvaluePath(target);
    const r = lookup(rootName, env, line);
    if (r.kind !== 'state' && r.kind !== 'local') fail(`${rootName} 不能被赋值`, line, 1, prog.sourceName);
    if (path.length === 0) {
      r.cell.set(value);
      return;
    }
    const keys = path.map((k) => (typeof k === 'object' ? evalExpr(k, env) : k));
    const root = r.cell.get();
    r.cell.set(setPathCopy(root, keys, value, line));
  }

  function setPathCopy(root, keys, val, line) {
    if (!keys.length) return val;
    const k = keys[0];
    if (typeof k === 'string' && BLOCKED_KEYS.has(k)) fail(`禁止写原型链属性 ${k}`, line, 1, prog.sourceName);
    if (root == null || typeof root !== 'object') {
      fail(`赋值路径经过非对象值（${String(root)}）`, line, 1, prog.sourceName);
    }
    const copy = Array.isArray(root) ? root.slice() : Object.assign(Object.create(null), root);
    copy[k] = setPathCopy(root[k], keys.slice(1), val, line);
    return copy;
  }

  /* ---- 装载程序 ---- */
  const rootScope = newScope(null);
  const topEnv = { locals: new Map(), ret: { done: false, value: null } };

  for (const st of prog.states) {
    const v = evalExpr(st.init, topEnv);
    cells.set(st.name, makeCell(st.name, v));
  }
  for (const fn of prog.fns) fnTable.set(fn.name, { params: fn.params, body: fn.body, line: fn.line });
  /* 顶层其余语句执行一次（如 log 调试） */
  const topLevelRest = prog.mind.filter((s) => s.k !== 'state' && s.k !== 'fn');
  if (topLevelRest.length) execStmts(topLevelRest, topEnv, false);

  /* 泄漏清扫：回收已死效果的订阅残余、孤立作用域里的漏网效果 */
  function sweep() {
    let reclaimed = 0;
    for (const e of allEffects) {
      if (!e.alive) {
        if (e.deps.size) {
          for (const d of e.deps) d.subs.delete(e);
          e.deps.clear();
          reclaimed++;
        }
        allEffects.delete(e);
      } else if (e.scope && !e.scope.alive) {
        e.kill();
        reclaimed++;
      }
    }
    if (reclaimed) faults.report(`泄漏清扫：回收了 ${reclaimed} 个孤儿效果`);
    return reclaimed;
  }

  function stats() {
    return {
      states: cells.size,
      effectsAlive: aliveEffects,
      effectsTotal: allEffects.size,
      scopes: counters.scopes,
      timers: counters.timers,
      flushes: counters.flushes,
      elementsCreated: counters.elements,
      faults: faults.count,
      budgetLeft: budget,
      caps: { ...capAudit }, // 能力调用审计（含被拒绝的尝试）
    };
  }

  return {
    prog,
    cells,
    fnTable,
    rootScope,
    counters,
    evalExpr,
    runCall,
    isTripped,
    flush,
    effect,
    newScope,
    sweep,
    stats,
    localCell: (name, value) => makeCell(name, value, false),
    get(name) { const c = cells.get(name); if (!c) fail(`状态 ${name} 不存在`, 0, 0, prog.sourceName); return c.value; },
    set(name, v) { const c = cells.get(name); if (!c) fail(`状态 ${name} 不存在`, 0, 0, prog.sourceName); c.set(v); flush(); },
    call(name, ...args) {
      const prev = budget; budget = MAX_STEPS;
      try {
        const r = callByName(name, args, null, 0);
        flush();
        return r;
      } finally { budget = prev; }
    },
    dispose() {
      alive = false;
      dirty.clear();
      /* 页面级清理：window 监听 / hotkey 等一律随页面离场回收 */
      for (const d of [...disposers]) { try { d(); } catch { /* 单个清理失败不扩散 */ } }
      disposers.clear();
      pointer.x = 0; pointer.y = 0;
      /* 定时器全部停止：页面离场后绝不留下后台回调 */
      for (const stop of [...timerStops]) stop();
      timerStops.clear();
      timerFaults.clear();
      try { capEnv.dispose(); } catch { /* 能力清理绝不影响页面 */ }
      rootScope.kill();
      /* 兜底：任何漏登记的效果在这里强制回收，杜绝离场泄漏 */
      for (const e of allEffects) if (e.alive) e.kill();
      allEffects.clear();
      cells.clear();
      fnTable.clear();
    },
    addDisposer(fn) { if (typeof fn === 'function') disposers.add(fn); },
    pointer,
    drag: dragState,
    provideBuiltins(obj) { Object.assign(builtins, obj); },
    inspect() {
      const out = {};
      for (const [k, c] of cells) out[k] = c.value;
      return out;
    },
  };
}
