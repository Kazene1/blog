/* =====================================================================
 * KVM_LC · 编译前端：分段 / @use 解析 / @skin / @body / 整体编译 / 静态检查
 * 从内核单文件按层拆出；公共 API 统一经 kvm.js 门面导出。
 * ================================================================== */
import { fail, KvmError, TAGS, SKIN_PROPS, EVENTS, NATIVE_TAG_HINT, KERNEL_CSS, safeUrl, BLOCKED_KEYS } from './core.js';
import { tokenizeMind, MindParser, parseExprSource, lvalueRoot, lvaluePath } from './mind.js';
import { CAP_GATE, NEED_NAMES } from './caps.js';

/* ================================================================ 分段
 * 文件 = 可选 @use 行 + 可选 @page 行 + @skin/@body/@mind 段（顺序任意、
 * 可重复出现并按顺序合并 —— 供 @use 拆分引入后拼装），段以 @done 结束。
 *
 * 三后缀体系（分别替身 html / css / js）：
 *   .kvm = 页面（@page + @body，可内嵌 @skin/@mind，或 @use 引入另外两个）
 *   .kvs = 样式文件（内容即 @skin 段体）
 *   .kvl = 逻辑文件（内容即 @mind 段体）
 * ================================================================== */
export function splitSections(source, sourceName = '') {
  const rawLines = source.split(/\r?\n/);
  const out = { uses: [], needs: [], page: null, skin: null, body: null, mind: null };
  let cur = null; // {kind, lines, startLine}
  const closeCur = () => {
    if (!cur) return;
    out[cur.kind] = out[cur.kind] ? out[cur.kind].concat(cur.lines) : cur.lines;
    cur = null;
  };
  for (let i = 0; i < rawLines.length; i++) {
    const ln = i + 1;
    const trimmed = rawLines[i].trim();
    if (cur) {
      if (trimmed === '@done') { closeCur(); continue; }
      cur.lines.push({ text: rawLines[i], ln });
      continue;
    }
    if (!trimmed || trimmed.startsWith('//')) continue;
    const um = trimmed.match(/^@use\s+(\S+)$/);
    if (um) {
      out.uses.push({ name: um[1], line: ln });
      continue;
    }
    if (trimmed.startsWith('@need')) {
      const rest = trimmed.slice(5).trim();
      if (!rest) fail('@need 后面要写能力名，例如 @need store, net', ln, 1, sourceName);
      for (const piece of rest.split(',')) {
        const n = piece.trim();
        if (!n) continue;
        if (!/^[a-z][a-z0-9]*$/.test(n)) fail(`能力名不合法：${JSON.stringify(n)}（小写字母开头）`, ln, 1, sourceName);
        out.needs.push({ name: n, line: ln });
      }
      continue;
    }
    const m = trimmed.match(/^@(page|skin|body|mind|use|need)\b(.*)$/);
    if (!m) fail(`这里应该以 @use / @need / @page / @skin / @body / @mind 开头（或写 // 注释），实际是 ${JSON.stringify(trimmed.slice(0, 24))}`, ln, 1, sourceName);
    const kind = m[1];
    const rest = m[2].trim();
    if (kind === 'use') fail('@use 后面必须紧跟文件名，例如 @use counter.kvs', ln, 1, sourceName);
    if (kind === 'need') fail('@need 后面直接写能力名（逗号分隔），例如 @need store, net', ln, 1, sourceName);
    if (kind === 'page') {
      if (out.page) fail('@page 只能写一次', ln, 1, sourceName);
      out.page = parsePageLine(rest, ln, sourceName);
      continue;
    }
    cur = { kind, lines: [], startLine: ln };
  }
  if (cur) fail(`@${cur.kind} 段没有用 @done 结束`, cur.startLine, 1, sourceName);
  return out;
}

const USE_RE = /^@use\s+(\S+)\s*$/;
const USE_FILE_RE = /^[A-Za-z0-9_-]+\.(kvs|kvl)$/;
const SEC_MARK_RE = /^@(page|skin|body|mind)\b/;

/**
 * 解析 @use 引入（异步：需要读取 .kvs / .kvl 文件）。
 * io.read(name) → 文件内容；或 io.fetch(name) → Response-like。
 * 支持两种文件形态：带段落标记的完整文件、裸段体（无 @ 标记，按后缀补段落）。
 * 支持链式引入（.kvs/.kvl 里也能再 @use）与循环检测。
 * 返回可直接交给 parse() 的合并源码。
 */
export async function resolveUses(source, io = {}, chain = [], depth = 0) {
  const name = io.sourceName || '';
  if (depth > 5) fail(`@use 嵌套超过 5 层（${name}）`, 1, 1, name);

  let read = io.read;
  if (!read && io.fetch) {
    read = async (fname) => {
      const r = await io.fetch(fname);
      if (!r || !r.ok) fail(`@use 引入的 ${fname} 读取失败（${r ? r.status : '无响应'}）`, 1, 1, name);
      return r.text();
    };
  }

  /* 逐行收集 @use（不走 splitSections：裸段体文件没有段落标记） */
  const lines = String(source).split(/\r?\n/);
  const uses = [];
  let hasSection = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (SEC_MARK_RE.test(l)) hasSection = true;
    const m = l.match(USE_RE);
    if (m) uses.push({ file: m[1], line: i + 1 });
  }
  if (!uses.length && hasSection) return source; // 普通页面原样返回
  if (uses.length && !read) fail(`@use 需要 io.read 或 io.fetch 来读取文件（${name}）`, 1, 1, name);

  /* 剥掉 @use 行；裸段体按后缀补段落标记 */
  let out = lines.filter((l) => !USE_RE.test(l)).join('\n');
  if (!hasSection) {
    if (name.endsWith('.kvs')) out = `@skin\n${out}\n@done\n`;
    else if (name.endsWith('.kvl')) out = `@mind\n${out}\n@done\n`;
    else fail(`文件 ${name} 没有任何段落标记（@page/@skin/@body/@mind）`, 1, 1, name);
  }

  /* 逐个读取并递归解析引入文件 */
  for (const u of uses) {
    if (!USE_FILE_RE.test(u.file)) {
      fail(`@use 只能引入 .kvs（样式）或 .kvl（逻辑），收到 ${JSON.stringify(u.file)}`, u.line, 1, name);
    }
    if (chain.includes(u.file)) fail(`@use 循环引入：${[...chain, u.file].join(' → ')}`, u.line, 1, name);
    let raw;
    try {
      raw = await read(u.file);
    } catch (e) {
      if (e instanceof KvmError) throw e;
      fail(`@use 引入的 ${u.file} 读取失败：${(e && e.message) || e}`, u.line, 1, name);
    }
    if (raw == null || raw === '') fail(`@use 引入的 ${u.file} 是空内容`, u.line, 1, name);
    const inner = await resolveUses(String(raw), { ...io, sourceName: u.file }, [...chain, u.file], depth + 1);
    if (!SEC_MARK_RE.test(inner.replace(/^\s+/, ''))) {
      fail(`@use 的 ${u.file} 解析后没有段落标记`, u.line, 1, name);
    }
    out += `\n${inner.replace(/^\s+|\s+$/g, '')}\n`;
  }
  return out;
}

