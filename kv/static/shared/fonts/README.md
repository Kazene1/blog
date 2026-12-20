# 字体资源

站点不依赖任何外部字体 CDN（CSP `font-src 'self'`），字体随仓库一起分发。

| 用途 | 字体 | 版本 | 许可 | 体积 |
| --- | --- | --- | --- | --- |
| 正文 / UI | Noto Sans SC Variable（思源黑体） | `@fontsource-variable/noto-sans-sc@5.3.2` | SIL OFL 1.1 | ≈ 4.5 MB（101 个子集） |
| 标题 | Noto Serif SC Variable（思源宋体） | `@fontsource-variable/noto-serif-sc@5.3.2` | SIL OFL 1.1 | ≈ 6 MB（101 个子集） |

- 入口是 `fonts.css`，它用 `@import` 引入两个家族各自的 `fonts.css`。
- 每个家族都按 `unicode-range` 切成 101 个 `woff2` 子集，浏览器只请求命中的子集，
  首屏实际传输通常在几百 KB 量级；`font-display: swap` 保证字体未到时不阻塞文字显示。
- 许可原文见各目录下的 `LICENSE.txt`。字体本身不做修改，仅做原样复制。
- 上游 CSS 的 `format('woff2-variations')` 统一改成 `format('woff2')`：可变字体的所有轴
  在普通 woff2 里照常生效，而这个写法在 Firefox/Safari 的兼容性更稳。

## 栈里的位置

`static/site/assets/site.css`：

```css
--font-sans: "Noto Sans SC Variable", system-ui, -apple-system, "PingFang SC", …;
--font-heading: "Noto Serif SC Variable", "Noto Sans SC Variable", system-ui, …;
```

`static/admin/assets/admin.css` 的 `--sans` 同正文栈。
字体加载失败时自动回退到系统字体（`system-ui` / PingFang / 微软雅黑），不会出现豆腐块。

## 如何更新或更换

```bash
curl -sL -o sans.tgz https://registry.npmjs.org/@fontsource-variable/noto-sans-sc/-/noto-sans-sc-<版本>.tgz
tar -xzf sans.tgz
cp -r package/files package/index.css  static/shared/fonts/noto-sans-sc/
# package/index.css 重命名为 fonts.css，LICENSE 存为 LICENSE.txt
```

更换字体时同步修改：本文件的表格、两个 `fonts.css` 目录、`site.css` / `admin.css` 的字体栈，
以及 `docs/ARCHITECTURE.md` 的「字体」一节。**不要**改成外链 CDN（CSP 会直接拦掉）。
