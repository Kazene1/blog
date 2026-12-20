/* 极小的 DOM/模板工具：默认转义的 `html` 标签模板 + 常用查询助手。

   为什么不用 innerHTML 拼字符串：
   默认转义后，新增页面时忘记 esc() 也不会造成 XSS；确实需要插入可信 HTML
   （服务端渲染的正文、组件嵌套结果）时，用 raw() 显式声明意图。 */

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch]);

export class SafeHtml {
  constructor(value) { this.value = String(value ?? ''); }
  toString() { return this.value; }
}

/** 标记一段已经安全的 HTML（组件输出、服务端渲染的正文等）。 */
export const raw = (value) => new SafeHtml(value);

function render(value) {
  if (value === null || value === undefined || value === false) return '';
  if (value instanceof SafeHtml) return value.value;
  if (Array.isArray(value)) return value.map(render).join('');
  return esc(value);
}

/** 标签模板：插值默认转义。 */
export function html(strings, ...values) {
  let out = strings[0];
  for (let index = 0; index < values.length; index += 1) {
    out += render(values[index]) + strings[index + 1];
  }
  return new SafeHtml(out);
}

export const toHtml = (value) => render(value);

/** 把内容写进容器；接受 SafeHtml 或普通字符串。 */
export function mount(target, content) {
  const element = typeof target === 'string' ? document.querySelector(target) : target;
  if (!element) return null;
  element.innerHTML = toHtml(content);
  return element;
}

export const qs = (selector, root = document) => root.querySelector(selector);
export const qsa = (selector, root = document) => [...root.querySelectorAll(selector)];

/** 事件委托：on(view, 'click', '[data-action]', handler)。 */
export function on(root, type, selector, handler) {
  root.addEventListener(type, (event) => {
    const target = event.target.closest(selector);
    if (!target || !root.contains(target)) return;
    handler(event, target);
  });
}

/** 内联 SVG 图标（index.html 里定义了 sprite）。 */
export const icon = (name, className = '') =>
  html`<svg class="icon ${className}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;

/** 表单读值：返回 {name: value}，checkbox 转 bool。 */
export function formValues(form) {
  const data = {};
  for (const [key, value] of new FormData(form).entries()) {
    if (key in data) {
      data[key] = [].concat(data[key], value);
    } else {
      data[key] = value;
    }
  }
  form.querySelectorAll('input[type="checkbox"][name]').forEach((box) => {
    data[box.name] = box.checked;
  });
  return data;
}