function parsePageLine(rest, ln, sourceName) {
  if (!rest) fail('@page 后面要写页面名，例如 @page counter', ln, 1, sourceName);
  const m = rest.match(/^([A-Za-z_][A-Za-z0-9_-]*)(.*)$/);
  if (!m) fail('@page 页面名不合法', ln, 1, sourceName);
  const name = m[1];
  const tail = m[2].trim();
  let title = null;
  if (tail) {
    const tm = tail.match(/^title=(?:"([^"]*)"|'([^']*)'|(\S+))\s*(\/\/.*)?$/);
    if (!tm) fail(`@page 只支持 title=... 属性，多余内容：${JSON.stringify(tail)}`, ln, 1, sourceName);
    title = tm[1] ?? tm[2] ?? tm[3];
  }
  return { name, title, line: ln };
}

/* ================================================================ @skin
 * 行格式：selector   prop=value  prop=value ...
 * ================================================================== */
export function parseSkin(lines, sourceName = '') {
  const rules = [];
  for (const { text, ln } of lines) {
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith('//')) continue;
    const toks = tokenizeSkinLine(trimmed, ln, sourceName);
    if (!toks.length) continue;
    /* 第一个带 = 的 token 之前的选择器 token 组成后代链；之后全部是属性 */
    const firstProp = toks.findIndex((t) => t.kind === 'prop');
    if (firstProp === 0) fail('样式规则缺少选择器（写在最前面，例如 box pad=12）', ln, 1, sourceName);
    let selToks = firstProp === -1 ? toks : toks.slice(0, firstProp);
    const props = firstProp === -1 ? [] : toks.slice(firstProp);
    if (!props.length) fail('样式规则至少要有一个属性，例如 box pad=12', ln, 1, sourceName);
    for (const p of props) {
      if (p.kind !== 'prop') fail(`属性的值不能带空格（用引号包起来）：${JSON.stringify(p.raw)}`, ln, 1, sourceName);
    }
    /* 修饰词写在选择器最前（自有写法）：hover/focus/active → 伪类；
       wide/narrow → 媒体查询（宽屏 ≥768px / 窄屏 <768px）。可叠加。 */
    let suffix = '';
    let media = '';
    while (selToks.length > 1 && ['hover', 'focus', 'active', 'wide', 'narrow'].includes(selToks[0].raw)) {
      const mod = selToks[0].raw;
      if (mod === 'wide') media = '(min-width: 768px)';
      else if (mod === 'narrow') media = '(max-width: 767px)';
      else suffix += mod === 'hover' ? ':hover' : mod === 'focus' ? ':focus' : ':active';
      selToks = selToks.slice(1);
    }
    const selCss = selToks.map((t) => compileSelector(t.raw, ln, sourceName)).join(' ') + suffix;
    const decls = [];
    for (const { name, value } of props) {
      decls.push({ name, value, css: compileSkinProp(name, value, ln, sourceName) });
    }
    rules.push({ selector: selToks.map((t) => t.raw).join(' '), selCss, decls, media, line: ln });
  }
  return rules;
}

function tokenizeSkinLine(line, ln, sourceName) {
  const toks = [];
  let i = 0;
  const n = line.length;
  while (i < n) {
    while (i < n && /\s/.test(line[i])) i++;
    if (i >= n) break;
    if (line[i] === '/' && line[i + 1] === '/') break; // 行尾注释
    const sl = ln;
    /* 尝试读一个 name=value 属性 token（value 可带引号含空格） */
    let j = i;
    while (j < n && !/\s/.test(line[j]) && line[j] !== '=') j++;
    if (j < n && line[j] === '=') {
      const name = line.slice(i, j);
      j++; // 跳过 =
      let value;
      if (j < n && (line[j] === '"' || line[j] === "'")) {
        const q = line[j]; j++;
        let out = '';
        while (j < n && line[j] !== q) { out += line[j]; j++; }
        if (j >= n) fail(`属性 ${name} 的引号没有闭合`, sl, 1, sourceName);
        j++;
        value = out;
      } else {
        let k = j;
        while (k < n && !/\s/.test(line[k])) k++;
        value = line.slice(j, k);
        j = k;
      }
      if (!value) fail(`属性 ${name} 缺少值`, sl, 1, sourceName);
      if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(name)) fail(`样式属性名不合法：${JSON.stringify(name)}`, sl, 1, sourceName);
      toks.push({ kind: 'prop', name, value });
      i = j;
    } else {
      /* 选择器 token（到空格 / 行尾注释为止） */
      let k = i;
      while (k < n && !/\s/.test(line[k])) {
        if (line[k] === '/' && line[k + 1] === '/') break;
        k++;
      }
      const raw = line.slice(i, k);
      if (!raw) { i = k + 1; continue; }
      toks.push({ kind: 'sel', raw });
      i = k;
    }
  }
  return toks;
}

