/* 首帧前确定主题（浅色 / 深色 / 跟随系统），独立文件以符合 CSP。
   模式存 localStorage['kv-theme-mode']，兼容旧键 kv-theme。 */
(function () {
  var mode = 'system';
  try {
    mode = localStorage.getItem('kv-theme-mode') || localStorage.getItem('kv-theme') || 'system';
  } catch (error) { /* 隐私模式下不可用 */ }
  if (mode !== 'light' && mode !== 'dark') mode = 'system';

  var systemDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  var dark = mode === 'dark' || (mode === 'system' && systemDark);

  var root = document.documentElement;
  root.dataset.theme = dark ? 'dark' : 'light';
  root.dataset.themeMode = mode;
})();
