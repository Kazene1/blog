/* =====================================================================
 * KVM_LC · 自研渲染器：IR → 原生 DOM（createElement + textContent，不用 innerHTML）
 * 从内核单文件按层拆出；公共 API 统一经 kvm.js 门面导出。
 * ================================================================== */
import { fail, TAGS, EVENTS, strOf, ATTR_ALIAS, BOOL_ATTRS, MAX_NODES, nativeTagOf, safeUrl } from './core.js';

/* ==================================================================
 * 自研渲染器：把 IR 画成原生 DOM（不使用 innerHTML，页面内容一律
 * createElement + textContent —— 浏览器看到的全是原生节点）。
 * ================================================================== */
export function render(prog, rootEl, runtime, doc = globalThis.document) {
  if (!doc) fail('渲染需要 document 环境', 0, 0, prog.sourceName);

  /* ---- 画板：board* 内建（虚拟机提供的 canvas 通道，页面拿不到裸 ctx） ---- */
  const pens = new Map();
  const ctxOf = (id) => {
    const elx = typeof doc.getElementById === 'function' ? doc.getElementById(String(id)) : null;
    if (!elx || typeof elx.getContext !== 'function') {
      fail(`找不到画板（board 要写 id="..."，收到 ${String(id)}）`, 0, 1, prog.sourceName);
    }
    const ctx = elx.getContext('2d');
    if (!ctx) fail(`画板 id=${id} 不支持 2d 绘图`, 0, 1, prog.sourceName);
    return { el: elx, ctx };
  };
  const penOf = (id) => pens.get(String(id)) || { color: '#16213e', width: 2 };
  const num = (v) => Number(v) || 0;
  runtime.provideBuiltins({
    boardClr: (id) => {
      const { el, ctx } = ctxOf(id);
      ctx.clearRect(0, 0, el.width || 300, el.height || 150);
      return true;
    },
    boardPen: (id, color, width) => {
      pens.set(String(id), { color: strOf(color || '#16213e'), width: Math.max(0.1, num(width) || 2) });
      return true;
    },
    boardLine: (id, x1, y1, x2, y2) => {
      const { ctx } = ctxOf(id); const p = penOf(id);
      ctx.strokeStyle = p.color; ctx.lineWidth = p.width;
      ctx.beginPath(); ctx.moveTo(num(x1), num(y1)); ctx.lineTo(num(x2), num(y2)); ctx.stroke();
      return true;
    },
    boardBox: (id, x, y, w, h) => {
      const { ctx } = ctxOf(id); const p = penOf(id);
      ctx.strokeStyle = p.color; ctx.lineWidth = p.width;
      ctx.strokeRect(num(x), num(y), num(w), num(h));
      return true;
    },
    boardFill: (id, x, y, w, h) => {
      const { ctx } = ctxOf(id); const p = penOf(id);
      ctx.fillStyle = p.color;
      ctx.fillRect(num(x), num(y), num(w), num(h));
      return true;
    },
    boardDot: (id, x, y, r) => {
      const { ctx } = ctxOf(id); const p = penOf(id);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(num(x), num(y), Math.abs(num(r)), 0, Math.PI * 2); ctx.fill();
      return true;
    },
    boardTxt: (id, x, y, text) => {
      const { ctx } = ctxOf(id); const p = penOf(id);
      ctx.fillStyle = p.color;
      ctx.font = `${p.width * 6}px sans-serif`;
      ctx.fillText(strOf(text), num(x), num(y));
      return true;
    },
    boardX: (id) => {
      const { el } = ctxOf(id);
      const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 0 };
      return ptr.x - rect.left;
    },
    boardY: (id) => {
      const { el } = ctxOf(id);
      const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { top: 0 };
      return ptr.y - rect.top;
    },
  });
  runtime.addDisposer(() => pens.clear());

  /* 指针坐标跟踪：mouseX()/mouseY() 的数据源（随页面 dispose 回收） */
  const view = doc.defaultView || (typeof window !== 'undefined' ? window : null);
  const ptr = runtime.pointer;
  if (view && ptr) {
    const track = (ev) => {
      if (ev && typeof ev.clientX === 'number') { ptr.x = ev.clientX; ptr.y = ev.clientY; }
    };
    view.addEventListener('pointerdown', track);
    view.addEventListener('pointermove', track);
    view.addEventListener('pointerup', track);
    runtime.addDisposer(() => {
      view.removeEventListener('pointerdown', track);
      view.removeEventListener('pointermove', track);
      view.removeEventListener('pointerup', track);
    });
  }
  const styleEl = doc.createElement('style');
  styleEl.setAttribute('data-kvm-style', prog.page.name);
  styleEl.textContent = prog.css;
  (doc.head || doc.documentElement).appendChild(styleEl);

  const stage = doc.createElement('div');
  stage.className = 'kvm-stage';
  stage.setAttribute('data-kvm-app', prog.page.name);
  rootEl.appendChild(stage);

  const pageScope = runtime.rootScope;
  const ctx = { runtime, doc, pageScope };

  buildChildren(prog.body.children, stage, { locals: new Map() }, pageScope, ctx, null);

  const titleText = prog.page.title || prog.page.name;
  if (titleText) doc.title = titleText;

  return {
    stage,
    styleEl,
    dispose() {
      if (styleEl.parentNode) styleEl.parentNode.removeChild(styleEl);
      if (stage.parentNode) stage.parentNode.removeChild(stage);
      pageScope.kill();
    },
  };
}