/** 编译单段选择器：tag / .cls / #id / tag.cls / .a.b —— tag 必须在最前。 */
function compileSelector(raw, ln, sourceName) {
  if (!raw) fail('选择器为空', ln, 1, sourceName);
  let idPart = '';
  let body = raw;
  const h = raw.indexOf('#');
  if (h >= 0) {
    const rest = raw.slice(h + 1);
    const m = rest.match(/^[A-Za-z_][A-Za-z0-9_-]*/);
    if (!m) fail(`id 选择器不合法：#${rest.slice(0, 8)}`, ln, 1, sourceName);
    idPart = m[0];
    body = raw.slice(0, h) + rest.slice(m[0].length);
    if (body.includes('#')) fail('一个选择器只能写一个 #id', ln, 1, sourceName);
  }
  if (!body && !idPart) fail(`选择器不合法：${JSON.stringify(raw)}`, ln, 1, sourceName);
  let out = '';
  if (body) {
    const dot = body.indexOf('.');
    const tagPart = dot >= 0 ? body.slice(0, dot) : body;
    const clsPart = dot >= 0 ? body.slice(dot) : '';
    if (tagPart) {
      if (!TAGS[tagPart]) {
        if (NATIVE_TAG_HINT.has(tagPart)) fail(`不认原生标签 ${JSON.stringify(tagPart)} —— KVM_LC 只认自有标签（box/row/txt/btn…）`, ln, 1, sourceName);
        fail(`未知标签 ${JSON.stringify(tagPart)}`, ln, 1, sourceName);
      }
      out = `.${TAGS[tagPart].cls}`;
    }
    if (clsPart) {
      for (const seg of clsPart.slice(1).split('.')) {
        if (!seg) fail(`选择器段不合法：${JSON.stringify(raw)}`, ln, 1, sourceName);
        if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(seg)) fail(`类名不合法：${JSON.stringify(seg)}`, ln, 1, sourceName);
        out += `.${seg}`;
      }
    }
  }
  if (idPart) out += `#${idPart}`;
  if (!out) fail(`选择器不合法：${JSON.stringify(raw)}`, ln, 1, sourceName);
  return out;
}

function compileSkinProp(name, value, ln, sourceName) {
  const meta = SKIN_PROPS[name];
  if (!meta) {
    fail(`未知样式属性 ${JSON.stringify(name)}（可用：${Object.keys(SKIN_PROPS).join(' ')}）`, ln, 1, sourceName);
  }
  let cssValue = value;
  if (meta.special === 'flow') {
    if (value === 'row' || value === 'col') cssValue = value === 'row' ? 'row' : 'column';
    else if (value === 'column') cssValue = 'column';
    else fail(`flow 只接受 row / col，实际是 ${JSON.stringify(value)}`, ln, 1, sourceName);
  } else if (meta.special === 'border') {
    if (/^-?\d+(\.\d+)?$/.test(value)) cssValue = `${value}px solid currentColor`;
  } else if (meta.special === 'rotate') {
    if (/^-?\d+(\.\d+)?$/.test(value)) cssValue = `rotate(${value}deg)`;
    else if (value.includes('rotate(')) cssValue = value;
    else fail(`rotate 接受角度数字，例如 rotate=12，实际是 ${JSON.stringify(value)}`, ln, 1, sourceName);
  } else if (meta.special === 'pos') {
    const map = { '1': 'absolute', 'true': 'absolute', abs: 'absolute', absolute: 'absolute',
      rel: 'relative', relative: 'relative', fixed: 'fixed', sticky: 'sticky', static: 'static' };
    if (map[value]) cssValue = map[value];
    else fail(`pos 只接受 1/abs/rel/fixed/sticky/static，实际是 ${JSON.stringify(value)}`, ln, 1, sourceName);
  } else if (meta.special === 'blur') {
    if (/^-?\d+(\.\d+)?$/.test(value)) cssValue = `blur(${value}px)`;
    else if (value.includes('blur(')) cssValue = value;
    else fail(`blur 接受像素数字，例如 blur=4，实际是 ${JSON.stringify(value)}`, ln, 1, sourceName);
  } else if (meta.special === 'trans') {
    cssValue = value === 'none' ? 'none' : `all ${value}`;
  } else if (meta.special === 'cols') {
    if (/^\d+$/.test(value)) cssValue = `repeat(${value}, minmax(0, 1fr))`;
    else cssValue = value;
  } else if (meta.special === 'bgimg') {
    const u = safeUrl(value, 'src');
    if (!u) fail(`bgimg 只允许 http/https/data:image 地址，实际是 ${JSON.stringify(value.slice(0, 40))}`, ln, 1, sourceName);
    cssValue = `url("${u.replace(/"/g, '')}")`;
  } else if (meta.special === 'anim') {
    const presets = ['fadein', 'slidein', 'slideup', 'pulse', 'bounce', 'spin', 'shake', 'pop', 'zoom'];
    if (presets.includes(value)) cssValue = `kvm-${value}`;
    else fail(`anim 只接受预设：${presets.join(' / ')}，实际是 ${JSON.stringify(value)}`, ln, 1, sourceName);
  } else if (meta.special === 'dur') {
    if (/^\d+(\.\d+)?$/.test(value)) cssValue = `${value}ms`;
    else if (/^\d+(\.\d+)?(ms|s)$/.test(value)) cssValue = value;
    else fail(`时间值接受纯数字（毫秒）或带 ms/s 单位，实际是 ${JSON.stringify(value)}`, ln, 1, sourceName);
  } else if (meta.unit === 'px') {
    if (/^-?\d+(\.\d+)?$/.test(value)) cssValue = `${value}px`;
    /* 带单位的原样通过：width=50%、size=1.5rem 都合法 */
  }
  /* 注入防护：样式值禁止 ; { } < > 与换行（url() 数据地址放行 ; < >，但 { } 换行仍禁） */
  const isUrl = cssValue.startsWith('url(');
  if (/[\r\n]/.test(cssValue) || cssValue.includes('{') || cssValue.includes('}')
      || (!isUrl && /[;<>]/.test(cssValue))) {
    fail(`样式值含非法字符（禁止 ; { } < > 与换行）：${JSON.stringify(String(value).slice(0, 40))}`, ln, 1, sourceName);
  }
  return `${meta.css}:${cssValue}`;
}

