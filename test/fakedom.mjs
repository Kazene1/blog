/* 极简 DOM 桩：只为在 Node 里跑 kvm 的渲染器。 */

class FakeNode {
  constructor(nodeType, nodeName) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.parentNode = null;
    this.childNodes = [];
    this.listeners = new Map();
  }
  get firstChild() { return this.childNodes[0] || null; }
  get nextSibling() {
    if (!this.parentNode) return null;
    const i = this.parentNode.childNodes.indexOf(this);
    return this.parentNode.childNodes[i + 1] || null;
  }
  _detach(n) {
    if (n.parentNode) {
      const i = n.parentNode.childNodes.indexOf(n);
      if (i >= 0) n.parentNode.childNodes.splice(i, 1);
      n.parentNode = null;
    }
  }
  appendChild(n) { this._detach(n); n.parentNode = this; this.childNodes.push(n); return n; }
  insertBefore(n, ref) {
    this._detach(n);
    if (ref == null) this.childNodes.push(n);
    else {
      const i = this.childNodes.indexOf(ref);
      if (i < 0) throw new Error('fakedom: insertBefore 目标不在子节点里');
      this.childNodes.splice(i, 0, n);
    }
    n.parentNode = this;
    return n;
  }
  removeChild(n) {
    const i = this.childNodes.indexOf(n);
    if (i >= 0) this.childNodes.splice(i, 1);
    n.parentNode = null;
    return n;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const arr = this.listeners.get(type) || [];
    const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  }
  /* 测试触发器 */
  fire(type, init = {}) {
    const ev = {
      type,
      key: '',
      target: this,
      preventDefault() {},
      stopPropagation() {},
      ...init,
    };
    for (const fn of [...(this.listeners.get(type) || [])]) fn(ev);
    return ev;
  }
  get textContent() {
    return this.childNodes
      .map((c) => (c.nodeType === 3 ? c.data : c.nodeType === 1 ? c.textContent : ''))
      .join('');
  }
  set textContent(v) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    if (v !== '' && v != null) {
      const t = new FakeText(String(v));
      t.parentNode = this;
      this.childNodes.push(t);
    }
  }
}

class FakeText extends FakeNode {
  constructor(data) { super(3, '#text'); this.data = data; }
  get textContent() { return this.data; }
  set textContent(v) { this.data = String(v); }
}

class FakeComment extends FakeNode {
  constructor(data) { super(8, '#comment'); this.data = data; }
}

class FakeElement extends FakeNode {
  constructor(tag) {
    super(1, String(tag).toUpperCase());
    this.tagName = String(tag);
    this.attrs = new Map();
    this.className = '';
    this.style = {};
    this.value = '';
    this.checked = false;
  }
  setAttribute(k, v) {
    this.attrs.set(k, String(v));
    if (k === 'class') this.className = String(v);
  }
  getAttribute(k) {
    if (k === 'class') return this.className;
    return this.attrs.has(k) ? this.attrs.get(k) : null;
  }
  hasAttribute(k) { return this.attrs.has(k); }
}

export function makeDoc() {
  const doc = {
    createElement: (t) => new FakeElement(t),
    createTextNode: (d) => new FakeText(d),
    createComment: (d) => new FakeComment(d),
    head: new FakeElement('head'),
    documentElement: new FakeElement('html'),
    title: '',
  };
  return doc;
}

/* 深度优先收集 */
export function walk(node, out = []) {
  out.push(node);
  for (const c of node.childNodes) walk(c, out);
  return out;
}

/* 找到 textContent 包含 needle 的元素（最深优先返回第一个） */
export function findText(root, needle) {
  const nodes = walk(root);
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    if (n.nodeType === 1 && n.textContent.includes(needle)) return n;
  }
  return null;
}

/* 找到第一个 tagName 匹配的元素 */
export function findTag(root, tag) {
  return walk(root).find((n) => n.nodeType === 1 && n.tagName === tag) || null;
}

/* 找到所有 tagName 匹配的元素 */
export function findTags(root, tag) {
  return walk(root).filter((n) => n.nodeType === 1 && n.tagName === tag);
}
