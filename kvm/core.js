/* =====================================================================
 * KVM_LC · 核心层：错误、词表、内核样式、故障内核
 * 从内核单文件按层拆出；公共 API 统一经 kvm.js 门面导出。
 * ================================================================== */
/* =====================================================================
 * KVM_LC —— 网页虚拟机 kvm 的内核（编译器 + 运行时 + 渲染器 + 翻译器）
 * ---------------------------------------------------------------------
 * 仓库政策：
 *   - 一切“网页”只允许 .kvm 后缀（结构 / 样式 / 逻辑合一）；
 *   - 仓库里不存在 .html / .css 页面文件；.js 只有本内核（虚拟机本体）；
 *   - 浏览器只认原生 html/css/js —— 由本虚拟机在运行期把 .kvm 翻译成
 *     原生 DOM / CSSOM / 事件行为；也可以用 KVM.translate() 导出原生三元组。
 *
 * 管线：
 *   .kvm 源码 → 分段(@page/@skin/@body/@mind) → 词法 → 语法 → IR
 *        ├─ 运行期：kvm 解释器 + 自研渲染器 → 原生 DOM / 样式表 / 监听器
 *        └─ 导出  ：KVM.translate() → { html, css, js } 原生产物
 * ===================================================================== */

export const VERSION = '0.2.0';

/* 属性别名：自有属性词 → 原生属性名（渲染与导出共用） */
export const ATTR_ALIAS = {
  off: 'disabled', lock: 'readonly',
  tip: 'title', lines: 'rows', auto: 'autoplay', mute: 'muted',
  w: 'width', h: 'height', /* board/vid 的像素尺寸属性 */
};
/* 布尔属性：真值 = 写入（空串），假值 = 移除 */
export const BOOL_ATTRS = new Set(['off', 'new']);

/* 原型链保护：这三个键在 读/写/字面量/赋值路径 上一律拒绝（防原型污染与逃逸） */
export const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/* DOM 元素总量上限：写烂的页面也别想把浏览器拖垮 */
export const MAX_NODES = 20000;

/* —— 资源配额（隔离护栏：再烂的页面也冲不破这些上限） —— */
export const MAX_STR = 1000000;    // 单个字符串上限（防 s=s+s 膨胀炸弹）
export const MAX_ARR = 100000;     // 单个数组上限
export const MAX_TIMERS = 1000;    // 同页定时器上限

/* ------------------------------------------------------------------ 错误 */
export class KvmError extends Error {
  constructor(msg, line = 0, col = 0, sourceName = '') {
    super(`${sourceName || '<kvm>'}:${line}:${col} ${msg}`);
    this.name = 'KvmError';
    this.kvm = true;
    this.line = line;
    this.col = col;
    this.msg = msg;
  }
}

/* ---------------------------------------------------- 自有标签 → 原生标签 */
/* 页面里不许出现任何原生标签名（div/h1/input…一律拒绝），只认这套自有词表。 */
export const TAGS = {
  stage: { native: 'div', cls: 'kvm-stage' },
  box:   { native: 'div', cls: 'kvm-box' },
  row:   { native: 'div', cls: 'kvm-row' },
  col:   { native: 'div', cls: 'kvm-col' },
  txt:   { native: 'span', cls: 'kvm-txt' },
  title: { native: 'h1', cls: 'kvm-title', lvl: 1 },
  btn:   { native: 'button', cls: 'kvm-btn', init: { type: 'button' } },
  field: { native: 'input', cls: 'kvm-field', void: true, init: { type: 'text' } },
  check: { native: 'input', cls: 'kvm-check', void: true, init: { type: 'checkbox' } },
  area:  { native: 'textarea', cls: 'kvm-area' },
  img:   { native: 'img', cls: 'kvm-img', void: true },
  link:  { native: 'a', cls: 'kvm-link' },
  list:  { native: 'ul', cls: 'kvm-list' },
  item:  { native: 'li', cls: 'kvm-item' },
  grid:  { native: 'div', cls: 'kvm-grid' },
  table: { native: 'table', cls: 'kvm-table' },
  trow:  { native: 'tr', cls: 'kvm-trow' },
  tcell: { native: 'td', cls: 'kvm-tcell' },  // head=1 → th（见 nativeTagOf）
  vid:   { native: 'video', cls: 'kvm-vid', void: true, init: { controls: '' } },
  aud:   { native: 'audio', cls: 'kvm-aud', void: true, init: { controls: '' } },
  board: { native: 'canvas', cls: 'kvm-board', void: true },
};

export const NATIVE_TAG_HINT = new Set([
  'div', 'span', 'p', 'a', 'img', 'input', 'button', 'ul', 'ol', 'li', 'h1', 'h2',
  'table', 'tr', 'td', 'th', 'video', 'audio', 'textarea', 'select', 'label',
  'h3', 'h4', 'h5', 'h6', 'table', 'tr', 'td', 'th', 'form', 'label', 'select',
  'option', 'textarea', 'script', 'style', 'link', 'meta', 'body', 'html', 'head',
  'section', 'header', 'footer', 'nav', 'main', 'article', 'aside', 'strong', 'em',
  'pre', 'code', 'br', 'hr', 'video', 'audio', 'canvas', 'iframe',
]);