/* ================================================================ @body
 * 缩进树；行 = 标签/指令 + 属性 + 文本；块由缩进结束。
 * ================================================================== */
export function parseBody(lines, sourceName = '') {
  const items = [];
  for (const { text, ln } of lines) {
    if (!text.trim() || text.trim().startsWith('//')) continue;
    if (/\t/.test(text.match(/^\s*/)[0])) fail('请使用空格缩进（不支持 Tab）', ln, 1, sourceName);
    items.push({ indent: (text.match(/^ */)[0]).length, text: text.trim(), raw: text, ln });
  }
  if (!items.length) return { kind: 'block', children: [], line: 1 };

  const rootIndent = items[0].indent;
  const stack = [{ indent: -1, node: { kind: 'block', children: [], line: items[0].ln } }];
  let lastWhen = null; // 最近打开的 when（供 else 挂靠）

  for (const it of items) {
    while (stack.length > 1 && stack[stack.length - 1].indent >= it.indent) {
      stack.pop();
      if (stack[stack.length - 1].indent < it.indent) break;
    }
    const parent = stack[stack.length - 1].node;
    const node = parseBodyLine(it, sourceName);
    if (node.kind === 'else') {
      /* else 挂到同缩进的 when 上 */
      const sib = parent.children;
      const w = sib.length ? sib[sib.length - 1] : null;
      if (!w || w.kind !== 'when' || w.else || w.indent !== it.indent) {
        fail('else 必须紧跟在同层的 when 后面', it.ln, 1, sourceName);
      }
      w.else = { kind: 'block', children: [], line: it.ln };
      w.elseIndent = it.indent;
      stack.push({ indent: it.indent, node: w.else, isElse: true });
      lastWhen = null;
      continue;
    }
    if (stack.length === 1 && it.indent !== rootIndent) {
      fail('顶层缩进不一致', it.ln, 1, sourceName);
    }
    node.indent = it.indent;
    parent.children.push(node);
    if (node.kind !== 'block') stack.push({ indent: it.indent, node: node.kind === 'when' || node.kind === 'for' ? node.then : node });
    if (node.kind === 'when') { node.thenIndent = it.indent; lastWhen = node; }
    else if (node.kind !== 'else') lastWhen = null;
    void lastWhen;
  }
  const root = stack[0].node;
  validateBodyTree(root, sourceName);
  return root;
}

/** 结构树整体校验（子节点是后挂上去的，所以统一在建树后走一遍）。 */
function validateBodyTree(node, sourceName, depth = 0) {
  if (depth > 500) fail('结构嵌套过深（超过 500 层）', node.line || 1, 1, sourceName);
  if (node.kind === 'el') {
    const meta = TAGS[node.tag];
    if (meta.void && node.children.length) fail(`${node.tag} 是空元素，不能有子节点`, node.line, 1, sourceName);
    if (node.text.length && node.children.length) fail('一个元素要么写文本，要么写子节点，不能同时写', node.line, 1, sourceName);
    /* on:key 必须配静态 key="按键名" */
    const keyEv = node.attrs.find((a) => a.kind === 'on' && a.ev === 'key');
    if (keyEv) {
      const keyAttr = node.attrs.find((a) => a.name === 'key');
      if (!keyAttr) fail('on:key 需要配 key="按键名"（如 key="Escape"、key="s"）', node.line, 1, sourceName);
      if (keyAttr.kind !== 'static') fail('key= 只接受静态值（不能用 {{ }}）', node.line, 1, sourceName);
    }
    for (const c of node.children) validateBodyTree(c, sourceName, depth + 1);
    return;
  }
  if (node.kind === 'when') {
    validateBodyTree(node.then, sourceName, depth + 1);
    if (node.else) validateBodyTree(node.else, sourceName, depth + 1);
    return;
  }
  if (node.kind === 'for') {
    validateBodyTree(node.then, sourceName, depth + 1);
    return;
  }
  if (node.kind === 'block') {
    for (const c of node.children) validateBodyTree(c, sourceName, depth + 1);
  }
}

function parseBodyLine(it, sourceName) {
  const { text, ln } = it;
  const toks = tokenizeBodyLine(text, ln, sourceName);
  if (!toks.length) fail('空的结构行', ln, 1, sourceName);
  const head = toks[0];
  if (head.kind !== 'word') fail('行首必须是标签名或 when/for/else', ln, 1, sourceName);
  const rest = toks.slice(1);

  if (head.value === 'when') {
    if (!rest.length) fail('when 后面要写条件', ln, 1, sourceName);
    const src = rest.map((t) => t.raw).join(' ');
    const test = parseExprSource(src, ln, 1, sourceName);
    return { kind: 'when', test, then: { kind: 'block', children: [], line: ln }, else: null, line: ln };
  }
  if (head.value === 'for') {
    const src = rest.map((t) => t.raw).join(' ');
    const m = src.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(?:,\s*([A-Za-z_][A-Za-z0-9_]*))?\s+in\s+([\s\S]+)$/);
    if (!m) fail('for 写法：for item in 表达式  或  for item, i in 表达式', ln, 1, sourceName);
    const iter = parseExprSource(m[3], ln, 1, sourceName);
    return { kind: 'for', varName: m[1], idxName: m[2] || null, iter, then: { kind: 'block', children: [], line: ln }, line: ln };
  }
  if (head.value === 'else') {
    if (rest.length) fail('else 后面不能写内容', ln, 1, sourceName);
    return { kind: 'else', line: ln };
  }
  /* 元素行 */
  const tag = head.value;
  if (tag === 'stage') fail('stage 由虚拟机自动注入，页面里不要手写', ln, 1, sourceName);
  if (!TAGS[tag]) {
    if (NATIVE_TAG_HINT.has(tag)) fail(`不认原生标签 ${JSON.stringify(tag)} —— KVM_LC 页面里只能用自有标签（box/row/col/txt/title/btn/field/check/area/img/link/list/item）`, ln, 1, sourceName);
    fail(`未知标签 ${JSON.stringify(tag)}（可用：${Object.keys(TAGS).join(' ')}）`, ln, 1, sourceName);
  }
  const attrs = [];
  const textToks = [];
  for (const t of rest) {
    if (t.kind === 'attr') attrs.push(parseBodyAttr(t, tag, ln, sourceName));
    else textToks.push(t);
  }
  const textParts = [];
  for (const t of textToks) {
    if (t.kind === 'text') textParts.push(...splitInterp(t.value, ln, sourceName));
    else if (t.kind === 'interp') textParts.push({ expr: t.expr });
    else if (t.kind === 'word') textParts.push({ lit: t.raw }); // 裸词 = 字面文本
  }
  const node = { kind: 'el', tag, attrs, text: textParts, children: [], line: ln };
  if (TAGS[tag].void && textParts.length) fail(`${tag} 是空元素，不能带文本`, ln, 1, sourceName);
  return node;
}

