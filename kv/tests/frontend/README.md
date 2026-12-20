# 前端测试

两层测试，都不需要打包工具。

## 1. 纯逻辑单测

```bash
node --test tests/frontend/unit.test.mjs
```

覆盖 `static/shared/js`：HTML 转义（`esc` / `html` / `raw`）、日期与字节格式化、
路由匹配（`matchPath` / `matchRoute`）、API 错误包装（`ApiError` 的 status/code/retryAfter）。
无第三方依赖。

## 2. DOM 冒烟测试（jsdom）

```bash
npm i jsdom                       # 任意目录安装即可
KV_JSDOM_DIR="$PWD/node_modules" \
  node tests/frontend/run-dom-checks.mjs http://127.0.0.1:8080
```

会对 `/`、`/post/<slug>`、`/archive`、`/tags`、`/about`、`/admin/` 各开一个子进程，
用 jsdom 载入真实页面、执行真实 ES 模块，断言：

- 首屏结构（文章列表、面板、时间线、标签索引、关于卡片）
- 客户端路由（点链接 / `popstate` 后在 `/tags`、`/archive`、`/about`、404 之间的切换）
- 搜索提交、主题三态切换
- 文章页目录生成、评论表单、上下篇导航
- 后台：登录门禁、概览/文章/编辑器/设置/评论/媒体/备份面板渲染

### 为什么每个页面一个子进程

每个页面都要干净的 `window` 与模块实例。同进程复用会让模块级缓存的 DOM 引用
（如 `site/assets/ui.js` 里的 `el.view`）指向已销毁的文档。

### 模块是怎么加载的

`loader.mjs` 是一个 ESM resolve hook，把浏览器里的绝对路径 `/static/...`
映射到仓库中的 `static/...` 文件；`register.mjs` 负责注册它。
因此测试执行的是**部署时的同一份代码**，不存在「测试专用实现」。

依赖 jsdom 的解析顺序：`$KV_JSDOM_DIR` → `/tmp/domcheck` → `./node_modules` → `tests/frontend/node_modules`。

### 环境变量

| 变量 | 说明 |
| --- | --- |
| `KV_STATIC_ROOT` | `static/` 绝对路径（`run-dom-checks.mjs` 会自动设置） |
| `KV_JSDOM_DIR` | 含 `node_modules/jsdom` 的目录 |
| `KV_ADMIN_USER` | 后台冒烟测试使用的账号（默认 `admin`） |
| `KV_ADMIN_PASSWORD` | 对应密码（默认演示密码） |
