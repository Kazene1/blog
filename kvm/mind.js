/* =====================================================================
 * KVM_LC · mind 语言：词法器 + 语法分析器（@mind 段的自有语言）
 * 从内核单文件按层拆出；公共 API 统一经 kvm.js 门面导出。
 * ================================================================== */
import { fail, isIdentStart, isIdentPart } from './core.js';

/* ================================================================== 词法
 * mind 段（逻辑段）使用完整词法器：NEWLINE 是语句分隔符。
 * ================================================================== */
const KEYWORDS = new Set([
  'state', 'let', 'fn', 'if', 'else', 'for', 'in', 'return', 'after', 'every',
  'while', 'break', 'continue',
  'and', 'or', 'not', 'is', 'isnt', 'true', 'false', 'null',
]);

export function tokenizeMind(src, sourceName = '') {
  const toks = [];
  let i = 0, line = 1, col = 1;
  const n = src.length;
  const push = (type, value, ln, cl) => toks.push({ type, value, line: ln, col: cl });
  while (i < n) {
    const c = src[i];
    if (c === '\n') { push('nl', '\n', line, col); i++; line++; col = 1; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; col++; continue; }
    if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const sl = line, sc = col; i += 2; col += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') { line++; col = 1; } else col++;
        i++;
      }
      if (i >= n) fail('块注释没有结束', sl, sc, sourceName);
      i += 2; col += 2;
      continue;
    }
    const sl = line, sc = col;
    if (c >= '0' && c <= '9') {
      let j = i;
      while (j < n && /[0-9]/.test(src[j])) j++;
      if (src[j] === '.' && /[0-9]/.test(src[j + 1] || '')) { j++; while (j < n && /[0-9]/.test(src[j])) j++; }
      const raw = src.slice(i, j);
      push('num', Number(raw), sl, sc);
      col += raw.length; i = j;
      continue;
    }
    if (c === '"' || c === "'") {
      const quote = c; i++; col++;
      let out = '';
      while (i < n && src[i] !== quote) {
        if (src[i] === '\\') {
          const e = src[i + 1];
          if (e === 'n') out += '\n';
          else if (e === 't') out += '\t';
          else if (e === '\\') out += '\\';
          else if (e === quote) out += quote;
          else if (e === 'u' && src[i + 2] === '{') {
            const end = src.indexOf('}', i + 2);
            if (end < 0) fail('非法的 \\u{...} 转义', line, col, sourceName);
            out += String.fromCodePoint(parseInt(src.slice(i + 2, end), 16));
            col += end - i + 1; i = end + 1; continue;
          } else out += e;
          i += 2; col += 2; continue;
        }
        if (src[i] === '\n') fail('字符串不能跨行（需要跨行用 @body 的文本或拆分）', line, col, sourceName);
        out += src[i]; i++; col++;
      }
      if (i >= n) fail('字符串没有闭合', sl, sc, sourceName);
      i++; col++;
      push('str', out, sl, sc);
      continue;
    }
    if (isIdentStart(c)) {
      let j = i;
      while (j < n && isIdentPart(src[j])) j++;
      const raw = src.slice(i, j);
      push(KEYWORDS.has(raw) ? 'kw' : 'ident', raw, sl, sc);
      col += raw.length; i = j;
      continue;
    }
    const two = src.slice(i, i + 2);
    const three = src.slice(i, i + 3);
    if (three === '...') { push('op', '...', sl, sc); i += 3; col += 3; continue; }
    if (['==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%='].includes(two)) {
      push('op', two, sl, sc); i += 2; col += 2; continue;
    }
    if ('+-*/%=<>!()[]{},.:'.includes(c)) {
      push('op', c, sl, sc); i++; col++; continue;
    }
    fail(`无法识别的字符 ${JSON.stringify(c)}`, sl, sc, sourceName);
  }
  push('eof', null, line, col);
  return toks;
}

/* ================================================================== 语法
 * 表达式优先级（低 → 高）：
 *   or < and < not < (is isnt < <= > >=) < (+ -) < (* / %) < 一元 - < 后缀 < 原子
 * ================================================================== */