function parseBodyAttr(t, tag, ln, sourceName) {
  const eq = t.raw.indexOf('=');
  const name = t.raw.slice(0, eq);
  let value = t.raw.slice(eq + 1);
  if (!/^[A-Za-z][A-Za-z0-9_]*(:[A-Za-z][A-Za-z0-9_]*)*$/.test(name)) {
    fail(`属性名不合法：${JSON.stringify(name)}`, ln, 1, sourceName);
  }
  if (name.startsWith('on:')) {
    const ev = name.slice(3);
    if (!EVENTS[ev]) fail(`未知事件 on:${ev}（可用：${Object.keys(EVENTS).map((e) => 'on:' + e).join(' ')}）`, ln, 1, sourceName);
    const isQuoted = /^["']/.test(value);
    let src = value;
    if (isQuoted) {
      src = value.slice(1, -1);
      if (value.slice(-1) !== value[0]) fail(`属性 ${name} 引号没有闭合`, ln, 1, sourceName);
    }
    if (!src) fail(`${name} 后面要写调用，例如 ${name}=inc 或 ${name}=add(2)`, ln, 1, sourceName);
    const ast = parseExprSource(src, ln, 1, sourceName);
    let call = ast;
    if (ast.k === 'ident') call = { k: 'call', name: ast.name, args: [], line: ast.line };
    if (call.k !== 'call') fail(`${name} 的值必须是函数调用（如 inc 或 add(2)）`, ln, 1, sourceName);
    return { name, kind: 'on', ev, call, line: ln };
  }
  if (name === 'bind') {
    if (!['field', 'area', 'check'].includes(tag)) fail('bind 只能用在 field / area / check 上', ln, 1, sourceName);
    if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(value)) fail('bind 后面只写状态名，例如 bind=draft', ln, 1, sourceName);
    return { name, kind: 'bind', state: value, line: ln };
  }
  if (name === 'show') {
    const src = /^["']/.test(value) ? value.slice(1, -1) : value;
    const ast = parseExprSource(src, ln, 1, sourceName);
    return { name, kind: 'show', test: ast, line: ln };
  }
  /* 结构属性：id cls src href alt hint lvl type —— 值可含 {{ }} 插值 */
  const STRUCT = new Set(['id', 'cls', 'src', 'href', 'alt', 'hint', 'lvl', 'type',
    'head', 'tip', 'off', 'lock', 'min', 'max', 'step', 'lines', 'new', 'auto', 'mute',
    'key', 'w', 'h', 'loop', 'drag']);
  if (!STRUCT.has(name)) {
    fail(`未知属性 ${JSON.stringify(name)}（可用：${[...STRUCT].join(' ')} bind show ${Object.keys(EVENTS).map((e) => 'on:' + e).join(' ')}）`, ln, 1, sourceName);
  }
  if (name === 'lvl') {
    if (!/^[1-6]$/.test(value)) fail('lvl 只接受 1-6（标题级别）', ln, 1, sourceName);
    return { name, kind: 'static', value, line: ln };
  }
  if (name === 'type') {
    const types = ['text', 'password', 'number', 'email', 'search', 'date', 'time',
      'color', 'range', 'tel', 'url', 'month', 'week', 'datetime-local'];
    if (!types.includes(value)) {
      fail(`field 的 type 只接受 ${types.join('/')}`, ln, 1, sourceName);
    }
    return { name, kind: 'static', value, line: ln };
  }
  if (name === 'head') {
    if (tag !== 'tcell') fail('head 只能用在 tcell 上（表头单元格）', ln, 1, sourceName);
    if (value.includes('{{')) fail('head 必须是静态值（head=1）', ln, 1, sourceName);
    return { name, kind: 'static', value, line: ln };
  }
  if (name === 'new' && !value.includes('{{')) {
    if (!['1', '0', 'true', 'false'].includes(value)) {
      fail('new 只接受 1/0（1 = 新窗口打开并自动加 noopener）', ln, 1, sourceName);
    }
    return { name, kind: 'static', value: (value === '1' || value === 'true') ? '1' : '', line: ln };
  }
  if (name === 'cls' && /^["']/.test(value) && value.slice(-1) !== value[0]) {
    fail('cls 引号没有闭合', ln, 1, sourceName);
  }
  const unquoted = /^["']/.test(value) ? value.slice(1, -1) : value;
  if (unquoted.includes('{{')) {
    return { name, kind: 'dyn', parts: splitInterp(unquoted, ln, sourceName), line: ln };
  }
  if ((name === 'href' || name === 'src') && unquoted.trim() && !safeUrl(unquoted, name)) {
    fail(`${name} 只允许白名单协议（href: http/https/mailto；src: http/https/data:image），收到 ${JSON.stringify(unquoted.slice(0, 40))}`, ln, 1, sourceName);
  }
  return { name, kind: 'static', value: unquoted, line: ln };
}

function tokenizeBodyLine(text, ln, sourceName) {
  const toks = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    while (i < n && /\s/.test(text[i])) i++;
    if (i >= n) break;
    if (text[i] === '/' && text[i + 1] === '/') break;
    const sl = ln;
    if (text[i] === '"') {
      let j = i + 1, out = '';
      while (j < n && text[j] !== '"') {
        if (text[j] === '\\' && j + 1 < n) { out += text[j + 1] === 'n' ? '\n' : text[j + 1]; j += 2; continue; }
        out += text[j]; j++;
      }
      if (j >= n) fail('文本引号没有闭合', sl, 1, sourceName);
      toks.push({ kind: 'text', value: out, raw: text.slice(i, j + 1) });
      i = j + 1;
      continue;
    }
    if (text[i] === '{' && text[i + 1] === '{') {
      const end = text.indexOf('}}', i + 2);
      if (end < 0) fail('{{ 插值没有用 }} 闭合', sl, 1, sourceName);
      const src = text.slice(i + 2, end).trim();
      const ast = parseExprSource(src, sl, 1, sourceName);
      toks.push({ kind: 'interp', expr: ast, raw: text.slice(i, end + 2) });
      i = end + 2;
      continue;
    }
    /* 单词（可能是 attr：name=value，value 可带引号） */
    let j = i;
    while (j < n && !/\s/.test(text[j])) {
      if (text[j] === '=' && j > i) break;
      if (text[j] === '"' && j > i && text[j - 1] === '=') break;
      j++;
    }
    if (j < n && text[j] === '=') {
      /* attr：继续读 value（可带引号含空格） */
      let k = j + 1;
      if (k < n && (text[k] === '"' || text[k] === "'")) {
        const q = text[k]; k++;
        while (k < n && text[k] !== q) k++;
        if (k >= n) fail('属性值引号没有闭合', sl, 1, sourceName);
        k++;
      } else {
        while (k < n && !/\s/.test(text[k])) k++;
      }
      toks.push({ kind: 'attr', raw: text.slice(i, k) });
      i = k;
      continue;
    }
    /* 裸词 = 文本 */
    let k = i;
    while (k < n && !/\s/.test(text[k])) k++;
    const word = text.slice(i, k);
    if (word === 'in' || /^[0-9]/.test(word)) toks.push({ kind: 'text', value: word, raw: word });
    else toks.push({ kind: 'word', value: word, raw: word });
    i = k;
  }
  return toks;
}

/** 把含 {{ }} 的字符串切成 {lit} / {expr} 部件 */
function splitInterp(str, ln, sourceName) {
  const parts = [];
  const re = /\{\{([\s\S]*?)\}\}/g;
  let last = 0, m;
  while ((m = re.exec(str))) {
    if (m.index > last) parts.push({ lit: str.slice(last, m.index) });
    const src = m[1].trim();
    if (!src) fail('{{ }} 里不能为空', ln, 1, sourceName);
    parts.push({ expr: parseExprSource(src, ln, 1, sourceName) });
    last = m.index + m[0].length;
  }
  if (last < str.length) parts.push({ lit: str.slice(last) });
  return parts;
}

/* ============================================================ 整体编译 */
export function parse(source, sourceName = '') {
  const secs = splitSections(source, sourceName);
  if (secs.uses.length) {
    fail(
      `@use 还没有解析 —— 请先 await KVM.resolveUses(source, { fetch })（boot / kvmc / build 已内置）`,
      secs.uses[0].line, 1, sourceName,
    );
  }
  const needs = new Set();
  for (const nd of secs.needs) {
    if (!NEED_NAMES.includes(nd.name)) {
      fail(`未知能力 ${JSON.stringify(nd.name)}（可用：${NEED_NAMES.join(', ')}）`, nd.line, 1, sourceName);
    }
    needs.add(nd.name);
  }
  const page = secs.page || { name: 'page', title: null, line: 1 };
  const skin = secs.skin ? parseSkin(secs.skin, sourceName) : [];
  const body = secs.body ? parseBody(secs.body, sourceName) : { kind: 'block', children: [], line: 1 };
  let mind = [];
  if (secs.mind) {
    const src = secs.mind.map((l) => l.text).join('\n');
    const baseLine = secs.mind.length ? secs.mind[0].ln : 1;
    const toks = tokenizeMind(src, sourceName);
    const p = new MindParser(toks, sourceName);
    mind = p.program().map((s) => shiftLine(s, baseLine - 1));
    void baseLine;
  }
  const prog = {
    page, skin, body, mind, needs,
    states: [], fns: [],
    css: compileSkinRules(skin, sourceName),
    sourceName,
  };
  indexMind(prog, sourceName);
  checkBody(prog, sourceName);
  /* @mind 语句级静态检查（能力门 / 未定义名字 / 结构约束都在这里卡） */
  {
    const errs = [];
    checkStmts(prog.mind, new Set(), prog, errs, sourceName, false);
    if (errs.length) {
      const e = errs[0];
      fail(e.msg, e.line, e.col, e.sourceName || sourceName);
    }
  }
  return prog;
}

function shiftLine(node, delta) {
  if (!delta || typeof node !== 'object') return node;
  if (Array.isArray(node)) { for (const x of node) shiftLine(x, delta); return node; }
  if (typeof node.line === 'number') node.line += delta;
  for (const k of Object.keys(node)) {
    if (k === 'line') continue;
    const v = node[k];
    if (v && typeof v === 'object') shiftLine(v, delta);
  }
  return node;
}

export function compileSkinRules(rules, sourceName = '') {
  void sourceName;
  const out = [KERNEL_CSS];
  for (const r of rules) {
    const body = `${r.selCss}{${r.decls.map((d) => d.css).join(';')}}`;
    out.push(r.media ? `@media ${r.media}{${body}}` : body);
  }
  return out.join('\n');
}

/** 收集 state / fn 声明，检查重复。 */
function indexMind(prog, sourceName) {
  const states = new Set();
  const fns = new Set();
  const walk = (stmts) => {
    for (const s of stmts) {
      if (s.k === 'state') {
        if (states.has(s.name)) fail(`状态 ${s.name} 重复声明`, s.line, 1, sourceName);
        if (fns.has(s.name)) fail(`${s.name} 已经是函数名`, s.line, 1, sourceName);
        states.add(s.name);
        prog.states.push({ name: s.name, init: s.init, line: s.line });
      } else if (s.k === 'fn') {
        if (fns.has(s.name)) fail(`函数 ${s.name} 重复声明`, s.line, 1, sourceName);
        if (states.has(s.name)) fail(`${s.name} 已经是状态名`, s.line, 1, sourceName);
        fns.add(s.name);
        prog.fns.push({ name: s.name, params: s.params, body: s.body, line: s.line });
      } else if (s.k === 'if') {
        walk(s.then); if (s.alt) walk(s.alt);
      } else if (s.k === 'for') {
        walk(s.body);
      }
    }
  };
  walk(prog.mind);
  prog.stateSet = states;
  prog.fnSet = fns;
}

/* 表达式名字检查：locals（参数/let/循环变量）→ fn → state → 内建 */
const BUILTINS = new Set([
  'log', 'len', 'str', 'num', 'upper', 'lower', 'trim', 'join',
  'push', 'remove', 'has', 'keys', 'values',
  'now', 'min', 'max', 'abs', 'floor', 'ceil', 'round',
  'range', 'title', 'toast', 'goto',
  /* v0.4 表达力扩容：字符串 / 数组 / 算法 / 时间 / 类型 */
  'split', 'replace', 'at', 'startsWith', 'endsWith', 'includes', 'repeat',
  'slice', 'concat', 'idxOf', 'first', 'last', 'rev', 'sortBy', 'sum',
  'map', 'filter', 'clamp', 'type', 'encode', 'decode', 'fixed',
  'stats', /* 隔离审计：页面可自查本页的虚拟机记账 */
  'hotkey', 'mouseX', 'mouseY', /* 快捷键与指针坐标（虚拟机登记/跟踪） */
  'dropped', /* 拖放置换：最近一次 on:drop 收到的载荷 */
  'boardClr', 'boardPen', 'boardLine', 'boardBox', 'boardFill', 'boardDot',
  'boardTxt', 'boardX', 'boardY', /* 画板绘图（原生 canvas 的虚拟机通道） */
  'sqrt', 'pow', 'rand', 'day', 'clock', 'weekday',
  /* 能力层函数（必须 @need 声明，见 CAP_GATE） */
  'save', 'load', 'drop', 'storeKeys',
  'httpGet', 'httpPost',
  'clipWrite', 'clipRead',
  'notify', 'shake', 'geo',
  'fullOn', 'fullOff', 'share', 'saveFile', 'printPage',
  'vw', 'vh', 'toTop', 'lang', 'online', 'platform',
  'beep', 'sockOpen', 'sockSend', 'sockClose',
]);

export function isBuiltin(name) { return BUILTINS.has(name); }

/* 高阶内建：参数位允许直接写函数名（map(xs, double) / sortBy(xs, neg)） */
export const HIGHER_ORDER = new Set(['map', 'filter', 'sortBy']);

function checkExpr(ast, scope, prog, errs, sourceName, line) {
  const walk = (e, sc) => {
    switch (e.k) {
      case 'ident':
        if (sc.has(e.name)) return;
        if (prog.fnSet.has(e.name)) {
          errs.push({ line: e.line || line, col: 1, msg: `函数 ${e.name} 不能当值使用`, sourceName });
          return;
        }
        if (prog.stateSet.has(e.name)) return;
        if (BUILTINS.has(e.name)) {
          errs.push({ line: e.line || line, col: 1, msg: `内建函数 ${e.name} 不能当值使用`, sourceName });
          return;
        }
        errs.push({ line: e.line || line, col: 1, msg: `未定义的名字 ${e.name}`, sourceName });
        return;
      case 'call': {
        const isUserFn = prog.fnSet.has(e.name);
        const capNeed = CAP_GATE[e.name];
        if (capNeed && !isUserFn && !(prog.needs && prog.needs.has(capNeed))) {
          errs.push({ line: e.line || line, col: 1, msg: `调用 ${e.name}() 需要在文件头声明 @need ${capNeed}`, sourceName });
        }
        const inFn = isUserFn || BUILTINS.has(e.name) || sc.has(e.name);
        if (!inFn) errs.push({ line: e.line || line, col: 1, msg: `未定义的函数 ${e.name}()`, sourceName });
        else if (sc.has(e.name)) errs.push({ line: e.line || line, col: 1, msg: `${e.name} 是变量，不能当函数调用`, sourceName });
        for (const a of e.args) {
          /* 能力回调参数、高阶内建（map/filter/sortBy）、hotkey 允许直接写函数名 */
          if (a.k === 'ident' && prog.fnSet.has(a.name)
              && ((capNeed && !isUserFn) || HIGHER_ORDER.has(e.name) || e.name === 'hotkey')) continue;
          walk(a, sc);
        }
        return;
      }
      case 'bin': walk(e.l, sc); walk(e.r, sc); return;
      case 'un': walk(e.x, sc); return;
      case 'mem':
        if (BLOCKED_KEYS.has(e.key)) {
          errs.push({ line: e.line || line, col: 1, msg: `禁止访问原型链属性 ${JSON.stringify(e.key)}`, sourceName });
          return;
        }
        walk(e.obj, sc); return;
      case 'idx':
        if (e.idx.k === 'str' && BLOCKED_KEYS.has(e.idx.v)) {
          errs.push({ line: e.line || line, col: 1, msg: `禁止访问原型链属性 ${JSON.stringify(e.idx.v)}`, sourceName });
        }
        walk(e.obj, sc); walk(e.idx, sc); return;
      case 'arr': for (const x of e.items) walk(x, sc); return;
      case 'obj':
        for (const [k, v] of e.pairs) {
          if (BLOCKED_KEYS.has(k)) {
            errs.push({ line: e.line || line, col: 1, msg: `对象字面量禁止写 ${JSON.stringify(k)}（原型链保护）`, sourceName });
          }
          walk(v, sc);
        }
        return;
      default: return;
    }
  };
  walk(ast, scope);
}

function checkStmts(stmts, scope, prog, errs, sourceName, inFn, inLoop = false) {
  for (const s of stmts) {
    switch (s.k) {
      case 'state':
        if (inFn) errs.push({ line: s.line, col: 1, msg: 'state 只能写在 @mind 顶层', sourceName });
        checkExpr(s.init, scope, prog, errs, sourceName, s.line);
        break;
      case 'let':
        if (!inFn) errs.push({ line: s.line, col: 1, msg: 'let 只能写在 fn / if / for 里面', sourceName });
        checkExpr(s.init, scope, prog, errs, sourceName, s.line);
        scope.add(s.name);
        break;
      case 'fn':
        if (inFn) errs.push({ line: s.line, col: 1, msg: 'fn 不能嵌套声明', sourceName });
        {
        const inner = new Set(scope);
        for (const p of s.params) {
          if (inner.has(p)) errs.push({ line: s.line, col: 1, msg: `参数 ${p} 重复`, sourceName });
          inner.add(p);
        }
        checkStmts(s.body, inner, prog, errs, sourceName, true);
        break;
      }
      case 'if':
        checkExpr(s.test, scope, prog, errs, sourceName, s.line);
        checkStmts(s.then, new Set(scope), prog, errs, sourceName, inFn, inLoop);
        if (s.alt) checkStmts(s.alt, new Set(scope), prog, errs, sourceName, inFn, inLoop);
        break;
      case 'for': {
        checkExpr(s.iter, scope, prog, errs, sourceName, s.line);
        const inner = new Set(scope);
        inner.add(s.varName);
        if (s.idxName) inner.add(s.idxName);
        checkStmts(s.body, inner, prog, errs, sourceName, inFn, true);
        break;
      }
      case 'while':
        checkExpr(s.test, scope, prog, errs, sourceName, s.line);
        checkStmts(s.body, new Set(scope), prog, errs, sourceName, inFn, true);
        break;
      case 'break':
      case 'continue':
        if (!inLoop) errs.push({ line: s.line, col: 1, msg: `${s.k === 'break' ? 'break' : 'continue'} 只能写在 for / while 里面`, sourceName });
        break;
      case 'after':
      case 'every':
        checkExpr(s.ms, scope, prog, errs, sourceName, s.line);
        checkStmts(s.body, new Set(scope), prog, errs, sourceName, inFn, false);
        break;
      case 'return':
        if (!inFn) errs.push({ line: s.line, col: 1, msg: 'return 只能写在 fn 里面', sourceName });
        if (s.value) checkExpr(s.value, scope, prog, errs, sourceName, s.line);
        break;
      case 'assign': {
        const root = lvalueRoot(s.target);
        const isLocal = scope.has(root);
        if (!isLocal && !prog.stateSet.has(root)) {
          errs.push({ line: s.line, col: 1, msg: `只能给状态或局部变量赋值：${root}`, sourceName });
        }
        if (isLocal && prog.stateSet.has(root)) {
          /* 局部遮蔽状态：允许，但提示？保持静默 */
        }
        checkExpr(s.value, scope, prog, errs, sourceName, s.line);
        /* 目标路径上的下标表达式也要查 */
        const path = lvaluePath(s.target);
        for (const p of path) {
          if (typeof p === 'string' && BLOCKED_KEYS.has(p)) {
            errs.push({ line: s.line, col: 1, msg: `禁止写原型链属性 ${JSON.stringify(p)}`, sourceName });
          }
          if (p && typeof p === 'object') checkExpr(p, scope, prog, errs, sourceName, s.line);
        }
        break;
      }
      case 'expr':
        checkExpr(s.expr, scope, prog, errs, sourceName, s.line);
        break;
      default:
        errs.push({ line: s.line || 0, col: 1, msg: `未知语句 ${s.k}`, sourceName });
    }
  }
}

/** 检查 @body 里用到的名字（绑定、事件、when/for）。 */
function checkBody(prog, sourceName) {
  const errs = [];
  const base = new Set();
  const walk = (node, scope) => {
    if (node.kind === 'block') { for (const c of node.children) walk(c, scope); return; }
    if (node.kind === 'when') {
      checkExpr(node.test, scope, prog, errs, sourceName, node.line);
      walk(node.then, new Set(scope));
      if (node.else) walk(node.else, new Set(scope));
      return;
    }
    if (node.kind === 'for') {
      checkExpr(node.iter, scope, prog, errs, sourceName, node.line);
      const inner = new Set(scope);
      inner.add(node.varName);
      if (node.idxName) inner.add(node.idxName);
      walk(node.then, inner);
      return;
    }
    if (node.kind === 'el') {
      for (const t of node.text) if (t.expr) checkExpr(t.expr, scope, prog, errs, sourceName, node.line);
      for (const a of node.attrs) {
        if (a.kind === 'on') checkExpr(a.call, scope, prog, errs, sourceName, a.line);
        else if (a.kind === 'show') checkExpr(a.test, scope, prog, errs, sourceName, a.line);
        else if (a.kind === 'dyn') for (const p of a.parts) if (p.expr) checkExpr(p.expr, scope, prog, errs, sourceName, a.line);
        else if (a.kind === 'bind') {
          if (!prog.stateSet.has(a.state)) errs.push({ line: a.line, col: 1, msg: `bind 指向的状态 ${a.state} 不存在`, sourceName });
        }
      }
      for (const c of node.children) walk(c, scope);
      return;
    }
  };
  walk(prog.body, base);
  if (errs.length) {
    const e = errs[0];
    fail(e.msg, e.line, e.col, e.sourceName || sourceName);
  }
}

/** 语法检查（不抛异常，返回报告）。 */
export function verify(source, sourceName = '') {
  try {
    parse(source, sourceName);
    return { ok: true, errors: [] };
  } catch (err) {
    if (err instanceof KvmError) return { ok: false, errors: [{ line: err.line, col: err.col, msg: err.msg }] };
    return { ok: false, errors: [{ line: 0, col: 0, msg: String(err && err.message || err) }] };
  }
}

