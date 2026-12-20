/* 分页：页码窗口 + 省略号，参数原样带回（tag/q）。 */

import { html, icon } from '/static/shared/js/dom.js';
import { buildQuery } from '/static/shared/js/format.js';

function pageWindow(page, pages) {
  const wanted = [1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages);
  return [...new Set(wanted)].sort((a, b) => a - b);
}

export function pagination({ page, pages }, params = {}) {
  if (!pages || pages <= 1) return '';

  const href = (target) => `/${buildQuery({ ...params, page: target === 1 ? '' : target })}`;
  const numbers = [];
  let previous = 0;
  for (const number of pageWindow(page, pages)) {
    if (previous && number - previous > 1) numbers.push(html`<span class="gap">…</span>`);
    numbers.push(number === page
      ? html`<span class="current" aria-current="page">${number}</span>`
      : html`<a href="${href(number)}">${number}</a>`);
    previous = number;
  }

  return html`<nav class="pagination" aria-label="分页">
    ${page > 1
      ? html`<a href="${href(page - 1)}" aria-label="上一页">${icon('arrow-left')}</a>`
      : html`<span class="disabled">${icon('arrow-left')}</span>`}
    ${numbers}
    ${page < pages
      ? html`<a href="${href(page + 1)}" aria-label="下一页">${icon('arrow-right')}</a>`
      : html`<span class="disabled">${icon('arrow-right')}</span>`}
  </nav>`;
}