export class MindParser {
  constructor(toks, sourceName = '') {
    this.toks = toks;
    this.src = sourceName;
    this.p = 0;
  }
  peek(k = 0) { return this.toks[Math.min(this.p + k, this.toks.length - 1)]; }
  next() { return this.toks[this.p++]; }
  at(type, value) {
    const t = this.peek();
    return t.type === type && (value === undefined || t.value === value);
  }
  eat(type, value) { if (this.at(type, value)) { this.p++; return true; } return false; }
  expect(type, value, what) {
    if (!this.at(type, value)) {
      const t = this.peek();
      fail(`期望 ${what || value || type}，实际是 ${t.type === 'eof' ? '文件结束' : JSON.stringify(t.value)}`, t.line, t.col, this.src);
    }
    return this.next();
  }
  skipNls() { while (this.at('nl')) this.p++; }

  /* ---- 程序：语句列表 ---- */
  program() {
    const stmts = [];
    this.skipNls();
    while (!this.at('eof')) {
      stmts.push(this.statement());
      if (this.at('nl') || this.at('eof')) this.skipNls();
      else {
        const t = this.peek();
        fail(`语句之间需要换行（实际是 ${JSON.stringify(t.value)}）`, t.line, t.col, this.src);
      }
    }
    return stmts;
  }

  block() {
    this.expect('op', '{', "'{'");
    this.depth = (this.depth || 0) + 1;
    if (this.depth > 300) fail('语句嵌套过深（超过 300 层）', this.peek().line, this.peek().col, this.src);
    const stmts = [];
    this.skipNls();
    while (!this.at('op', '}')) {
      if (this.at('eof')) fail("块没有用 '}' 结束", this.peek().line, this.peek().col, this.src);
      stmts.push(this.statement());
      if (this.at('nl')) this.skipNls();
      else if (!this.at('op', '}')) {
        const t = this.peek();
        fail(`语句之间需要换行（实际是 ${JSON.stringify(t.value)}）`, t.line, t.col, this.src);
      }
    }
    this.expect('op', '}');
    this.depth--;
    return stmts;
  }

  statement() {
    const t = this.peek();
    if (t.type === 'kw' && t.value === 'state') {
      this.next();
      const name = this.expect('ident', undefined, '状态名').value;
      this.expect('op', '=', "'='");
      const init = this.expr();
      return { k: 'state', name, init, line: t.line };
    }
    if (t.type === 'kw' && t.value === 'let') {
      this.next();
      const name = this.expect('ident', undefined, '变量名').value;
      this.expect('op', '=', "'='");
      const init = this.expr();
      return { k: 'let', name, init, line: t.line };
    }
    if (t.type === 'kw' && t.value === 'fn') {
      this.next();
      const name = this.expect('ident', undefined, '函数名').value;
      const params = [];
      if (this.eat('op', '(')) {
        if (!this.at('op', ')')) {
          do {
            params.push(this.expect('ident', undefined, '参数名').value);
          } while (this.eat('op', ','));
        }
        this.expect('op', ')', "')'");
      }
      const body = this.block();
      return { k: 'fn', name, params, body, line: t.line };
    }
    if (t.type === 'kw' && t.value === 'if') return this.ifStmt();
    if (t.type === 'kw' && t.value === 'for') {
      this.next();
      const varName = this.expect('ident', undefined, '循环变量').value;
      let idxName = null;
      if (this.eat('op', ',')) idxName = this.expect('ident', undefined, '序号变量').value;
      const kw = this.expect('kw', 'in', "'in'");
      void kw;
      const iter = this.expr();
      const body = this.block();
      return { k: 'for', varName, idxName, iter, body, line: t.line };
    }
    if (t.type === 'kw' && t.value === 'while') {
      this.next();
      const test = this.expr();
      const body = this.block();
      return { k: 'while', test, body, line: t.line };
    }
    if (t.type === 'kw' && (t.value === 'break' || t.value === 'continue')) {
      this.next();
      return { k: t.value, line: t.line };
    }
    if (t.type === 'kw' && (t.value === 'after' || t.value === 'every')) {
      this.next();
      const ms = this.expr();
      const body = this.block();
      return { k: t.value, ms, body, line: t.line };
    }
    if (t.type === 'kw' && t.value === 'return') {
      this.next();
      let value = null;
      if (!this.at('nl') && !this.at('eof') && !this.at('op', '}')) value = this.expr();
      return { k: 'return', value, line: t.line };
    }
    /* 赋值 或 表达式语句 */
    const e = this.expr();
    const op = this.peek();
    if (op.type === 'op' && ['=', '+=', '-=', '*=', '/=', '%='].includes(op.value)) {
      if (!isLvalue(e)) {
        fail('赋值目标必须是名字或字段/下标路径', op.line, op.col, this.src);
      }
      this.next();
      const value = this.expr();
      return { k: 'assign', target: e, op: op.value, value, line: t.line };
    }
    return { k: 'expr', expr: e, line: t.line };
  }

