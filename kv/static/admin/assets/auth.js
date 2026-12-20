/* 登录 / 首次初始化：只处理表单与跳转，鉴权判定在后端。 */

import { qs } from '/static/shared/js/dom.js';
import { showGate, showApp } from './ui.js';

const MODES = {
  setup: { title: '初始化管理员', hint: '第一次使用：用服务器上的授权码创建管理员。' },
  login: { title: '登录', hint: '' },
};

export function createAuth({ api, onReady }) {
  const setupForm = qs('#setup-form');
  const loginForm = qs('#login-form');
  const title = qs('#gate-title');
  const hint = qs('#gate-hint');
  const error = qs('#gate-error');

  function gate(mode, hintText = '') {
    showGate();
    title.textContent = MODES[mode].title;
    hint.textContent = hintText || MODES[mode].hint;
    setupForm.hidden = mode !== 'setup';
    loginForm.hidden = mode !== 'login';
    error.hidden = true;
    qs('#gate form:not([hidden]) input')?.focus();
  }

  function fail(message) {
    error.textContent = message;
    error.hidden = false;
  }

  setupForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await api.post('/api/auth/setup', {
        token: setupForm.token.value.trim(),
        username: setupForm.username.value.trim(),
        password: setupForm.password.value,
      });
      await onReady();
      showApp();
    } catch (err) {
      fail(err.message);
    }
  });

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await api.post('/api/auth/login', {
        username: loginForm.username.value.trim(),
        password: loginForm.password.value,
      });
      await onReady();
      showApp();
    } catch (err) {
      fail(err.message);
    }
  });

  async function logout() {
    await api.post('/api/auth/logout').catch(() => {});
    gate('login', '已退出登录。');
  }

  /** 启动时判定：未初始化 → 初始化；未登录 → 登录；否则进入后台。 */
  async function start() {
    let state;
    try {
      state = await api.get('/api/auth/state');
    } catch (err) {
      gate('login', '无法连接后端，请检查服务是否在运行。');
      fail(err.message);
      return false;
    }
    if (!state.initialized) {
      gate('setup');
      return false;
    }
    if (!state.user) {
      gate('login');
      return false;
    }
    await onReady(state);
    showApp();
    return true;
  }

  return { start, logout, gate };
}
