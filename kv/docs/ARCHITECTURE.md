# 架构与改动地图

## 一句话

一个进程、一个 SQLite 文件、两份静态前端；请求按 **路由 → 服务 → 仓储** 单向流动，
没有隐式全局状态，也没有「补丁模块」互相 import 的网。前端同理：
**入口 → 页面/面板 → 组件 → 共享库**，任何一层都能单独替换。

## 分层

| 层 | 目录 | 允许做什么 | 禁止做什么 |
| --- | --- | --- | --- |
| 路由 | `app/api/` | 解析请求、鉴权、校验入参、组装响应 | 写 SQL、写业务判断 |
| 服务 | `app/services/` | 领域规则：认证、文章生命周期、评论审核、媒体、备份 | 直接依赖 `Request`/`HTTPException` |
| 领域 | `app/domain/` | 框架无关的错误类型（状态码 + code） | 任何 I/O |
| 仓储 | `app/repositories/` | 参数化 SQL、事务边界内的读写 | 抛 HTTP 异常 |
| 核心 | `app/core/` | 配置、连接、迁移、密码/会话/限流等原语 | 业务语义 |
| 前端 | `static/` | 渲染与交互 | 保存密钥、内联脚本 |

依赖方向严格向下：`api → services → repositories → core`，`services/api` 可依赖 `domain`。
这些都是硬约束，连同安全红线、测试门槛、常见改动落点一起写进了
[`AGENTS.md`](../AGENTS.md)——人和 AI 代理都按同一份契约改代码。
需要跨层时通过函数参数传递，不引入循环依赖（旧仓库 `public.py` 与 `community.py` 互相 import 的问题在这里被消除）。

服务按领域拆分，一个文件一个主题：`auth.py`（会话与密码）、`posts.py`（文章与标签）、
`comments.py`（审核状态机）、`settings.py`（站点配置）、`media.py`（上传）、`backup.py`、
`markdown.py`、`feeds.py`。新增功能时先找对应服务，找不到再新建文件，而不是往 `api/` 里加分支。

### 错误契约

服务层只抛 `app/domain` 里的异常，`main.py` 统一映射成 HTTP：

```
ValidationError 400  validation_error      参数/业务校验失败
AuthRequired    401  unauthorized          未登录或会话过期
Forbidden       403  forbidden             权限不足、跨站写请求
NotFound        404  not_found             资源不存在
Conflict        409  conflict              slug 冲突等
PayloadTooLarge 413  payload_too_large     请求体过大
RateLimited     429  rate_limited + Retry-After
```

响应体固定为 `{"detail": "给用户看的一句话", "code": "机器判断用的标识"}`。
前端 `shared/js/api.js` 把 `code` 挂在 `ApiError` 上，页面据此分支，
**不要**用文案做判断。未匹配的路由、校验失败（Pydantic 422）也遵守同一结构。

## 请求生命周期

```
浏览器
  │  GET /api/posts?page=2
  ▼
main.create_app
  ├─ guard 中间件：请求体大小、安全响应头、X-Request-ID、耗时日志
  ├─ api/public.py:list_posts              只解析参数（Pydantic）
  │    └─ services/posts.public_list       分页语义、per_page 来源
  │         ├─ repositories/posts.list_published   参数化 SQL + 分页
  │         ├─ repositories/posts.tags_for         批量取标签，避免 N+1
  │         └─ services/posts.present              摘要、阅读时长、HTML
  └─ 出错时由 KVError 处理器输出 {detail, code}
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
- **无构建步骤**：原生 ES Module，部署即生效，不生成打包产物。
- **模块划分**（`static/`）：

```
shared/js/        与页面无关的纯工具，可单测
  dom.js          转义安全的 html`` 模板、查询助手、表单读值
  api.js          fetch 封装、ApiError（status/code）
  router.js       matchPath / matchRoute / createRouter（history + 点击拦截）
  format.js       日期、字节、查询串
  store.js        极简订阅容器
  theme.js        三态主题控制器

site/assets/
  app.js          入口：装配依赖、注册路由、套外壳
  ui.js           外壳：侧栏、顶栏、面包屑、面板、搜索、回顶
  data.js         数据访问（site/tags/recent 缓存 60s）
  components/     post-card · pagination · panel · toc · comments
  pages/          home · post · archive · tags · about

admin/assets/
  app.js          入口：认证门禁 + 面板路由
  auth.js         登录 / 首次初始化
  ui.js           内容挂载、导航高亮、toast、待审角标
  components/     form · media-picker · editor
  panels/         overview · posts · comments · media · settings · backup
