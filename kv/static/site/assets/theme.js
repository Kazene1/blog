/* 首帧前确定主题，避免深浅色闪烁。独立文件以符合 CSP（禁止内联脚本）。 */
(function () {
  try {
    var saved = localStorage.getItem('kv-theme');
    var dark = saved === 'dark' || (!saved && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  } catch (error) {}
})();