  ifStmt() {
    const t = this.expect('kw', 'if');
    const test = this.expr();
    const then = this.block();
    let alt = null;
    /* else 允许写在下一行：先回溯跳过换行再看 */
    const elseIdx = this.afterNls();
    if (elseIdx >= 0) {
      this.p = elseIdx + 1;
      if (this.at('kw', 'if')) alt = [this.ifStmt()];
      else alt = this.block();
    }
    return { k: 'if', test, then, alt, line: t.line };
  }

  /** 跳过换行后第一个 token 的下标；不是目标则返回 -1（不移动指针）。 */
  afterNls() {
    let k = this.p;
    while (this.toks[k] && this.toks[k].type === 'nl') k++;
    const t = this.toks[k];
    if (t && t.type === 'kw' && t.value === 'else') return k;
    return -1;
  }

  /* ---- 表达式 ---- */
  expr() { return this.orExpr(); }
  orExpr() {
    let l = this.andExpr();
    while (this.at('kw', 'or')) { this.next(); l = { k: 'bin', op: 'or', l, r: this.andExpr(), line: l.line }; }
    return l;
  }
  andExpr() {
    let l = this.notExpr();
    while (this.at('kw', 'and')) { this.next(); l = { k: 'bin', op: 'and', l, r: this.notExpr(), line: l.line }; }
    return l;
  }
  notExpr() {
    if (this.at('kw', 'not')) {
      const t = this.next();
      return { k: 'un', op: 'not', x: this.notExpr(), line: t.line };
    }
    return this.cmpExpr();
  }
  cmpExpr() {
    let l = this.addExpr();
    for (;;) {
      const t = this.peek();
      if (t.type === 'kw' && (t.value === 'is' || t.value === 'isnt')) {
        this.next(); l = { k: 'bin', op: t.value, l, r: this.addExpr(), line: t.line };
      } else if (t.type === 'op' && (t.value === '==' || t.value === '!=')) {
        /* == / != 是 is / isnt 的友好别名 */
        this.next(); l = { k: 'bin', op: t.value === '==' ? 'is' : 'isnt', l, r: this.addExpr(), line: t.line };
      } else if (t.type === 'op' && ['<', '<=', '>', '>='].includes(t.value)) {
        this.next(); l = { k: 'bin', op: t.value, l, r: this.addExpr(), line: t.line };
      } else return l;
    }
  }
  addExpr() {
    let l = this.mulExpr();
    for (;;) {
      const t = this.peek();
      if (t.type === 'op' && (t.value === '+' || t.value === '-')) {
        this.next(); l = { k: 'bin', op: t.value, l, r: this.mulExpr(), line: t.line };
      } else return l;
    }
  }
  mulExpr() {
    let l = this.unaryExpr();
    for (;;) {
      const t = this.peek();
      if (t.type === 'op' && (t.value === '*' || t.value === '/' || t.value === '%')) {
        this.next(); l = { k: 'bin', op: t.value, l, r: this.unaryExpr(), line: t.line };
      } else return l;
    }
  }
  unaryExpr() {
    if (this.at('op', '-')) {
      const t = this.next();
      return { k: 'un', op: '-', x: this.unaryExpr(), line: t.line };
    }
    return this.postfix();
  }
  postfix() {
    let e = this.atom();
    for (;;) {
      if (this.at('op', '.')) {
        this.next();
        const id = this.expect('ident', undefined, '字段名');
        e = { k: 'mem', obj: e, key: id.value, line: id.line };
      } else if (this.at('op', '[')) {
        this.next();
        const idx = this.expr();
        this.expect('op', ']', "']'");
        e = { k: 'idx', obj: e, idx, line: e.line };
      } else if (this.at('op', '(')) {
        this.next();
        const args = [];
        if (!this.at('op', ')')) {
          do { args.push(this.expr()); } while (this.eat('op', ','));
        }
        this.expect('op', ')', "')'");
        if (e.k !== 'ident') fail('只能通过名字调用函数', e.line, e.col ?? 0, this.src);
        e = { k: 'call', name: e.name, args, line: e.line };
      } else return e;
    }
  }
  atom() {
    const t = this.peek();
    if (t.type === 'num') { this.next(); return { k: 'num', v: t.value, line: t.line }; }
    if (t.type === 'str') { this.next(); return { k: 'str', v: t.value, line: t.line }; }
    if (t.type === 'kw') {
      if (t.value === 'true' || t.value === 'false') { this.next(); return { k: 'bool', v: t.value === 'true', line: t.line }; }
      if (t.value === 'null') { this.next(); return { k: 'null', line: t.line }; }
      if (t.value === 'not') return this.notExpr();
      fail(`表达式里不能出现关键字 ${t.value}`, t.line, t.col, this.src);
    }
    if (t.type === 'ident') { this.next(); return { k: 'ident', name: t.value, line: t.line }; }
    if (t.type === 'op' && t.value === '(') {
      this.next();
      const e = this.expr();
      this.expect('op', ')', "')'");
      return e;
    }
    if (t.type === 'op' && t.value === '[') {
      this.next();
      const items = [];
      if (!this.at('op', ']')) {
        do { items.push(this.expr()); } while (this.eat('op', ','));
      }
      this.expect('op', ']', "']'");
      return { k: 'arr', items, line: t.line };
    }
    if (t.type === 'op' && t.value === '{') {
      this.next();
      const pairs = [];
      if (!this.at('op', '}')) {
        do {
          const keyTok = this.peek();
          let key;
          if (keyTok.type === 'ident' || keyTok.type === 'kw') { key = String(keyTok.value); this.next(); }
          else if (keyTok.type === 'str') { key = keyTok.value; this.next(); }
          else fail('对象键必须是名字或字符串', keyTok.line, keyTok.col, this.src);
          this.expect('op', ':', "':'");
          pairs.push([key, this.expr()]);
        } while (this.eat('op', ','));
      }
      this.expect('op', '}', "'}'");
      return { k: 'obj', pairs, line: t.line };
    }
    fail(`这里应该是一个表达式，实际是 ${t.type === 'eof' ? '文件结束' : JSON.stringify(t.value)}`, t.line, t.col, this.src);
  }
}

