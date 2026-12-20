/* 后台主题初始化（独立文件，符合 CSP）。 */
(function () {
  try {
    var saved = localStorage.getItem('kv-theme');
    var dark = saved === 'dark' || (!saved && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  } catch (error) {}
})();