```

  页面模块只返回 `{nav, breadcrumb, title, html, panel?, setup?, destroy?}`，
  外壳统一消费；因此新增页面不需要改动 `app.js` 以外任何共享代码，
  新增后台面板只需注册到 `PANELS`。
- **XSS 默认安全**：页面模板一律用 `shared/js/dom.js` 的 `html` 标签，插值自动转义；
  插入服务端渲染过的正文这类可信 HTML 时必须显式 `raw(...)`。
- **主题**：`theme.js` 在首帧前写入 `data-theme` / `data-theme-mode`，CSS 只切换变量，
  避免闪烁；三态（浅色 / 深色 / 跟随系统）存 `localStorage['kv-theme-mode']`。
  强调色来自后台设置，深色模式下自动与白色混合提亮。
- **图标**：`index.html` 内联一份 SVG sprite，用 `<use href="#i-…">` 引用，
  不加载 Font Awesome/CDN。
- **字体**：自托管在 `static/shared/fonts/`，入口 `fonts.css`。正文/UI 用 Noto Sans SC Variable，
  标题用 Noto Serif SC Variable（均 SIL OFL 1.1）。每个家族按 `unicode-range` 切成 101 个子集，
  浏览器只下载命中页面文字的块；`font-display: swap` 保证字体未到也能读。
  字体栈写在 `site.css` 的 `--font-sans` / `--font-heading` 与 `admin.css` 的 `--sans`，
  加载失败自动回退到 `system-ui` / PingFang / 微软雅黑。
  CSP 的 `font-src 'self'` 决定了**不能**换成外链字体；更新流程见 `static/shared/fonts/README.md`。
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
| 加一个字段到文章（如「系列」） | `core/schema.py` 追加迁移 → `repositories/posts.py` 读写 → `services/posts.validate/present` → `api/admin_posts.PostPayload` → `admin/assets/components/editor.js` |
| 加一个前台页面 | 新建 `site/assets/pages/x.js`（返回页面契约）→ `site/assets/app.js` 的 `routes` 加一行 → 如需 SEO，`main.py` 加 shell 路由 |
| 加一个后台面板 | 新建 `admin/assets/panels/x.js` → `admin/assets/app.js` 的 `PANELS` 注册 → `admin/index.html` 侧栏加按钮 |
| 加一个设置项 | `core/schema.DEFAULT_SETTINGS`（+ 需要公开时加进 `PUBLIC_SETTING_KEYS`）→ `api/admin_settings.SettingsPayload` → `admin/assets/panels/settings.js` |
| 改评论审核策略 | `services/comments.create` 的 `need_review` 判断（状态机在 `repositories/comments.py`） |
| 加一个 API 接口 | `api/` 新路由（复用 `deps.require_user`）→ 业务写在对应 `services/` 模块 → 错误直接抛 `domain` 异常 |
| 换皮肤/主题色 | `static/site/assets/site.css` 的变量段；强调色来自后台设置 |
| 换字体 | `static/shared/fonts/`（按其 README 更新子集与许可）+ 两个 CSS 的字体栈 |

## 测试策略

`tests/conftest.py` 为每个测试准备独立临时数据目录和干净数据库。
覆盖范围：

- `test_markdown.py`：语法正确性 + XSS/危险协议
- `test_auth.py`：初始化、登录、限流、同源校验、会话失效
- `test_posts_api.py`：发布流程、草稿隔离、slug 去重、分页/标签/搜索、feed/sitemap
- `test_comments.py`：审核开关、蜜罐、限流、批量操作
- `test_media_and_backup.py`：上传校验、读取、删除、备份往返、设置校验
- `test_errors.py`：错误契约（401/403/404/429 的 `code`）、页面外壳引用的模块入口
- `test_architecture.py`：架构护栏（api 不抛 HTTPException、服务层不 import 框架、仓储不反向依赖、
  页面/面板必须注册、shared/js 不依赖页面、无内联脚本与外链 CDN）
- `test_assets.py`：字体自托管（`fonts.css` 可达、`unicode-range` 分包、woff2 MIME）、页面不引用外部 CDN

前端测试（无需构建）：

```
node --test tests/frontend/unit.test.mjs        # 纯逻辑：转义、格式化、路由、API 错误
KV_JSDOM_DIR=/path/to/node_modules \
  node tests/frontend/run-dom-checks.mjs http://127.0.0.1:8080   # jsdom 真实渲染 6 个页面
```

`tests/frontend/dom-check.mjs` 通过自定义 ESM loader 把 `/static/*` 映射到磁盘，
所以断言的是**线上同一份代码**，不是为测试改写的副本。详见 `tests/frontend/README.md`。

新增接口时至少补一条「成功路径 + 一条拒绝路径」；新增页面至少打开一次 dom-check。
