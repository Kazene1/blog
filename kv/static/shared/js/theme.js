/* 三态主题（浅色 / 深色 / 跟随系统）控制器，前台与后台共用。

   - 首次绘制前的状态由各自的 theme.js 内联前置脚本负责（避免闪烁）；
   - 这里负责运行期的切换、菜单开合、系统偏好变化与持久化。 */

const MODE_LABELS = { light: '浅色', dark: '深色', system: '跟随系统' };

export function createThemeController({ toggle, menu, storageKey = 'kv-theme-mode', onChange } = {}) {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;

  const currentMode = () => root.dataset.themeMode || 'system';

  function apply(mode, { persist = true } = {}) {
    const resolved = ['light', 'dark'].includes(mode) ? mode : 'system';
    const dark = resolved === 'dark' || (resolved === 'system' && media.matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    root.dataset.themeMode = resolved;

    if (persist) {
      try { localStorage.setItem(storageKey, resolved); } catch (error) { /* 隐私模式 */ }
    }
    if (menu) {
      menu.querySelectorAll('[data-set-mode]').forEach((button) => {
        button.classList.toggle('active', button.dataset.setMode === resolved);
        button.setAttribute('aria-checked', String(button.dataset.setMode === resolved));
      });
    }
    if (toggle) {
      toggle.setAttribute('aria-label', `切换主题（当前：${MODE_LABELS[resolved]}）`);
    }
    if (onChange) onChange({ mode: resolved, dark });
  }

  function closeMenu() {
    if (!menu) return;
    menu.hidden = true;
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
  }

  toggle?.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!menu) {
      apply(currentMode() === 'dark' ? 'light' : 'dark');
      return;
    }
    const open = menu.hidden;
    menu.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  });

  menu?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-set-mode]');
    if (!button) return;
    apply(button.dataset.setMode);
    closeMenu();
  });

  document.addEventListener('click', (event) => {
    if (menu && !menu.hidden && !event.target.closest('[data-mode-group]')) closeMenu();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeMenu();
  });

  media.addEventListener('change', () => {
    if (currentMode() === 'system') apply('system', { persist: false });
  });

  apply(currentMode(), { persist: false });
  return { apply, currentMode, closeMenu };
}
