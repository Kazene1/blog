/* =====================================================================
 * KVM_LC · 翻译器：同一份 IR → 原生三元组 { html, css, js }（导出通道）
 * 从内核单文件按层拆出；公共 API 统一经 kvm.js 门面导出。
 * ================================================================== */
import { fail, TAGS, ATTR_ALIAS, BOOL_ATTRS, BLOCKED_KEYS, nativeTagOf } from './core.js';

/* 高阶内建：参数位允许传函数名（map/filter/sortBy） */
const HO = { map: 1, filter: 1, sortBy: 1, hotkey: 1 };
import { parse, isBuiltin } from './parser.js';
import { lvalueRoot, lvaluePath } from './mind.js';
import { CAPS_PRELUDE_SRC, CAP_GATE } from './caps.js';
/* ==================================================================
 * 翻译器：把同一份 IR 翻译成原生三元组 { html, css, js }
 * —— 这就是“浏览器如何认识 KVM_LC”的答案：
 *    运行期由虚拟机直接构造原生 DOM/CSSOM/监听器；
 *    离线可用 translate()/kvmc 导出真正的原生 html/css/js 文件。
 * ================================================================== */

function q(s) { return JSON.stringify(s); }

function staticInfo(node) {
  const meta = TAGS[node.tag];
  const attrs = { ...(meta.init || {}) };
  let cls = meta.cls;
  for (const a of node.attrs) {
    if (a.kind !== 'static') continue;
    if (a.name === 'cls') { if (a.value) cls += ' ' + a.value; continue; }
    if (a.name === 'lvl') continue; // lvl 只决定标签级别，不写进属性
    if (a.name === 'drag') continue; // drag 单独接线（拖放载荷）
    if (a.name === 'new') {
      if (a.value == 1) { attrs.target = '_blank'; attrs.rel = 'noopener'; }
      continue;
    }
    const an = ATTR_ALIAS[a.name] || (a.name === 'hint' ? 'placeholder' : a.name);
    if (BOOL_ATTRS.has(a.name)) {
      if (a.value) attrs[an] = '';
      continue;
    }
    attrs[an] = a.value;
  }
  return { native: nativeTagOf(node), cls, attrs };
}

