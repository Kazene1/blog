# AGENTS.md — 全栈维护契约

> 这份文件是给**人和 AI 代理**共用的作业规范。它描述的是「改动必须长成什么样」，
> 而不是「代码现在长什么样」。改代码前先读这里和 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)，
> 两者冲突时以本文件的不变量为准，并顺手把不一致的地方修掉。

## 0. 五分钟上手

```bash
python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements-dev.txt
KV_DEV=1 python -m app.cli serve          # http://127.0.0.1:8080
python -m pytest                          # 66 项
ruff check app tests
node --test tests/frontend/unit.test.mjs  # 前端纯逻辑，无依赖
```

后端入口 `app/main.py`（只做装配），前端入口 `static/site/assets/app.js` 与
`static/admin/assets/app.js`（只做接线）。

## 1. 不可违反的架构不变量

### 后端

```
api/ ──► services/ ──► repositories/ ──► core/
  │            │
  └────────────┴──► domain/   （纯错误类型，谁都能用，不含 I/O）
```

| 规则 | 判定方式 |
| --- | --- |
| 路由只做「解析请求 / 鉴权 / 组装响应」 | `app/api/*.py` 里不应出现 SQL、不应出现业务分支（`if 评论未开启` 之类） |
| 业务规则写进 `services/`，一个文件一个领域 | 新增功能先找现有 service；找不到再建文件，不要往 `api/` 加分支 |
| SQL 只在 `repositories/`，必须参数化 | 出现字符串拼接 SQL 即视为缺陷 |
| 服务层不得 import `fastapi` / `Request` / `HTTPException` | 领域错误用 `app/domain` 的异常，`main.py` 统一映射 |
| `core/` 只放原语（配置、连接、迁移、密码、限流、Markdown 基座） | 不出现「文章」「评论」这类业务名词 |

错误契约（前端按 `code` 分支，禁止解析文案）：

```
ValidationError 400 validation_error · AuthRequired 401 unauthorized · Forbidden 403 forbidden
NotFound 404 not_found · Conflict 409 conflict · PayloadTooLarge 413 payload_too_large
RateLimited 429 rate_limited（带 Retry-After）
```

### 前端

```
app.js（接线） ──► pages/ · panels/ ──► components/ ──► shared/js/ ──► 浏览器 API
```

| 规则 | 判定方式 |
| --- | --- |
| 页面/面板不直接写 DOM 查询之外的外壳逻辑 | 面包屑、面板、导航高亮由 `ui.js` 统一处理 |
| 前台页面必须返回页面契约 | `{ nav, breadcrumb, title, description, html, panel?, setup?, destroy? }` |
| 后台面板必须导出 `{ title, render(ctx, options) }` | `render` 返回 `{ html, setup? }` |
| 组件是可复用的纯渲染函数 | 输入数据 → 返回 `html` 模板；数据请求留在 page/panel 层 |
| `shared/js/` 不依赖具体页面 | 可以单独被 `node --test` 导入 |
| 新增页面 = `pages/x.js` + `app.js` 路由表一行 | 不允许改共享层来「适配」某个页面 |
| 新增面板 = `panels/x.js` + `PANELS` 注册 + 侧栏按钮 | 同上 |

**模板安全**：一律用 `shared/js/dom.js` 的 `html` 标签模板，插值自动转义。
只有「服务端已经渲染并消毒过的 HTML」（如 `post.content_html`）才允许 `raw(...)`，
并在调用处写明理由。

## 2. 安全红线（任何改动都不得突破）

- CSP 为 `script-src 'self'`：**禁止**内联 `<script>`、`onclick=`、`javascript:` URL、外部 CDN（含字体、图标）。
- 所有写请求都经过 `deps.ensure_same_origin`（CSRF）；新路由不要绕开它。
- 上传必须走 `services/media.save_upload`（魔术字节判定 + 重命名），不要自己写文件落盘逻辑。
- 媒体读取只能用 `media.path_of`，禁止把用户输入直接拼进文件系统路径。
- Markdown 渲染必须经过 `services/markdown`，不要在前端引入 Markdown 解析库或 `innerHTML` 原文。
- 新增受保护的后台接口，第一个参数一律 `user = deps.require_user(request)`。

## 3. 数据与迁移

- 表结构变更只往 `app/core/schema.py` 的 `MIGRATIONS` **末尾追加**，绝不修改历史条目
  （已部署的库靠 `PRAGMA user_version` 顺序执行）。
- 新的默认设置加进 `DEFAULT_SETTINGS`；要暴露给前台才加进 `PUBLIC_SETTING_KEYS`。
- 备份格式变更要抬 `BACKUP_VERSION`，并在 `services/backup.import_data` 保留旧版本读取分支。
- 删除数据必须考虑外键级联（文章 → 标签 / 评论）。

