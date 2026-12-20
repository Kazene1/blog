/* 后台外壳：内容挂载、导航高亮、提示条、待审角标。 */

import { mount, qs, qsa } from '/static/shared/js/dom.js';

const el = {
  boot: qs('#boot'),
  gate: qs('#gate'),
  app: qs('#app'),
  content: qs('#content'),
  toast: qs('#toast'),
  badge: qs('#pending-badge'),
};

let toastTimer = null;

export function setContent(content) {
  mount(el.content, content);
  return el.content;
}

export function setActive(panel) {
  qsa('.side-nav button').forEach((button) => {
    button.classList.toggle('active', button.dataset.panel === panel);
  });
}

export function toast(message, kind = '') {
  el.toast.textContent = message;
  el.toast.className = `toast ${kind}`;
  el.toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { el.toast.hidden = true; }, 2600);
}

export function setBadge(count) {
  el.badge.hidden = !count;
  el.badge.textContent = String(count || '');
}

export function showGate() {
  el.boot.hidden = true;
  el.app.hidden = true;
  el.gate.hidden = false;
}

export function showApp() {
  el.boot.hidden = true;
  el.gate.hidden = true;
  el.app.hidden = false;
  el.content.focus();
}

export function bootFailed(message) {
  el.boot.textContent = message;
}