function objLit(obj) {
  const keys = Object.keys(obj);
  if (!keys.length) return '{}';
  return `{${keys.map((k) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : q(k)}: ${q(obj[k])}`).join(', ')}}`;
}

function escHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ---------------------------------------------------------- html 骨架 */
function genHtml(prog) {
  const out = [];
  const walk = (nodes, depth) => {
    for (const n of nodes) walkNode(n, depth);
  };
  const walkNode = (n, depth) => {
    const pad = '  '.repeat(depth);
    if (n.kind === 'when') {
      out.push(`${pad}<!--kvm:when-->`);
      walk(n.then.children, depth + 1);
      if (n.else) { out.push(`${pad}<!--kvm:else-->`); walk(n.else.children, depth + 1); }
      out.push(`${pad}<!--kvm:/when-->`);
      return;
    }
    if (n.kind === 'for') {
      out.push(`${pad}<!--kvm:for-->`);
      walk(n.then.children, depth + 1);
      out.push(`${pad}<!--kvm:/for-->`);
      return;
    }
    if (n.kind !== 'el') return;
    const info = staticInfo(n);
    const flags = [];
    let hasDynText = false;
    for (const a of n.attrs) {
      if (a.kind === 'dyn') flags.push(`data-kvm-dyn="${escHtml(a.name)}"`);
      else if (a.kind === 'show') flags.push('data-kvm-show="1"');
      else if (a.kind === 'bind') flags.push(`data-kvm-bind="${escHtml(a.state)}"`);
      else if (a.kind === 'on') flags.push(`data-kvm-on="${escHtml(a.ev)}"`);
    }
    const attrPairs = Object.entries(info.attrs).map(([k, v]) => `${k}="${escHtml(v)}"`);
    attrPairs.push(`class="${escHtml(info.cls)}"`);
    attrPairs.push(...flags);
    const attrStr = attrPairs.length ? ' ' + attrPairs.join(' ') : '';
    const isVoid = !!TAGS[n.tag].void;
    const textStatic = n.text.length && n.text.every((t) => t.lit !== undefined);
    const textDyn = n.text.length && !textStatic;
    if (textDyn) hasDynText = true;
    const textStr = n.text.length
      ? escHtml(n.text.map((t) => (t.lit !== undefined ? t.lit : '')).join(''))
      : '';
    const open = `<${info.native}${attrStr}${textDyn ? ' data-kvm-text="1"' : ''}>`;
    if (isVoid) { out.push(`${pad}${open}`); return; }
    if (textStatic || !n.children.length) {
      out.push(`${pad}${open}${textStr}</${info.native}>`);
      return;
    }
    out.push(`${pad}${open}`);
    walk(n.children, depth + 1);
    out.push(`${pad}</${info.native}>`);
    void hasDynText;
  };
  out.push(`<div class="kvm-stage" data-kvm-app="${escHtml(prog.page.name)}">`);
  walk(prog.body.children, 1);
  out.push('</div>');
  return out.join('\n');
}

/* ------------------------------------------------------------ js 产物 */
function withLocals(g, names) {
  const locals = new Set(g.locals);
  for (const n of names) locals.add(n);
  return { ...g, locals };
}
function tmp(g) { g.ctr.n += 1; return `t${g.ctr.n}`; }

function genCompose(parts, g) {
  if (!parts.length) return '""';
  return parts
    .map((p) => (p.lit !== undefined ? q(p.lit) : `S(${genExpr(p.expr, g)})`))
    .join(' + ');
}

function genExpr(e, g) {
  switch (e.k) {
    case 'num': return String(e.v);
    case 'str': return q(e.v);
    case 'bool': return e.v ? 'true' : 'false';
    case 'null': return 'null';
    case 'ident': {
      if (g.locals.has(e.name)) return `$${e.name}`;
      if (g.prog.stateSet.has(e.name)) return `G.${e.name}.get()`;
      if (g.prog.fnSet.has(e.name)) fail(`函数 ${e.name} 不能当值使用`, e.line, 1, g.prog.sourceName);
      if (isBuiltin(e.name)) fail(`内建函数 ${e.name} 不能当值使用`, e.line, 1, g.prog.sourceName);
      fail(`未定义的名字 ${e.name}`, e.line, 1, g.prog.sourceName);
      break;
    }
    case 'call': {
      const isUserFn = g.prog.fnSet.has(e.name);
      const capNeed = CAP_GATE[e.name];
      const args = e.args.map((a) => {
        if (HO[e.name] && a.k === 'ident' && g.prog.fnSet.has(a.name)) {
          return `function(){ return F.${a.name}.apply(null, arguments); }`;
        }
        if (capNeed && !isUserFn && a.k === 'ident' && g.prog.fnSet.has(a.name)) {
          return `__fnref(${q(a.name)})`;
        }
        return genExpr(a, g);
      }).join(', ');
      if (isUserFn) {
        if (g.locals.has(e.name)) fail(`${e.name} 是变量，不能当函数调用`, e.line, 1, g.prog.sourceName);
        return `F.${e.name}(${args})`;
      }
      if (isBuiltin(e.name)) return `${e.name}(${args})`;
      fail(`未定义的函数 ${e.name}()`, e.line, 1, g.prog.sourceName);
      break;
    }
    case 'bin': {
      const opMap = {
        '+': '+', '-': '-', '*': '*', '/': '/', '%': '%',
        '<': '<', '<=': '<=', '>': '>', '>=': '>=',
        and: '&&', or: '||',
      };
      const l = genExpr(e.l, g);
      const r = genExpr(e.r, g);
      if (e.op === 'is') return `Object.is(${l}, ${r})`;
      if (e.op === 'isnt') return `!Object.is(${l}, ${r})`;
      return `(${l} ${opMap[e.op]} ${r})`;
    }
    case 'un': {
      const x = genExpr(e.x, g);
      if (e.op === 'not') return `(!${x})`;
      if (e.op === '-') return `(-${x})`;
      fail(`未知一元运算 ${e.op}`, e.line, 1, g.prog.sourceName);
      break;
    }
    case 'mem':
      if (BLOCKED_KEYS.has(e.key)) fail(`禁止访问原型链属性 ${e.key}`, e.line, 1, g.prog.sourceName);
      return `(${genExpr(e.obj, g)}).${e.key}`;
    case 'idx': return `__idx(${genExpr(e.obj, g)}, ${genExpr(e.idx, g)})`;
    case 'arr': return `[${e.items.map((x) => genExpr(x, g)).join(', ')}]`;
    case 'obj': return `({${e.pairs.map(([k, v]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : q(k)}: ${genExpr(v, g)}`).join(', ')}})`;
    default:
      fail(`未知表达式节点 ${e.k}`, e.line || 0, 1, g.prog.sourceName);
  }
  fail('不可达', e.line || 0, 1, g.prog.sourceName);
}

function genCallStmt(call, g) {
  const capNeed = CAP_GATE[call.name];
  const isUserFn = g.prog.fnSet.has(call.name);
  const args = call.args.map((a) => {
    if (HO[call.name] && a.k === 'ident' && g.prog.fnSet.has(a.name)) {
      return `function(){ return F.${a.name}.apply(null, arguments); }`;
    }
    if (capNeed && !isUserFn && a.k === 'ident' && g.prog.fnSet.has(a.name)) {
      return `__fnref(${q(a.name)})`;
    }
    return genExpr(a, g);
  }).join(', ');
  if (isUserFn) {
    if (g.locals.has(call.name)) fail(`${call.name} 是变量，不能当函数调用`, call.line, 1, g.prog.sourceName);
    return `F.${call.name}(${args});`;
  }
  if (isBuiltin(call.name)) return `${call.name}(${args});`;
  fail(`未定义的函数 ${call.name}()`, call.line, 1, g.prog.sourceName);
}

function genStmts(stmts, g) {
  const out = [];
  for (const s of stmts) {
    switch (s.k) {
      case 'state': fail('函数体里不能声明 state', s.line, 1, g.prog.sourceName); break;
      case 'fn': fail('fn 不能嵌套声明', s.line, 1, g.prog.sourceName); break;
      case 'let': {
        if (g.locals.has(s.name)) fail(`变量 ${s.name} 重复声明`, s.line, 1, g.prog.sourceName);
        out.push(`let $${s.name} = ${genExpr(s.init, g)};`);
        g.locals.add(s.name);
        break;
      }
      case 'if': {
        out.push(`if (${genExpr(s.test, g)}) {`);
        out.push(...genStmts(s.then, withLocals(g, [])));
        if (s.alt) { out.push('} else {'); out.push(...genStmts(s.alt, withLocals(g, []))); }
        out.push('}');
        break;
      }
      case 'for': {
        const t = tmp(g);
        const iter = genExpr(s.iter, g);
        out.push(`{ const ${t} = ${iter};`);
        out.push(`if (${t} == null) throw new Error('for 的表达式结果是 null');`);
        out.push(`if (!Array.isArray(${t}) && typeof ${t} !== 'string') throw new Error('for 需要数组或字符串');`);
        out.push(`if (${t}.length > 10000) throw new Error('for 超过 10000 项');`);
        out.push(`for (let ${t}i = 0; ${t}i < ${t}.length; ${t}i++) {`);
        out.push(`const $${s.varName} = ${t}[${t}i];${s.idxName ? ` const $${s.idxName} = ${t}i;` : ''}`);
        const inner = withLocals(g, [s.varName, ...(s.idxName ? [s.idxName] : [])]);
        out.push(...genStmts(s.body, inner));
        out.push('} }');
        break;
      }
      case 'while': {
        out.push(`{ let __w = 0; while (${genExpr(s.test, g)}) {`);
        out.push(`if (++__w > 10000) throw new Error('while 超过 10000 轮');`);
        out.push(...genStmts(s.body, withLocals(g, [])));
        out.push('} }');
        break;
      }
      case 'break':
        out.push('break;');
        break;
      case 'continue':
        out.push('continue;');
        break;
      case 'after':
      case 'every': {
        const ms = genExpr(s.ms, g);
        out.push(`__timer(${s.k === 'every' ? 1 : 0}, ${ms}, function () {`);
        out.push(...genStmts(s.body, withLocals(g, [])));
        out.push('});');
        break;
      }
      case 'return':
        out.push(s.value ? `return ${genExpr(s.value, g)};` : 'return;');
        break;
      case 'assign': {
        const rootName = lvalueRoot(s.target);
        const path = lvaluePath(s.target);
        const isLocal = g.locals.has(rootName);
        if (!isLocal && !g.prog.stateSet.has(rootName)) {
          fail(`只能给状态或局部变量赋值：${rootName}`, s.line, 1, g.prog.sourceName);
        }
        const rhs = genExpr(s.value, g);
        if (!path.length) {
          if (isLocal) {
            out.push(s.op === '=' ? `$${rootName} = ${rhs};` : `$${rootName} ${s.op} ${rhs};`);
          } else if (s.op === '=') {
            out.push(`G.${rootName}.set(${rhs});`);
          } else {
            out.push(`G.${rootName}.set(G.${rootName}.get() ${s.op[0]} ${rhs});`);
          }
        } else {
          const keys = `[${path.map((k) => (typeof k === 'object' ? genExpr(k, g) : q(k))).join(', ')}]`;
          const rootExpr = isLocal ? `$${rootName}` : `G.${rootName}.get()`;
          let valExpr;
          if (s.op === '=') valExpr = rhs;
          else valExpr = `getPath(${rootExpr}, ${keys}) ${s.op[0]} ${rhs}`;
          const setter = isLocal ? `$${rootName} = setPath($${rootName}, ${keys}, ${valExpr});`
            : `G.${rootName}.set(setPath(G.${rootName}.get(), ${keys}, ${valExpr}));`;
          out.push(setter);
        }
        break;
      }
      case 'expr':
        out.push(`${genExpr(s.expr, g)};`);
        break;
      default:
        fail(`未知语句 ${s.k}`, s.line || 0, 1, g.prog.sourceName);
    }
  }
  return out;
}

function genNode(node, g, P, B, Ws, out) {
  if (node.kind === 'when') return genWhen(node, g, P, B, Ws, out);
  if (node.kind === 'for') return genForSection(node, g, P, B, Ws, out);
  if (node.kind !== 'el') fail(`未知结构节点 ${node.kind}`, node.line || 0, 1, g.prog.sourceName);

  const info = staticInfo(node);
  const t = tmp(g);
  const allLit = node.text.length && node.text.every((x) => x.lit !== undefined);
  const kidsArg = allLit ? `, [${q(node.text.map((x) => x.lit).join(''))}]` : '';
  out.push(`const ${t} = E(${q(info.native)}, ${q(info.cls)}, ${objLit(info.attrs)}${kidsArg});`);
  out.push(`AP(${P}, ${B}, ${t});`);

  const staticCls = info.cls;
  /* 拖动载荷：drag=表达式 → draggable + dragstart 记录 */
  const dragInfo = node.attrs.find((x) => x.name === 'drag');
  if (dragInfo) {
    out.push(`${t}.setAttribute('draggable', 'true');`);
    const pExpr = dragInfo.kind === 'static' ? q(String(dragInfo.value)) : genCompose(dragInfo.parts, g);
    out.push(`${t}.addEventListener('dragstart', function(ev){ var p = ${pExpr}; __drag.payload = p; try { if (ev.dataTransfer) { ev.dataTransfer.setData('text/kvm', p); ev.dataTransfer.effectAllowed = 'copy'; } } catch (e) {} });`);
  }
  for (const a of node.attrs) {
    if (a.kind === 'dyn') {
      if (a.name === 'drag') continue; // drag 载荷在 dragstart 时求值
      if (a.name === 'cls') {
        out.push(`Ws.push(mk(function(){ const v = ${genCompose(a.parts, g)}; const b = ${q(staticCls)}; ${t}.className = v ? b + ' ' + v : b; }));`);
      } else if (a.name === 'new') {
        const val = genCompose(a.parts, g);
        out.push(`Ws.push(mk(function(){ if (${val} == 1) { ${t}.setAttribute('target', '_blank'); ${t}.setAttribute('rel', 'noopener'); } else { ${t}.removeAttribute('target'); ${t}.removeAttribute('rel'); } }));`);
      } else {
        const an = ATTR_ALIAS[a.name] || (a.name === 'hint' ? 'placeholder' : a.name);
        const val = genCompose(a.parts, g);
        if (BOOL_ATTRS.has(a.name)) {
          out.push(`Ws.push(mk(function(){ if (${val}) ${t}.setAttribute(${q(an)}, ''); else ${t}.removeAttribute(${q(an)}); }));`);
        } else {
          const expr = (an === 'href' || an === 'src') ? `__u(${val}, ${q(an)})` : val;
          out.push(`Ws.push(mk(function(){ ${t}.setAttribute(${q(an)}, ${expr}); }));`);
        }
      }
    } else if (a.kind === 'show') {
      out.push(`Ws.push(mk(function(){ ${t}.style.display = (${genExpr(a.test, g)}) ? '' : 'none'; }));`);
    } else if (a.kind === 'bind') {
      if (!g.prog.stateSet.has(a.state)) fail(`bind 的状态 ${a.state} 不存在`, a.line, 1, g.prog.sourceName);
      out.push(`Ws.push(__bind(${t}, G.${a.state}, ${node.tag === 'check'}));`);
    } else if (a.kind === 'on') {
      if (a.ev === 'drop') {
        const hasOver = node.attrs.some((x) => x.kind === 'on' && x.ev === 'over');
        const hasOut = node.attrs.some((x) => x.kind === 'on' && x.ev === 'out');
        out.push(`${t}.addEventListener('dragover', function(ev){ ev.preventDefault(); });`);
        out.push(`${t}.addEventListener('drop', function(ev){ ev.preventDefault(); var p = ''; try { if (ev.dataTransfer) p = ev.dataTransfer.getData('text/kvm') || ''; } catch (e) {} __drag.payload = p; ${genCallStmt(a.call, g)} });`);
        if (hasOver) {
          const overE = node.attrs.find((x) => x.kind === 'on' && x.ev === 'over');
          out.push(`${t}.addEventListener('dragover', function(){ ${genCallStmt(overE.call, g)} });`);
        }
        if (hasOut) {
          const outE = node.attrs.find((x) => x.kind === 'on' && x.ev === 'out');
          out.push(`${t}.addEventListener('dragleave', function(){ ${genCallStmt(outE.call, g)} });`);
        }
      } else if (a.ev === 'key') {
        const keyAttr = node.attrs.find((x) => x.name === 'key');
        const want = keyAttr && keyAttr.kind === 'static' ? String(keyAttr.value) : '';
        out.push(`ON(${t}, 'key', function(ev){ const want = ${q(want)}; if (!want) return; if (ev.key === want || (want.length === 1 && String(ev.key || '').toLowerCase() === want.toLowerCase())) { ${genCallStmt(a.call, g)} } });`);
      } else {
        out.push(`ON(${t}, ${q(a.ev)}, function(){ ${genCallStmt(a.call, g)} });`);
      }
    }
  }

  if (node.text.length && !allLit) {
    out.push(`Ws.push(mk(function(){ ${t}.textContent = ${genCompose(node.text, g)}; }));`);
  }

  if (node.children.length) {
    genNodes(node.children, g, t, 'null', Ws, out);
  }
}

function genNodes(nodes, g, P, B, Ws, out) {
  for (const n of nodes) genNode(n, g, P, B, Ws, out);
}

function genWhen(node, g, P, B, Ws, out) {
  const test = `function(){ return ${genExpr(node.test, g)}; }`;
  const thenOut = [];
  genNodes(node.then.children, g, 'P2', 'B2', 'Ws2', thenOut);
  let elsePart = '';
  if (node.else) {
    const elseOut = [];
    genNodes(node.else.children, g, 'P2', 'B2', 'Ws2', elseOut);
    elsePart = `, function(P2,B2,Ws2){\n${elseOut.join('\n')}\n}`;
  }
  out.push(`${Ws}.push(__when(${P}, ${B}, ${test}, function(P2,B2,Ws2){\n${thenOut.join('\n')}\n}${elsePart}));`);
}

function genForSection(node, g, P, B, Ws, out) {
  const iter = `function(){ return ${genExpr(node.iter, g)}; }`;
  const inner = withLocals(g, [node.varName, ...(node.idxName ? [node.idxName] : [])]);
  const bodyOut = [];
  genNodes(node.then.children, inner, 'P2', 'B2', 'Ws2', bodyOut);
  const decl = `const $${node.varName} = __v;${node.idxName ? ` const $${node.idxName} = __i;` : ''}`;
  out.push(`${Ws}.push(__for(${P}, ${B}, ${iter}, function(P2,B2,Ws2,__v,__i){\n${decl}\n${bodyOut.join('\n')}\n}));`);
}

/* 导出用的原生运行时前奏（固定字符串，随 js 产物一起发布）。 */
const PRELUDE = `
var __act = null, __q = new Set(), __sc = false;
function sig(v) {
  var s = { v: v, subs: new Set() };
  s.get = function () { if (__act) { __act.dep.add(s); s.subs.add(__act); } return s.v; };
  s.set = function (n) { if (Object.is(n, s.v)) return; s.v = n; for (var w of s.subs) __q.add(w); if (!__sc) { __sc = true; queueMicrotask(__flush); } };
  return s;
}
function __flush() {
  __sc = false; var guard = 0;
  while (__q.size) {
    if (++guard > 10000) throw new Error('KVM: 更新风暴');
    var batch = [...__q]; __q.clear();
    for (var w of batch) if (w.on) w.run();
  }
}
var __nodes = 0;
function __idx(o, i) {
  if (o == null) throw new Error('KVM: 下标读取失败：值是 null/undefined');
  if (typeof i === 'string' && (i === '__proto__' || i === 'constructor' || i === 'prototype')) throw new Error('KVM: 禁止访问原型链属性');
  return o[i];
}
function mk(fn) {
  var w = { fn: fn, dep: new Set(), on: true, dispose: null };
  w.run = function () {
    for (var d of w.dep) d.subs.delete(w);
    w.dep.clear();
    var p = __act; __act = w;
    try { w.fn(); } finally { __act = p; }
  };
  w.run();
  return w;
}
function KILL(ws) {
  for (var w of ws) { w.on = false; for (var d of w.dep) d.subs.delete(w); if (w.dispose) w.dispose(); }
}
function C(t) { return document.createComment(t); }
function E(tag, cls, attrs, kids) {
  if (++__nodes > 20000) throw new Error('KVM: 元素超过 20000 个上限');
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (attrs) for (var k in attrs) e.setAttribute(k, attrs[k]);
  if (kids) for (var i = 0; i < kids.length; i++) {
    var kid = kids[i];
    e.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
  }
  return e;
}
function AP(p, b, n) { if (b) p.insertBefore(n, b); else p.appendChild(n); }
function CLR(a, z) { var n = a.nextSibling; while (n && n !== z) { var nx = n.nextSibling; n.parentNode.removeChild(n); n = nx; } }
function S(v) { if (v === null || v === undefined) return ''; if (typeof v === 'string') return v; if (typeof v === 'object') { try { return JSON.stringify(v); } catch (e) { return String(v); } } return '' + v; }
function A(x) { if (Array.isArray(x) || typeof x === 'string') return x; throw new Error('for 需要数组或字符串'); }
function __timer(interval, ms, fn) {
  ms = Math.max(0, Number(ms) || 0);
  var faults = 0;
  var id = interval ? setInterval(tick, Math.max(1, ms)) : setTimeout(tick, ms);
  function tick() {
    try { fn(); faults = 0; }
    catch (e) {
      faults++;
      var detail = (e && e.message) || e;
      if (faults >= 5) {
        if (interval) clearInterval(id); else clearTimeout(id);
        console.warn('KVM 定时器连续出错 5 次，已熔断停止：' + detail);
      } else {
        console.warn('KVM 定时器出错（已隔离）：' + detail);
      }
    }
  }
  return function () { if (interval) clearInterval(id); else clearTimeout(id); };
}
function __fnref(n) { return { __fn: n }; }
function __u(v, kind) {
  v = String(v == null ? '' : v);
  var probe = v.replace(/[\\t\\r\\n\\f\\v ]/g, '');
  if (!probe) return '';
  var m = probe.match(/^([A-Za-z][A-Za-z0-9+.-]*):/);
  if (!m) return v;
  var s = m[1].toLowerCase();
  if (kind === 'src') {
    if (s === 'data') return /^data:image\\/(png|jpe?g|gif|webp|avif|svg\\+xml);/i.test(probe) ? v : '';
    return (s === 'http' || s === 'https') ? v : '';
  }
  if (s === 'mailto') return v;
  return (s === 'http' || s === 'https') ? v : '';
}
var __capctx = {
  page: '__KVM_PAGE__',
  call: function (name, args) {
    if (!name) return null;
    try { return F[name].apply(null, args); } catch (e) { console.warn('KVM 回调出错：' + e); return null; }
  },
  defer: function (fn) {
    var q = (typeof queueMicrotask === 'function') ? queueMicrotask : function (f) { setTimeout(f, 0); };
    q(function () { try { fn(); } catch (e) { console.warn('KVM 延迟回调出错：' + e); } });
  },
  warn: function (m) { console.warn('KVM: ' + m); }
};
function ON(el, ev, fn) {
  if (ev === 'enter') el.addEventListener('keydown', function (e) { if (e.key === 'Enter') fn(e); });
  else if (ev === 'long') {
    var t = null;
    var c = function () { if (t) { clearTimeout(t); t = null; } };
    el.addEventListener('pointerdown', function () { c(); t = setTimeout(function () { t = null; if (el.isConnected) fn(); }, 500); });
    el.addEventListener('pointerup', c);
    el.addEventListener('pointercancel', c);
    el.addEventListener('pointerleave', c);
  }
  else if (ev === 'right') el.addEventListener('contextmenu', function (e) { e.preventDefault(); fn(); });
  else if (ev === 'resize') window.addEventListener('resize', fn);
  else if (ev === 'key') el.addEventListener('keydown', fn);
  else {
    var m = { tap: 'click', type: 'input', dbl: 'dblclick', over: 'pointerover', out: 'pointerout', move: 'pointermove', drag: 'dragstart', scroll: 'scroll' };
    el.addEventListener(m[ev] || ev, fn);
  }
}
function __when(p, b, test, buildThen, buildElse) {
  var a = C('kvm:when'), z = C('kvm:/when');
  AP(p, b, a); AP(p, b, z);
  var ws = [], last = undefined;
  var w = mk(function () {
    var t = !!test();
    if (t === last) return;
    last = t;
    KILL(ws); ws = []; CLR(a, z);
    if (t) buildThen(p, z, ws);
    else if (buildElse) buildElse(p, z, ws);
  });
  w.dispose = function () { KILL(ws); };
  return w;
}
function __for(p, b, iter, build) {
  var a = C('kvm:for'), z = C('kvm:/for');
  AP(p, b, a); AP(p, b, z);
  var ws = [], last = undefined;
  var w = mk(function () {
    var raw = iter();
    if (raw === last) return;
    last = raw;
    KILL(ws); ws = []; CLR(a, z);
    if (raw === null || raw === undefined) return;
    var arr = A(raw);
    if (arr.length > 10000) throw new Error('for 超过 10000 项');
    for (var i = 0; i < arr.length; i++) build(p, z, ws, arr[i], i);
  });
  w.dispose = function () { KILL(ws); };
  return w;
}
function __bind(el, cell, check) {
  var w = mk(function () {
    var v = cell.get();
    if (check) el.checked = !!v;
    else { var s = S(v); if (el.value !== s) el.value = s; }
  });
  el.addEventListener(check ? 'change' : 'input', function () { cell.set(check ? !!el.checked : el.value); });
  return w;
}
function setPath(root, ks, v) {
  if (!ks.length) return v;
  var k = ks[0];
  var c = Array.isArray(root) ? root.slice() : Object.assign({}, root == null ? {} : root);
  c[k] = setPath(root == null ? undefined : root[k], ks.slice(1), v);
  return c;
}
function getPath(root, ks) {
  for (var i = 0; i < ks.length; i++) {
    if (root == null) throw new Error('KVM: 路径读取失败 ' + ks[i]);
    root = root[ks[i]];
  }
  return root;
}
function log() { console.log.apply(console, arguments); }
function len(x) { return x == null ? 0 : x.length; }
function str(v) {
  if (Array.isArray(v)) {
    var est = 0;
    for (var i = 0; i < v.length; i++) {
      est += (v[i] == null ? 0 : String(v[i]).length) + 1;
      if (est > 1e6) throw new Error('KVM: 字符串超过 1000000 字符上限');
    }
  }
  var s = S(v);
  if (s.length > 1e6) throw new Error('KVM: 字符串超过 1000000 字符上限');
  return s;
}
function num(v) { var n = Number(v); return isNaN(n) ? 0 : n; }
function upper(s) { return String(s == null ? '' : s).toUpperCase(); }
function lower(s) { return String(s == null ? '' : s).toLowerCase(); }
function trim(s) { return String(s == null ? '' : s).trim(); }
function join(a, sep) {
  var xs = a || [], s = sep === undefined ? ',' : S(sep), out = '';
  for (var i = 0; i < xs.length; i++) {
    var piece = S(xs[i]);
    if (out.length + piece.length + s.length > 1e6) throw new Error('KVM: 字符串超过 1000000 字符上限');
    out += (i ? s : '') + piece;
  }
  return out;
}
function push(a, x) { if (Array.isArray(a)) return a.concat([x]); return [x]; }
function remove(a, i) { a = a || []; var r = a.slice(); r.splice(Number(i), 1); return r; }
function has(o, k) { return o != null && Object.prototype.hasOwnProperty.call(o, k); }
function keys(o) { if (o == null) return []; return Object.keys(o); }
function values(o) { if (o == null) return []; var ks = Object.keys(o); var r = []; for (var i = 0; i < ks.length; i++) r.push(o[ks[i]]); return r; }
function now() { return Date.now(); }
function min() { return Math.min.apply(null, arguments); }
function max() { return Math.max.apply(null, arguments); }
function abs(x) { return Math.abs(x); }
function floor(x) { return Math.floor(x); }
function ceil(x) { return Math.ceil(x); }
function round(x) { return Math.round(x); }
function range(a, b) {
  if (b - a > 10000) throw new Error('KVM: range 超过 10000 项');
  var r = [];
  for (var i = a; i < b; i++) r.push(i);
  return r;
}
var __ptr = { x: 0, y: 0 };
var __drag = { payload: '' };
function dropped() { return __drag.payload; }
document.addEventListener('pointerdown', function (ev) { if (ev && typeof ev.clientX === 'number') { __ptr.x = ev.clientX; __ptr.y = ev.clientY; } });
document.addEventListener('pointermove', function (ev) { if (ev && typeof ev.clientX === 'number') { __ptr.x = ev.clientX; __ptr.y = ev.clientY; } });
document.addEventListener('pointerup', function (ev) { if (ev && typeof ev.clientX === 'number') { __ptr.x = ev.clientX; __ptr.y = ev.clientY; } });
function mouseX() { return __ptr.x; }
function mouseY() { return __ptr.y; }
/* ---- 画板（原生 canvas 的虚拟机通道） ---- */
var __pens = {};
function __board(id) {
  var el = document.getElementById(String(id));
  if (!el || typeof el.getContext !== 'function') throw new Error('KVM: 找不到画板（id=' + id + '）');
  var ctx = el.getContext('2d');
  if (!ctx) throw new Error('KVM: 画板 id=' + id + ' 不支持 2d 绘图');
  return { el: el, ctx: ctx };
}
function __pen(id) { return __pens[String(id)] || { color: '#16213e', width: 2 }; }
function __n(v) { return Number(v) || 0; }
function boardClr(id) { var b = __board(id); b.ctx.clearRect(0, 0, b.el.width || 300, b.el.height || 150); return true; }
function boardPen(id, color, width) { __pens[String(id)] = { color: String(color == null ? '#16213e' : color), width: Math.max(0.1, __n(width) || 2) }; return true; }
function boardLine(id, x1, y1, x2, y2) {
  var b = __board(id), p = __pen(id);
  b.ctx.strokeStyle = p.color; b.ctx.lineWidth = p.width;
  b.ctx.beginPath(); b.ctx.moveTo(__n(x1), __n(y1)); b.ctx.lineTo(__n(x2), __n(y2)); b.ctx.stroke();
  return true;
}
function boardBox(id, x, y, w, h) { var b = __board(id), p = __pen(id); b.ctx.strokeStyle = p.color; b.ctx.lineWidth = p.width; b.ctx.strokeRect(__n(x), __n(y), __n(w), __n(h)); return true; }
function boardFill(id, x, y, w, h) { var b = __board(id), p = __pen(id); b.ctx.fillStyle = p.color; b.ctx.fillRect(__n(x), __n(y), __n(w), __n(h)); return true; }
function boardDot(id, x, y, r) { var b = __board(id), p = __pen(id); b.ctx.fillStyle = p.color; b.ctx.beginPath(); b.ctx.arc(__n(x), __n(y), Math.abs(__n(r)), 0, Math.PI * 2); b.ctx.fill(); return true; }
function boardTxt(id, x, y, text) { var b = __board(id), p = __pen(id); b.ctx.fillStyle = p.color; b.ctx.font = (p.width * 6) + 'px sans-serif'; b.ctx.fillText(String(text == null ? '' : text), __n(x), __n(y)); return true; }
function boardX(id) { var el = document.getElementById(String(id)); if (!el) throw new Error('KVM: 找不到画板（id=' + id + '）'); var r = el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 0 }; return __ptr.x - r.left; }
function boardY(id) { var el = document.getElementById(String(id)); if (!el) throw new Error('KVM: 找不到画板（id=' + id + '）'); var r = el.getBoundingClientRect ? el.getBoundingClientRect() : { top: 0 }; return __ptr.y - r.top; }
function hotkey(spec, fn) {
  var asFn = typeof fn === 'function';
  var name = asFn ? null : (typeof fn === 'string' ? fn : (fn && fn.__fn) || null);
  if (!asFn && (!name || !F[name])) throw new Error('KVM: hotkey 第二个参数写 fn 名');
  var parts = String(spec == null ? '' : spec).toLowerCase().split('+');
  var key = (parts[parts.length - 1] || '').trim();
  var need = { ctrl: false, alt: false, shift: false, meta: false };
  for (var i = 0; i < parts.length - 1; i++) {
    var pp = parts[i].trim();
    if (pp === 'ctrl' || pp === 'control') need.ctrl = true;
    else if (pp === 'alt') need.alt = true;
    else if (pp === 'shift') need.shift = true;
    else if (pp === 'meta' || pp === 'cmd' || pp === 'win') need.meta = true;
  }
  if (!key) throw new Error('KVM: hotkey 写法：hotkey("ctrl+s", 处理函数)');
  window.addEventListener('keydown', function (ev) {
    if (String(ev.key || '').toLowerCase() !== key) return;
    if (!!ev.ctrlKey !== need.ctrl || !!ev.altKey !== need.alt || !!ev.shiftKey !== need.shift || !!ev.metaKey !== need.meta) return;
    ev.preventDefault();
    if (asFn) fn(); else F[name]();
  });
  return true;
}
function title(s) { document.title = S(s); }
function toast(s) { console.log('[toast] ' + S(s)); }
function goto(p) { location.hash = '#/' + p; }
function split(s, sep) {
  s = s == null ? '' : S(s);
  sep = sep === undefined ? '' : S(sep);
  var out = sep === '' ? s.split('') : s.split(sep);
  if (out.length > 100000) throw new Error('KVM: 数组超过 100000 项上限');
  return out;
}
function replace(s, a, b) { s = s == null ? '' : S(s); a = S(a); b = S(b); if (a === '') return s; return s.split(a).join(b); }
function at(s, i) { s = s == null ? '' : S(s); var n = Number(i); if (n < 0) n = s.length + n; return s.charAt(n); }
function startsWith(s, p) { return String(s == null ? '' : S(s)).indexOf(S(p)) === 0; }
function endsWith(s, p) { s = String(s == null ? '' : S(s)); p = S(p); return p === '' ? true : s.slice(-p.length) === p; }
function includes(a, k) {
  if (Array.isArray(a)) { for (var i = 0; i < a.length; i++) { if (a[i] === k) return true; } return false; }
  return String(a == null ? '' : a).indexOf(String(k)) >= 0;
}
function repeat(s, n) { s = S(s); var k = Math.max(0, Math.min(100000, Math.floor(Number(n) || 0))); var out = s.repeat(k); if (out.length > 1e6) throw new Error('字符串超过 1000000 字符上限'); return out; }
function slice(a, i, j) {
  if (typeof a === 'string') { var n = a.length; var s = i == null ? 0 : Number(i); var e = j == null ? n : Number(j); if (s < 0) s = Math.max(0, n + s); if (e < 0) e = n + e; return a.slice(s, e); }
  var xs = a == null ? [] : a;
  return xs.slice(Number(i || 0), j == null ? undefined : Number(j));
}
function concat(a, b) {
  if (Array.isArray(a)) { var r = a.slice(); var ys = b == null ? [] : b; for (var i = 0; i < ys.length; i++) r.push(ys[i]); return r; }
  return S(a) + S(b);
}
function idxOf(a, k) { if (Array.isArray(a)) return a.indexOf(k); return S(a).indexOf(S(k)); }
function first(a) { return Array.isArray(a) ? (a.length ? a[0] : null) : String(a == null ? '' : a).charAt(0); }
function last(a) { return Array.isArray(a) ? (a.length ? a[a.length - 1] : null) : String(a == null ? '' : a).slice(-1); }
function rev(a) { if (typeof a === 'string') return a.split('').reverse().join(''); var xs = a == null ? [] : a; return xs.slice().reverse(); }
function sortBy(a, f) {
  var xs = (a == null ? [] : a).slice();
  var dec = f == null || (typeof f === 'string' && f.charAt(0) === '-');
  var key;
  if (typeof f === 'string') {
    var k = dec ? f.slice(1) : f;
    key = k ? function (x) { return x == null ? null : x[k]; } : function (x) { return x; };
  }
  else if (typeof f === 'function') key = f;
  else key = function (x) { return x; };
  xs.sort(function (x, y) {
    var kx = key(x), ky = key(y);
    if (kx == null) kx = ''; if (ky == null) ky = '';
    var c = kx < ky ? -1 : kx > ky ? 1 : 0;
    return dec ? -c : c;
  });
  return xs;
}
function sum(a) { var t = 0; var xs = a == null ? [] : a; for (var i = 0; i < xs.length; i++) t += Number(xs[i]) || 0; return t; }
function map(a, f) { var xs = a == null ? [] : a; var r = []; for (var i = 0; i < xs.length; i++) r.push(f(xs[i], i)); return r; }
function filter(a, f) { var xs = a == null ? [] : a; var r = []; for (var i = 0; i < xs.length; i++) if (f(xs[i], i)) r.push(xs[i]); return r; }
function clamp(x, lo, hi) { x = Number(x); lo = Number(lo); hi = Number(hi); return x < lo ? lo : x > hi ? hi : x; }
function type(v) { if (v == null) return 'null'; if (Array.isArray(v)) return 'arr'; if (typeof v === 'number') return 'num'; if (typeof v === 'string') return 'str'; if (typeof v === 'boolean') return 'bool'; return 'obj'; }
function encode(v) { var s = JSON.stringify(v); if (s && s.length > 1e6) throw new Error('字符串超过 1000000 字符上限'); return s; }
function decode(s) { try { return JSON.parse(String(s)); } catch (e) { throw new Error('decode 不是合法 JSON'); } }
function fixed(x, n) { return (Number(x) || 0).toFixed(n == null ? 2 : Number(n)); }
function sqrt(x) { return Math.sqrt(Number(x) || 0); }
function pow(x, y) { return Math.pow(Number(x) || 0, Number(y) || 0); }
function rand() { return Math.random(); }
function day() { var d = new Date(); function p(n) { return n < 10 ? '0' + n : '' + n; } return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
function clock() { var d = new Date(); function p(n) { return n < 10 ? '0' + n : '' + n; } return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()); }
function weekday() { return new Date().getDay(); }
function stats() { return { caps: {}, timers: 0, elements: 0 }; }
`.trim();

function genJs(prog) {
  const g = { prog, locals: new Set(), ctr: { n: 0 } };
  const lines = [];
  /* 安全替换：sourceName 可能含引号/换行/</script —— 转义后再进 JS 字符串与注释 */
  const pageStr = String(prog.sourceName || prog.page.name || 'page')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/[\r\n]+/g, ' ')
    .replace(/<\//gi, '<\\/');
  lines.push(`// KVM_LC 原生 JS 产物 —— 由 kvm.js 翻译（源：${pageStr}）`);
  lines.push('(function(root){');
  lines.push(PRELUDE.replace('__KVM_PAGE__', () => pageStr));
  if (prog.needs && prog.needs.size) lines.push(CAPS_PRELUDE_SRC);
  lines.push('const G = {};');

  /* 函数表 */
  const fnLines = [];
  for (const fn of prog.fns) {
    const lg = withLocals(g, fn.params);
    const body = genStmts(fn.body, lg);
    fnLines.push(`${/^[A-Za-z_$][\w$]*$/.test(fn.name) ? fn.name : q(fn.name)}: function(${fn.params.map((p) => `$${p}`).join(', ')}) {\n${body.join('\n')}\n}`);
  }
  lines.push(`const F = {${fnLines.join(',\n')}};`);

  /* 状态初始化（按声明顺序，可引用更早的状态） */
  for (const st of prog.states) {
    lines.push(`G.${st.name} = sig(${genExpr(st.init, g)});`);
  }

  /* 顶层其余语句（如 log 调试） */
  const rest = prog.mind.filter((s) => s.k !== 'state' && s.k !== 'fn');
  if (rest.length) lines.push(...genStmts(rest, g));

  /* 根构建器 */
  const rootOut = [];
  genNodes(prog.body.children, g, 'P', 'B', 'Ws', rootOut);
  lines.push('const __ws0 = [];');
  lines.push(`function __b0(P, B, Ws) {\n${rootOut.join('\n')}\n}`);
  lines.push('__b0(root, null, __ws0);');
  lines.push('})(document.getElementById(\'kvm-root\'));');
  return lines.join('\n');
}

/** 翻译成原生三元组。 */
export function translate(source, opts = {}) {
  const prog = typeof source === 'string' ? parse(source, opts.sourceName || '<kvm>') : source;
  return {
    html: genHtml(prog),
    css: prog.css,
    js: genJs(prog),
    title: prog.page.title || prog.page.name,
  };
}

/** 把三元组组装成单文件原生 HTML（kvmc 的产物形态）。 */
export function assemble(triple, opts = {}) {
  const title = escHtml(opts.title || triple.title || 'KVM_LC');
  /* 转义：页面字符串里若含 </style> / </script> / <!-- ，不得破坏产物文档结构 */
  const css = String(triple.css || '').replace(/<\/(style)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
  const js = String(triple.js || '').replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
${css}
</style>
</head>
<body>
<div id="kvm-root"></div>
<script>
${js}
</script>
</body>
</html>
`;
}