## 4. 静态资源与字体

- 字体自托管在 `static/shared/fonts/`，入口 `fonts.css`；正文 Noto Sans SC，标题 Noto Serif SC，
  均为 SIL OFL 1.1。**不要**改成 Google Fonts 等外链（CSP 会拦，且国内可用性差）。
- 字体按 `unicode-range` 切子集，新增字体时保持同样做法，避免一次拉 5 MB。
- 图标用 `index.html` 里的内联 SVG sprite（`<use href="#i-…">`），不引入图标字体。
- 新增静态资源放在 `static/` 下按 `shared / site / admin` 归类，不要放仓库根目录。

## 5. 测试门槛（提交前必须全绿）

```bash
python -m pytest                            # 65+ 项
ruff check app tests
node --test tests/frontend/unit.test.mjs    # 9 项
KV_JSDOM_DIR=<含 jsdom 的 node_modules> \
  node tests/frontend/run-dom-checks.mjs http://127.0.0.1:8080   # 6 个页面
```

- `tests/test_architecture.py` 是**架构护栏**：分层穿透、CSP 内联、外链 CDN、页面/面板忘记注册都会直接失败。
  不要为了通过而放宽它——它拦的正是「能跑但长歪」的改法。
- 新增接口：至少一条成功路径 + 一条拒绝路径（状态码与 `code` 都要断言）。
- 新增页面/面板：`tests/frontend/run-dom-checks.mjs` 的 `pages` 列表加一项，并写最小断言。
- 修 bug：先写能复现的测试，再改实现（例如 `test_neighbours_work_for_same_second_posts`）。
- 不要为了让测试变绿而放宽断言或跳过用例；如果契约确实要变，同步改 `test_errors.py` 与本文档。

## 6. AI 代理的工作方式

1. **先读后写**：`AGENTS.md` → `docs/ARCHITECTURE.md` → 目标模块及其调用方。
2. **小步提交**：一次只改一个领域，提交信息用 `type(scope): 说明`（如 `fix(posts): …`）。
3. **不要另起一套**：已有 `shared/js/api.js`、`html` 模板、`deps.require_user`、`domain` 错误时，
   直接复用；发现重复实现应当合并，而不是并存。
4. **不要猜测 API 结构**：以 `app/api/*.py` 的返回值为准；前端字段改动同步改
   `services/*.present()` 与相关页面。
5. **不要引入构建链**：不加 webpack/vite/TypeScript/前端框架；原生 ES Module 直接上线。
6. **不要重写架构**：分层是刻意设计。觉得别扭时，先在 `docs/ARCHITECTURE.md` 写清问题与方案，
   再动代码。
7. **保持中文注释与文案风格**：注释解释「为什么」，不复述「做了什么」。
8. **改动完必须跑第 5 节的四条命令**，并在提交信息里说明验证方式。

## 7. 常见改动速查

| 需求 | 落点 |
| --- | --- |
| 加文章字段（如「系列」） | `core/schema.py`（追加迁移）→ `repositories/posts.py` → `services/posts.validate/present` → `api/admin_posts.PostPayload` → `admin/.../components/editor.js` |
| 加前台页面 | `site/assets/pages/x.js` + `site/assets/app.js` 路由一行（需要 SEO 时再在 `main.py` 加 shell） |
| 加后台面板 | `admin/assets/panels/x.js` + `admin/assets/app.js` 的 `PANELS` + `admin/index.html` 侧栏按钮 |
| 加设置项 | `core/schema.DEFAULT_SETTINGS` → `api/admin_settings.SettingsPayload` → `admin/.../panels/settings.js` |
| 改评论审核 | `services/comments.create`（策略）与 `repositories/comments.py`（状态机） |
| 加 API 接口 | `api/` 新路由 → 业务进 `services/` → 错误抛 `domain` 异常 |
| 换主题色/皮肤 | `site/assets/site.css` 变量段；强调色由后台设置覆盖 `--accent` |
| 换字体 | `static/shared/fonts/`（按其 README 操作）+ `site.css` / `admin.css` 的字体栈 |

## 8. 反模式清单（见到就改）

- 在 `api/` 里写 SQL、写 `HTTPException`、写 `if 站点设置…` 业务分支。
- 在 `services/` 里 import `fastapi` 或访问 `Request`。
- 前端用字符串拼 `innerHTML` 而不经过 `html` 模板（转义靠人肉）。
- 同一个接口在两个模块各写一份 `fetch` 封装。
- 为了「省事」把页面逻辑塞回 `app.js`，或新增 `utils.js` 当垃圾桶。
- 修改历史迁移、给已部署表直接 `ALTER` 后不写迁移。
- 引入外链字体 / CDN / 图标字体 / 前端框架。
- 提交里同时混入「重构 + 功能 + 换皮」三类改动。