function buildChildren(nodes, parent, env, scope, ctx, before) {
  for (const n of nodes) buildNode(n, parent, env, scope, ctx, before);
}

function buildNode(node, parent, env, scope, ctx, before) {
  const { runtime, doc } = ctx;
  if (node.kind === 'when') return buildWhen(node, parent, env, scope, ctx, before);
  if (node.kind === 'for') return buildFor(node, parent, env, scope, ctx, before);
  if (node.kind !== 'el') fail(`未知结构节点 ${node.kind}`, node.line, 1, ctx.runtime.prog.sourceName);

  const meta = TAGS[node.tag];
  const el = doc.createElement(nativeTagOf(node));
  runtime.counters.elements++;
  if (runtime.counters.elements > MAX_NODES) {
    fail(`页面元素超过 ${MAX_NODES} 个上限`, node.line, 1, ctx.runtime.prog.sourceName);
  }
  el.className = meta.cls;
  if (meta.init) for (const k of Object.keys(meta.init)) el.setAttribute(k, meta.init[k]);

  /* 第一遍：静态属性（含静态 cls） */
  const staticCls = [];
  for (const a of node.attrs) {
    if (a.kind !== 'static') continue;
    if (a.name === 'cls') { if (a.value) staticCls.push(a.value); continue; }
    if (a.name === 'lvl') continue; // lvl 只决定标签级别
    if (a.name === 'drag') continue; // drag 在下方单独接线（拖放载荷）
    if (a.name === 'new') {
      /* new=1 → 安全新窗口：target=_blank + rel=noopener（页面永远拿不到原窗句柄） */
      if (a.value == 1) {
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener');
      }
      continue;
    }
    const attrName = ATTR_ALIAS[a.name] || (a.name === 'hint' ? 'placeholder' : a.name);
    if (BOOL_ATTRS.has(a.name)) {
      if (a.value) el.setAttribute(attrName, ''); // off → disabled；lock → readonly
      continue;
    }
    const attrVal = (attrName === 'href' || attrName === 'src') ? safeUrl(a.value, attrName) : a.value;
    el.setAttribute(attrName, attrVal);
  }
  if (staticCls.length) el.className = `${meta.cls} ${staticCls.join(' ')}`;

  /* 拖动载荷：drag=表达式（dragstart 时求值 → 虚拟机记录 + dataTransfer） */
  const dragAttr = node.attrs.find((x) => x.name === 'drag');
  if (dragAttr) {
    el.setAttribute('draggable', 'true');
    const payloadOf = () => (dragAttr.kind === 'static'
      ? strOf(dragAttr.value)
      : strOf(compose(dragAttr.parts, env, runtime)));
    el.addEventListener('dragstart', (ev) => {
      const p = payloadOf();
      runtime.drag.payload = p;
      try {
        if (ev.dataTransfer) {
          ev.dataTransfer.setData('text/kvm', p);
          ev.dataTransfer.effectAllowed = 'copy';
        }
      } catch { /* 某些环境禁用 dataTransfer：载荷仍走虚拟机记录 */ }
    });
  }
  const baseCls = () => `${meta.cls}${staticCls.length ? ' ' + staticCls.join(' ') : ''}`;

  /* 第二遍：动态属性 / 显示 / 绑定 / 事件 */
  for (const a of node.attrs) {
    if (a.kind === 'dyn') {
      if (a.name === 'drag') continue; // drag 载荷在 dragstart 时求值，不做响应式绑定
      const name = ATTR_ALIAS[a.name] || (a.name === 'hint' ? 'placeholder' : a.name);
      const isBool = BOOL_ATTRS.has(a.name);
      const isNew = a.name === 'new';
      runtime.effect(
        () => compose(a.parts, env, runtime),
        (v) => {
          if (isNew) {
            if (v == 1) {
              el.setAttribute('target', '_blank');
              el.setAttribute('rel', 'noopener');
            } else {
              el.removeAttribute('target');
              el.removeAttribute('rel');
            }
          } else if (name === 'cls') el.className = v ? `${baseCls()} ${v}` : baseCls();
          else if (isBool) {
            if (v) el.setAttribute(name, ''); else el.removeAttribute(name);
          } else if (name === 'href' || name === 'src') el.setAttribute(name, safeUrl(v, name));
          else el.setAttribute(name, v);
        },
        scope,
      );
    } else if (a.kind === 'show') {
      runtime.effect(
        () => !!runtime.evalExpr(a.test, env),
        (v) => { el.style.display = v ? '' : 'none'; },
        scope,
      );
    } else if (a.kind === 'bind') {
      const cell = runtime.cells.get(a.state);
      if (!cell) fail(`bind 的状态 ${a.state} 不存在`, a.line, 1, runtime.prog.sourceName);
      const isCheck = node.tag === 'check';
      runtime.effect(
        () => cell.get(),
        (v) => {
          if (isCheck) el.checked = !!v;
          else {
            const s = strOf(v);
            if (el.value !== s) el.value = s;
          }
        },
        scope,
      );
      const handler = () => {
        cell.set(isCheck ? !!el.checked : el.value);
        runtime.flush(); // 输入绑定同步落地（不等微任务）
      };
      el.addEventListener(isCheck ? 'change' : 'input', handler);
    } else if (a.kind === 'on') {
      if (a.ev === 'long') {
        /* long：按下不放满 500ms 才触发（触屏 / 桌面长按通用） */
        let timer = null;
        const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
        const fire = () => {
          if (!el.isConnected) return; // 元素已移除：不再触发
          if (runtime.isTripped(a.call)) return; // 已熔断的处理器不再响应
          runtime.runCall(a.call, env);
        };
        el.addEventListener('pointerdown', () => { clear(); timer = setTimeout(() => { timer = null; fire(); }, 500); });
        el.addEventListener('pointerup', clear);
        el.addEventListener('pointercancel', clear);
        el.addEventListener('pointerleave', clear);
        continue; // long 不再走普通事件绑定
      }
      const native = EVENTS[a.ev];
      const listener = () => {
        if (runtime.isTripped(a.call)) return; // 已熔断的处理器不再响应
        runtime.runCall(a.call, env);
      };
      if (native === '__enter__') {
        el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') listener(); });
      } else if (native === 'contextmenu') {
        /* 右键：虚拟机接管菜单（页面自绘菜单），原生菜单不再弹出 */
        el.addEventListener('contextmenu', (ev) => { ev.preventDefault(); listener(); });
      } else if (native === '__resize__') {
        /* 窗口尺寸：挂 window，随元素作用域销毁回收 */
        const target = view || (typeof window !== 'undefined' ? window : null);
        if (target) {
          const h = () => listener();
          target.addEventListener('resize', h);
          const cleanup = () => target.removeEventListener('resize', h);
          if (scope && scope.cleanups) scope.cleanups.push(cleanup);
          else runtime.addDisposer(cleanup);
        }
      } else if (native === 'drop') {
        /* 放置目标：自动允许 drop、记录载荷，再交给页面处理器 */
        el.addEventListener('dragover', (ev) => {
          try { if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy'; } catch { /* dt 不可用 */ }
          ev.preventDefault();
        });
        el.addEventListener('drop', (ev) => {
          ev.preventDefault();
          let p = '';
          try { if (ev.dataTransfer) p = ev.dataTransfer.getData('text/kvm') || ''; } catch { /* dt 不可用 */ }
          runtime.drag.payload = p;
          listener();
        });
        const overE = node.attrs.find((x) => x.kind === 'on' && x.ev === 'over');
        if (overE) {
          el.addEventListener('dragover', () => {
            if (!runtime.isTripped(overE.call)) runtime.runCall(overE.call, env);
          });
        }
        const outE = node.attrs.find((x) => x.kind === 'on' && x.ev === 'out');
        if (outE) {
          el.addEventListener('dragleave', () => {
            if (!runtime.isTripped(outE.call)) runtime.runCall(outE.call, env);
          });
        }
      } else if (native === '__key__') {
        const keyAttr = node.attrs.find((x) => x.name === 'key');
        const want = keyAttr && keyAttr.kind === 'static' ? String(keyAttr.value) : null;
        el.addEventListener('keydown', (ev) => {
          if (want == null) return;
          const hit = ev.key === want
            || (want.length === 1 && String(ev.key ?? '').toLowerCase() === want.toLowerCase());
          if (hit) listener();
        });
      } else {
        el.addEventListener(native, listener);
      }
    }
  }

  /* 文本 */
  if (node.text.length) {
    if (node.text.every((t) => t.lit !== undefined)) {
      el.textContent = node.text.map((t) => t.lit).join('');
    } else {
      runtime.effect(
        () => compose(node.text, env, runtime),
        (v) => { el.textContent = v; },
        scope,
      );
    }
  }

  if (before) parent.insertBefore(el, before);
  else parent.appendChild(el);

  /* 子节点 */
  if (node.children.length) {
    if (meta.void) fail(`${node.tag} 不能有子节点`, node.line, 1, runtime.prog.sourceName);
    buildChildren(node.children, el, env, scope, ctx, null);
  }
}

function compose(parts, env, runtime) {
  let out = '';
  for (const p of parts) {
    if (p.lit !== undefined) out += p.lit;
    else out += strOf(runtime.evalExpr(p.expr, env));
  }
  return out;
}

/** when/else：真假切换时销毁旧分支作用域并重建。 */
function buildWhen(node, parent, env, scope, ctx, before) {
  const { runtime, doc } = ctx;
  const a = doc.createComment('kvm:when');
  const z = doc.createComment('kvm:/when');
  runtime.counters.elements += 2;
  if (before) { parent.insertBefore(a, before); parent.insertBefore(z, before); }
  else { parent.appendChild(a); parent.appendChild(z); }

  let branchScope = null;
  let last = undefined;

  runtime.effect(
    () => !!runtime.evalExpr(node.test, env),
    (t) => {
      if (t === last) return;
      last = t;
      if (branchScope) { branchScope.kill(); branchScope = null; }
      clearBetween(a, z);
      if (!t && !node.else) return;
      branchScope = runtime.newScope(scope);
      const kids = t ? node.then.children : (node.else ? node.else.children : []);
      buildChildren(kids, parent, env, branchScope, ctx, z);
    },
    scope,
  );
}

/** for：依赖变化时整体重建（配合 copy-on-write 的状态语义）。 */
function buildFor(node, parent, env, scope, ctx, before) {
  const { runtime, doc } = ctx;
  const a = doc.createComment('kvm:for');
  const z = doc.createComment('kvm:/for');
  runtime.counters.elements += 2;
  if (before) { parent.insertBefore(a, before); parent.insertBefore(z, before); }
  else { parent.appendChild(a); parent.appendChild(z); }

  let itemScope = null;
  let lastArr;

  runtime.effect(
    () => {
      const it = runtime.evalExpr(node.iter, env);
      if (it == null) return null;
      if (Array.isArray(it)) return it;
      if (typeof it === 'string') return it;
      fail('for 需要数组或字符串', node.line, 1, runtime.prog.sourceName);
    },
    (arr) => {
      if (arr === lastArr) return;
      lastArr = arr;
      if (itemScope) { itemScope.kill(); itemScope = null; }
      clearBetween(a, z);
      if (!arr) return;
      if (arr.length > 10000) fail('for 超过 10000 项', node.line, 1, runtime.prog.sourceName);
      itemScope = runtime.newScope(scope);
      for (let i = 0; i < arr.length; i++) {
        const inner = { locals: new Map(env.locals) };
        inner.locals.set(node.varName, runtime.localCell(`$${node.varName}`, arr[i]));
        if (node.idxName) inner.locals.set(node.idxName, runtime.localCell(`$${node.idxName}`, i));
        buildChildren(node.then.children, parent, inner, itemScope, ctx, z);
      }
    },
    scope,
  );
}

function clearBetween(a, z) {
  let n = a.nextSibling;
  while (n && n !== z) {
    const next = n.nextSibling;
    if (n.parentNode) n.parentNode.removeChild(n);
    n = next;
  }
}