function isLvalue(e) {
  if (e.k === 'ident') return true;
  if (e.k === 'mem') return isLvalue(e.obj);
  if (e.k === 'idx') return isLvalue(e.obj);
  return false;
}

/** 解析一段表达式源码（用于 @body 的 {{...}}、属性值）。 */
export function parseExprSource(src, line = 1, col = 1, sourceName = '') {
  const toks = tokenizeMind(src, sourceName);
  if (toks.length === 2 && toks[0].type === 'nl') toks.splice(0, 1); // 空行
  const p = new MindParser(toks, sourceName);
  p.skipNls();
  if (p.at('eof')) fail('表达式为空', line, col, sourceName);
  const e = p.expr();
  p.skipNls();
  if (!p.at('eof')) {
    const t = p.peek();
    fail(`表达式后面有多余内容 ${JSON.stringify(t.value)}`, t.line + line - 1, t.col, sourceName);
  }
  return e;
}

/* ---- 赋值目标工具（parser / runtime / codegen 共用） ---- */
export function lvalueRoot(e) {
  if (e.k === 'ident') return e.name;
  return lvalueRoot(e.obj);
}
export function lvaluePath(e) {
  if (e.k === 'ident') return [];
  if (e.k === 'mem') return [...lvaluePath(e.obj), e.key];
  if (e.k === 'idx') return [...lvaluePath(e.obj), e.idx];
  return [];
}
