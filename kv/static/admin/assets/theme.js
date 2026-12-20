/* 后台主题初始化：在首次绘制前写入 data-theme / data-theme-mode（CSP 友好）。 */
(function () {
  try {
    var mode = localStorage.getItem('kv-admin-theme') || 'system';
    var dark = mode === 'dark' || (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.dataset.themeMode = mode;
  } catch (error) {}
})();