/* -------------------------------------------------- 自有样式属性 → 原生 CSS */
export const SKIN_PROPS = {
  pad:     { css: 'padding', unit: 'px' },
  margin:  { css: 'margin', unit: 'px' },
  gap:     { css: 'gap', unit: 'px' },
  bg:      { css: 'background-color' },
  fg:      { css: 'color' },
  size:    { css: 'font-size', unit: 'px' },
  weight:  { css: 'font-weight' },
  track:   { css: 'letter-spacing', unit: 'px' },
  width:   { css: 'width', unit: 'px' },
  height:  { css: 'height', unit: 'px' },
  round:   { css: 'border-radius', unit: 'px' },
  border:  { css: 'border', special: 'border' },
  shadow:  { css: 'box-shadow' },
  align:   { css: 'text-align' },
  valign:  { css: 'align-items' },
  justify: { css: 'justify-content' },
  flow:    { css: 'flex-direction', special: 'flow' },
  wrap:    { css: 'flex-wrap' },
  opacity: { css: 'opacity' },
  z:       { css: 'z-index' },
  cursor:  { css: 'cursor' },
  line:    { css: 'line-height' },
  over:    { css: 'overflow' },
  rotate:  { css: 'transform', special: 'rotate' },
  font:    { css: 'font-family' },
  deco:    { css: 'text-decoration' },
  /* —— v0.4 扩容 —— */
  pos:     { css: 'position', special: 'pos' },
  top:     { css: 'top', unit: 'px' },
  left:    { css: 'left', unit: 'px' },
  right:   { css: 'right', unit: 'px' },
  bottom:  { css: 'bottom', unit: 'px' },
  blur:    { css: 'filter', special: 'blur' },
  trans:   { css: 'transition', special: 'trans' },
  aspect:  { css: 'aspect-ratio' },
  fit:     { css: 'object-fit' },
  sel:     { css: 'user-select' },
  cols:    { css: 'grid-template-columns', special: 'cols' },
  bgimg:   { css: 'background-image', special: 'bgimg' },
  /* —— v0.5 动画（预设 keyframes 由内核自带） —— */
  anim:    { css: 'animation-name', special: 'anim' },
  dur:     { css: 'animation-duration', special: 'dur' },
  delay:   { css: 'animation-delay', special: 'dur' },
  ease:    { css: 'animation-timing-function' },
};

/* 事件词表：自有事件名 → 原生事件名 */
export const EVENTS = {
  tap: 'click',
  type: 'input',
  change: 'change',
  enter: '__enter__',   // keydown 过滤 Enter
  focus: 'focus',
  blur: 'blur',
  dbl: 'dblclick',
  over: 'pointerover',
  out: 'pointerout',
  long: '__long__',   // 长按（渲染器合成：按下 500ms）
  move: 'pointermove', // 元素内指针移动（画板连续绘制）
  scroll: 'scroll',    // 元素滚动（列表懒加载等）
  right: 'contextmenu', // 右键（虚拟机自动接管菜单）
  resize: '__resize__', // 窗口尺寸变化（挂 window，随页面回收）
  key: '__key__',      // 按键（必须配 key="..." 过滤）
  drag: 'dragstart',   // 拖动开始（配 drag=表达式 载荷）
  drop: 'drop',        // 放置（虚拟机自动允许 drop 并记录载荷，dropped() 取）
};

/* 内核默认样式（VM 注入，先于页面 @skin） */
export const KERNEL_CSS = `
.kvm-stage{min-height:100vh;box-sizing:border-box}
.kvm-box{box-sizing:border-box}
.kvm-row{display:flex;flex-direction:row;gap:8px;align-items:center;box-sizing:border-box}
.kvm-col{display:flex;flex-direction:column;gap:8px;box-sizing:border-box}
.kvm-txt{display:inline}
.kvm-title{margin:0;font-weight:800}
.kvm-btn{font:inherit;cursor:pointer;border:0;background:#2563eb;color:#fff;padding:8px 14px;border-radius:8px}
.kvm-btn:hover{filter:brightness(1.08)}
.kvm-field,.kvm-area{font:inherit;padding:8px 10px;border:1px solid #334155;border-radius:8px;background:#0f172a;color:#e2e8f0;outline:none}
.kvm-field:focus,.kvm-area:focus{border-color:#2563eb}
.kvm-check{accent-color:#2563eb}
.kvm-list{list-style:none;margin:0;padding:0}
.kvm-grid{display:grid;box-sizing:border-box}
.kvm-table{border-collapse:collapse;box-sizing:border-box}
.kvm-trow{box-sizing:border-box}
.kvm-tcell{box-sizing:border-box;padding:8px 12px;border:1px solid #334155;text-align:left}
.kvm-vid{max-width:100%;box-sizing:border-box}
.kvm-link{color:#60a5fa}
.kvm-img{max-width:100%}
.kvm-aud{max-width:100%;box-sizing:border-box}
.kvm-board{display:block;box-sizing:border-box;background:#0b1220}
/* v0.5 动画预设（anim=名字 配 dur=毫秒） */
@keyframes kvm-fadein{from{opacity:0}to{opacity:1}}
@keyframes kvm-slidein{from{opacity:0;transform:translateX(-24px)}to{opacity:1;transform:none}}
@keyframes kvm-slideup{from{opacity:0;transform:translateY(24px)}to{opacity:1;transform:none}}
@keyframes kvm-pulse{0%,100%{opacity:1}50%{opacity:.55}}
@keyframes kvm-bounce{0%,100%{transform:translateY(0)}50%{transform:translateY(-10px)}}
@keyframes kvm-spin{to{transform:rotate(360deg)}}
@keyframes kvm-shake{0%,100%{transform:translateX(0)}25%{transform:translateX(-6px)}75%{transform:translateX(6px)}}
@keyframes kvm-pop{0%{transform:scale(.85);opacity:0}100%{transform:scale(1);opacity:1}}
@keyframes kvm-zoom{0%{transform:scale(.5);opacity:0}100%{transform:scale(1);opacity:1}}
`.trim();

