# 架构与改动地图

## 一句话

一个进程、一个 SQLite 文件、两份静态前端；请求按 **路由 → 服务 → 仓储** 单向流动，
没有隐式全局状态，也没有「补丁模块」互相 import 的网。

## 分层

| 层 | 目录 | 允许做什么 | 禁止做什么 |
| --- | --- | --- | --- |
| 路由 | `app/api/` | 解析请求、鉴权、校验入参、组装响应 | 写 SQL、拼 HTML 业务内容 |
| 服务 | `app/services/` | 领域规则：Markdown 渲染、slug、媒体类型、备份结构 | 直接依赖 `Request` |
| 仓储 | `app/repositories/` | 参数化 SQL、事务边界内的读写 | 抛 HTTP 异常 |
| 核心 | `app/core/` | 配置、连接、迁移、密码/会话/限流等原语 | 业务语义 |
| 前端 | `static/` | 渲染与交互 | 保存密钥、内联脚本 |

依赖方向严格向下：`api → services → repositories → core`。需要跨层时通过函数参数传递，
不引入循环依赖（旧仓库 `public.py` 与 `community.py` 互相 import 的问题在这里被消除）。

## 请求生命周期

```
浏览器
  │  GET /api/posts?page=2
  ▼
main.create_app
  ├─ guard 中间件：请求体大小、安全响应头
  ├─ api/public.py:list_posts        参数校验（FastAPI + Pydantic）
  │    └─ repositories/posts.list_published   参数化 SQL + 分页
  │         └─ repositories/posts.tags_for    批量取标签，避免 N+1
  └─ services/article.present         派生字段：摘要、阅读时长、HTML
```

页面外壳（`/`、`/post/{slug}`、`/admin`）由 `main.py` 返回静态 HTML，
`/post/{slug}` 会把标题/描述/OG 图片提前写进 `<head>`，其余内容由前端调 API 渲染。

## 数据模型

```
users ──< sessions
posts ──< post_tags
posts ──< comments
media（独立，文章用 cover / 正文链接引用）
settings（键值）
rate_events（限流计数，可随时清空）
```

- 迁移通过 `PRAGMA user_version` 顺序执行，见 `app/core/schema.py` 的 `MIGRATIONS`。
  **只追加**：修改历史条目会让已部署的库与代码不一致。
- 默认设置在 `DEFAULT_SETTINGS`，启动时用 `INSERT … ON CONFLICT DO NOTHING` 补齐；
  前台只暴露 `PUBLIC_SETTING_KEYS`。
- 删除文章时级联删除标签和评论（`ON DELETE CASCADE` + `PRAGMA foreign_keys=ON`）。

## 安全边界

| 面 | 措施 | 位置 |
| --- | --- | --- |
| 密码 | scrypt + 每用户 salt，参数写在哈希串里 | `core/security.py` |
| 会话 | 32 字节 token，库内只存 SHA-256；HttpOnly/SameSite/Secure | `repositories/users.py` |
| CSRF | 写请求校验 `Origin`/`Referer` 与 Host 一致 | `api/deps.ensure_same_origin` |
| 限流 | SQLite 固定窗口，多 worker 共享 | `core/security.rate_limit` |
| XSS | Markdown 先整体转义再白名单生成；CSP 禁内联脚本 | `services/markdown.py`、`main.py` |
| 路径穿越 | 媒体路径解析后必须在 `data/media` 内 | `services/media.path_of` |
| 上传伪造 | 魔术字节判定类型，文件名重新生成 | `services/media.save_upload` |
| 请求体膨胀 | `Content-Length` 预检，按路由分档 | `main.py` guard 中间件 |

## 前端

- **版式**：参考 Chirpy（MIT）——左侧 260px 固定侧栏（≥1650px 变 300px），内含圆形头像、
  站点标题、斜体副标题、带图标的导航、底部主题/社交按钮；主区依次是 `3rem` 吸顶顶栏
  （面包屑 + 搜索框）、内容列（`max-width: 75%`）与右侧面板（25%）。
- **页面**：`/`（首页卡片列表 + 最近更新/热门标签面板）、`/archive`（时间线）、
  `/tags`（标签索引）、`/about`、`/post/{slug}`（正文 + 右侧目录）、`/?tag=`、`/?q=`。
- **无构建步骤**：`static/site/index.html` + `assets/{site.css,app.js,theme.js}`；
  后台同理。部署即生效，不生成打包产物。
- **主题**：`theme.js` 在首帧前写入 `data-theme` / `data-theme-mode`，CSS 只切换变量，
  避免闪烁；三态（浅色 / 深色 / 跟随系统）存 `localStorage['kv-theme-mode']`。
  强调色来自后台设置，深色模式下自动与白色混合提亮。
- **图标**：`index.html` 内联一份 SVG sprite，用 `<use href="#i-…">` 引用，
  不加载 Font Awesome/CDN。
- **目录**：文章正文的 `h2/h3` 由前端补 `id` 并生成目录，`IntersectionObserver` 高亮当前小节；
  标题不足两个时不显示目录，面板回退为「最近更新」。
- **路由**：History API；站内链接统一拦截，仅接管前台路径（`/admin`、`/static`、`/media`、
  `/api`、feed 除外）。
- **可访问性**：跳转语义、`aria-current`、`aria-expanded`、可见焦点环、`prefers-reduced-motion`、
  打印样式（隐藏侧栏/面板/评论）。
- **CSP** 为 `script-src 'self'`，因此**任何**内联 `<script>` 或 `onclick=` 都会失效；
  需要交互就往 `assets/*.js` 里加。

## 常见改动怎么做

| 需求 | 改哪里 |
| --- | --- |
| 加一个字段到文章（如「系列」） | `schema.py` 追加迁移 → `repositories/posts.py` 读写 → `services/article.validate/present` → `api/admin_posts.PostPayload` → 后台编辑器表单 |
| 加一个前台页面 | `static/site/assets/app.js` 的路由分支 + `main.py` 里的 shell 路由（如需 SEO meta） |
| 加一个设置项 | `schema.DEFAULT_SETTINGS`（+ 需要公开时加进 `PUBLIC_SETTING_KEYS`）→ `api/admin_settings.SettingsPayload` → 后台设置表单 |
| 换评论审核策略 | `repositories/comments.py` 状态机 + `api/public.create_comment` 的 `need_review` 判断 |
| 新增后台面板 | `static/admin/assets/admin.js` 的 `switchPanel` 分支 + `api/` 新路由（记得 `deps.require_user`） |

## 测试策略

`tests/conftest.py` 为每个测试准备独立临时数据目录和干净数据库。
覆盖范围：

- `test_markdown.py`：语法正确性 + XSS/危险协议
- `test_auth.py`：初始化、登录、限流、同源校验、会话失效
- `test_posts_api.py`：发布流程、草稿隔离、slug 去重、分页/标签/搜索、feed/sitemap
- `test_comments.py`：审核开关、蜜罐、限流、批量操作
- `test_media_and_backup.py`：上传校验、读取、删除、备份往返、设置校验

新增接口时至少补一条「成功路径 + 一条拒绝路径」。
