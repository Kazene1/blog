/* 表单字段片段：后台设置、编辑器共用，保证 label 结构与样式一致。 */

import { html } from '/static/shared/js/dom.js';

export function textField({ name, label, value = '', type = 'text', hint = '', placeholder = '' }) {
  return html`<label class="field">
    <span>${label}</span>
    <input name="${name}" type="${type}" value="${value}" placeholder="${placeholder}">
    ${hint ? html`<small class="hint">${hint}</small>` : ''}
  </label>`;
}

export function textareaField({ name, label, value = '', rows = 3, maxlength = 300 }) {
  return html`<label class="field">
    <span>${label}</span>
    <textarea name="${name}" rows="${rows}" maxlength="${maxlength}">${value}</textarea>
  </label>`;
}

export function checkField({ name, label, checked = false }) {
  return html`<label class="field check">
    <input type="checkbox" name="${name}" ${checked ? 'checked' : ''}>
    <span>${label}</span>
  </label>`;
}

export function selectField({ name, label, value, options }) {
  return html`<label class="field">
    <span>${label}</span>
    <select name="${name}">
      ${options.map((option) => html`<option value="${option.value}"
        ${option.value === value ? 'selected' : ''}>${option.label}</option>`)}
    </select>
  </label>`;
}