export function nativeTagOf(node) {
  const meta = TAGS[node.tag];
  let tag = meta.native;
  if (node.tag === 'tcell') {
    const headAttr = node.attrs.find((a) => a.name === 'head' && a.kind === 'static');
    if (headAttr && headAttr.value !== '0' && headAttr.value !== '') tag = 'th';
  }
  if (node.tag === 'title') {
    const lvlAttr = node.attrs.find((a) => a.name === 'lvl');
    const lvl = lvlAttr && lvlAttr.kind === 'static' ? Number(lvlAttr.value) : 1;
    tag = `h${Math.min(6, Math.max(1, lvl))}`;
  }
  return tag;
}

/* ------------------------------------------------------------------ 工具 */
export function fail(msg, line, col, src) { throw new KvmError(msg, line, col, src); }
export const isIdentStart = (c) => /[\p{L}_]/u.test(c); // 支持中文等 Unicode 标识符
export const isIdentPart = (c) => /[\p{L}\p{N}_]/u.test(c);

/* ------------------------------------------------------------------ URL 消毒
 * href/src 只放行白名单协议；先剥掉空白/控制字符再判（浏览器解析 URL 时会
 * 忽略 \\t\\r\\n 等，直接判原文会被 "java\\nscript:" 绕过）。
 * ================================================================== */
export function safeUrl(raw, kind = 'href') {
  const s = strOf(raw);
  const probe = s.replace(/[\t\r\n\f\v ]/g, '');
  if (!probe) return '';
  const m = probe.match(/^([A-Za-z][A-Za-z0-9+.-]*):/);
  if (!m) return s; // 相对地址 / #锚点 —— 无协议头，安全
  const scheme = m[1].toLowerCase();
  if (kind === 'src') {
    if (scheme === 'data') {
      return /^data:image\/(png|jpe?g|gif|webp|avif|svg\+xml);/i.test(probe) ? s : '';
    }
    return scheme === 'http' || scheme === 'https' ? s : '';
  }
  if (scheme === 'mailto') return s;
  return scheme === 'http' || scheme === 'https' ? s : '';
}

export function strOf(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'object') { try { return JSON.stringify(v); } catch { return String(v); } }
  return String(v);
}

/* ------------------------------------------------------------- 故障内核
 * 兜底哲学：页面代码写得再烂，坏掉的也只是那一个处理器 / 那一个绑定 ——
 * 虚拟机负责隔离（错误边界）、熔断（连续出错即停用）、回收（清扫孤儿
 * 效果与作用域）、限额（配额拒绝无节制增长），页面本体永远继续活着。
 * 所有故障统一走 faults.report：计数、留痕、可挂钩（VM 会画提示浮层）。
 * ================================================================== */
export const faults = {
  count: 0,
  entries: [],
  hook: null,
  report(msg, ctx) {
    this.count++;
    this.entries.push({ msg: strOf(msg), ctx: strOf(ctx || ''), time: Date.now() });
    if (this.entries.length > 300) this.entries.shift();
    if (typeof console !== 'undefined') console.warn(`[KVM fault #${this.count}] ${msg}`);
    if (this.hook) { try { this.hook(msg, ctx); } catch { /* 浮层自身出错不再扩散 */ } }
  },
  snapshot() { return { count: this.count, entries: this.entries.slice(-50) }; },
  reset() { this.count = 0; this.entries.length = 0; },
  setHook(fn) { this.hook = fn || null; },
};

export const EFFECT_FAULT_LIMIT = 8;   // 同一渲染效果连续出错 → 熔断回收
export const HANDLER_FAULT_LIMIT = 10; // 同一事件处理器连续出错 → 熔断停用
export const STORM_ROUNDS = 500;       // 一次 flush 自我触发轮数上限 → 熔断清扫
