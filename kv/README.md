# KV

**一个可以长期维护的个人博客**：FastAPI + SQLite + 原生 HTML/CSS/JS，无前端构建链、无重型中间件。
由旧仓库 [blog-l-ui](https://github.com/Kazene1/blog-l-ui) 重构而来（后端 17.8k 行 → 3.1k 行），
功能只保留真正每天会用到的部分。前后端都按「一层一件事」拆分：后端 `路由 → 服务 → 仓储 → 核心`，
前端 `入口 → 页面/面板 → 组件 → 共享库`；新增功能是「加一个文件」，不是「往大文件里塞分支」。
细节见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)，
**改动前请先读 [`AGENTS.md`](AGENTS.md)** —— 那是人机共用的维护契约（分层不变量、安全红线、测试门槛、常见改动落点）。

- 前台：[Chirpy](https://github.com/cpalau/chirpy-hugo) 风格布局 —— 固定左侧栏（头像 / 导航 / 社交图标）、
  面包屑 + 搜索顶栏、卡片式文章列表、右侧「最近更新 / 热门标签」面板、文章页粘性目录；
  支持浅色 / 深色 / 跟随系统三态。功能覆盖文章列表、归档时间线、标签页、搜索、评论（可审核）、RSS、sitemap
- 字体：自托管 **Noto Sans SC（思源黑体，正文/UI）+ Noto Serif SC（思源宋体，标题）**，
  中英文同族、字重齐全，按 `unicode-range` 切子集按需加载；不走任何字体 CDN
- 后台：初始化 / 登录、Markdown 编辑器与预览、草稿与发布、评论审核、媒体库、站点设置、备份恢复
- 工程：66 项后端测试 + 前端单测/DOM 冒烟、CSP 与安全响应头、SQLite 固定窗口限流、scrypt 密码哈希、会话 Cookie、
  全栈维护契约 [`AGENTS.md`](AGENTS.md)
- 舍弃（旧仓库的补丁式模块）：Xray 代理、Cloudflare DNS、Telegram 存储、Wayback 提交、Passkey、
  Turnstile、广告位、访问统计/IP 地理、敏感词库；原因与对应关系写在 [`docs/MIGRATION.md`](docs/MIGRATION.md)

---

## 快速开始（本地）

```bash
git clone https://github.com/Kazene1/KV.git
cd KV
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt

KV_DEV=1 python -m app.cli serve        # http://127.0.0.1:8080
```

首次打开 `http://127.0.0.1:8080/admin`：

1. 终端里取出授权码：`python -m app.cli setup-token`
2. 在初始化页面填入授权码、用户名、密码（至少 10 位，含字母和数字）
3. 进入后台写文章，发布后前台即可看到

也可以完全跳过 Web 初始化：

```bash
python -m app.cli create-admin --username me        # 交互式输入密码
```

## 部署（Debian / Ubuntu）

```bash
curl -fsSL https://raw.githubusercontent.com/Kazene1/KV/main/deploy/install.sh | sudo bash
```

脚本会创建 `kv` 系统用户、`/opt/kv` 目录、venv、systemd 服务，并安装配置 Caddy 自动 HTTPS，
最后打印站点地址与初始化授权码。可选环境变量：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `KV_DOMAIN` | 交互输入 / nip.io | 博客域名 |
| `KV_DIR` | `/opt/kv` | 安装目录 |
| `KV_BRANCH` | `main` | 拉取的分支 |
| `KV_SKIP_CADDY` | `0` | 已用 Nginx 时设为 `1` |

手动部署：`deploy/kv.service`（systemd 单元，已含 `ProtectSystem` 等加固）与
`deploy/Caddyfile`（反向代理、HSTS、静态资源缓存）。数据全部在 `KV_DATA_DIR`（默认 `./data`）：

```
data/
├── kv.db          SQLite 数据库（WAL）
├── kv.db-wal/-shm WAL 日志，运行中存在
├── media/         上传的图片
└── setup_token    首次初始化授权码（0600）
```

升级：重新执行安装脚本即可，`data/` 不会被改动。备份：后台「备份」页导出 JSON，
或直接打包 `data/` 目录。

## 配置

全部通过环境变量，完整列表见 [`.env.example`](.env.example)。常用项：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `KV_DATA_DIR` | `./data` | 数据目录 |
| `KV_PORT` / `KV_HOST` | `8080` / `0.0.0.0` | 监听地址 |
| `KV_BEHIND_PROXY` | `1` | 信任 `X-Forwarded-*`（放在 Caddy/Nginx 后） |
| `KV_SECURE_COOKIE` | `1` | 会话 Cookie 仅 HTTPS；本地开发设 `0` 或 `KV_DEV=1` |
| `KV_SESSION_TTL_HOURS` | `168` | 会话有效期 |
| `KV_MAX_UPLOAD_MB` | `8` | 单张图片上限 |
| `KV_LOGIN_LIMIT` / `KV_LOGIN_WINDOW` | `8` / `300` | 登录限流（次数 / 秒） |
| `KV_COMMENT_LIMIT` / `KV_COMMENT_WINDOW` | `5` / `600` | 评论限流 |

站点标题、副标题、侧栏头像（填媒体库地址，留空则显示站点名首字母）、强调色、页脚、备案号、
评论开关等运行期设置在后台「设置」页维护，存于数据库。

## 命令行

```bash
python -m app.cli serve [--host] [--port]   # 启动服务（等价 uvicorn app.main:app）
python -m app.cli create-admin --username me
python -m app.cli reset-password --username me
python -m app.cli setup-token               # 打印首次初始化授权码
```

## 开发与测试

```bash
python -m pytest                         # 66 项：认证、文章、评论、媒体、备份、Markdown、错误契约
ruff check app tests                     # 静态检查

node --test tests/frontend/unit.test.mjs # 前端纯逻辑：转义、格式化、路由、API 错误
npm i jsdom                              # 仅 DOM 冒烟测试需要（无需进仓库）
KV_JSDOM_DIR="$PWD/node_modules" \
  node tests/frontend/run-dom-checks.mjs http://127.0.0.1:8080   # 用真实模块渲染 6 个页面
```

前端测试直接 import `static/` 下的同一份代码（自定义 ESM loader 把 `/static/*` 指向磁盘），
不维护第二套实现。说明见 [`tests/frontend/README.md`](tests/frontend/README.md)。

约定：

- 新增功能按 `app/api`（HTTP 层）→ `app/services`（领域规则）→ `app/repositories`（SQL）落位，
  不在路由里写 SQL，也不在仓储里做 HTTP 校验。错误统一抛 `app/domain` 的异常，
  由 `app/main.py` 映射成 `{detail, code}`，路由里不写 `HTTPException`。
- 表结构变更只往 `app/core/schema.py` 的 `MIGRATIONS` 末尾追加，不改历史条目。
- 前台 HTML 里**不允许内联脚本**（CSP 为 `script-src 'self'`），交互逻辑放 `static/*/assets/*.js`。
- 前端新增页面 = `site/assets/pages/<名字>.js` + `app.js` 路由表加一行；
  新增后台面板 = `admin/assets/panels/<名字>.js` + `PANELS` 注册 + 侧栏按钮。
  模板一律用 `shared/js/dom.js` 的 `html` 标签（自动转义），插入可信 HTML 时才用 `raw()`。

### 目录速览

```
app/
  main.py           装配：中间件、错误映射、页面外壳、feed
  api/              路由（deps · auth · public · admin_*）—— 只解析与组装
  domain/errors.py  与框架无关的错误类型（状态码 + code）
  services/         auth · posts · comments · settings · media · backup · markdown · feeds
  repositories/     参数化 SQL，一个实体一个文件
  core/             配置、连接、迁移、安全原语、Markdown 渲染基座
static/
  shared/js/        dom · api · router · format · store · theme（可单测）
  site/             index.html + assets/{app,ui,data}.js + components/ + pages/
  admin/            index.html + assets/{app,auth,ui}.js + components/ + panels/
tests/              后端 pytest（含 test_errors.py 错误契约）+ frontend/（Node + jsdom）
```

## API 速查

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/site` | 站点公开设置 |
| GET | `/api/posts?page=&tag=&q=` | 已发布文章分页 |
| GET | `/api/posts/{slug}` | 文章详情（含 HTML 与评论） |
| GET | `/api/tags` | 标签云 |
| POST | `/api/comments` | 发表评论（限流 + 蜜罐） |
| GET | `/media/{id}` | 读取图片 |
| POST | `/api/auth/setup` \| `/api/auth/login` \| `/api/auth/logout` | 认证 |
| GET/POST/PUT/DELETE | `/api/admin/posts…` | 文章管理 |
| GET/PUT/POST/DELETE | `/api/admin/comments…` | 评论审核 |
| GET/POST/DELETE | `/api/admin/media…` | 媒体库 |
| GET/PUT | `/api/admin/settings` | 站点设置 |
| GET | `/api/admin/backup` | 导出备份 |
| POST | `/api/admin/restore` | 恢复备份 |

后台接口全部要求有效会话，且写请求会校验 `Origin`（CSRF 防护）。`/api/docs` 仅在 `KV_DEV=1` 时开放。

## 安全模型（要点）

- 密码 scrypt（N=16384, r=8, p=1）+ 随机 salt；会话 token 只存 SHA-256 摘要，HttpOnly + SameSite=Lax。
- 所有 SQL 参数化；媒体路径解析后必须仍在 `data/media` 内（防路径穿越）。
- 上传只认魔术字节（PNG/JPEG/GIF/WebP），文件名重新生成，拒绝 SVG 等可执行内容。
- Markdown 渲染先全量 HTML 转义，再按白名单生成标签；`javascript:` 等协议直接丢弃。
- 响应头：CSP、`X-Content-Type-Options`、`X-Frame-Options: DENY`、Referrer-Policy、Permissions-Policy。
- 登录/评论限流存 SQLite，多 worker 下共享同一份计数。

已知边界：单管理员模型（无 RBAC 多用户）、图片不做缩略图、备份不含图片二进制、
未内置 WAF/防盗链。需要这些能力时请在上游（Caddy/Nginx/Cloudflare）处理，而不是继续往应用里塞补丁。

## 目录

```
app/
├── main.py            应用装配：中间件、页面外壳、RSS/sitemap、异常处理
├── cli.py             命令行
├── core/              配置 / 数据库 / 迁移 / 安全原语
├── repositories/      SQL 访问：posts、comments、media、settings、users
├── services/          领域逻辑：Markdown、文章、媒体、备份、订阅
└── api/               HTTP 路由：public、auth、admin_*
static/
├── site/              前台（index.html + assets）
├── admin/             后台（index.html + assets）
└── shared/            favicon、共享 JS、自托管字体（fonts/）
tests/                 66 项 pytest + frontend/（Node + jsdom）
deploy/                install.sh、kv.service、Caddyfile
```

## 致谢

- 界面版式与配色参考 [Chirpy](https://github.com/cpalau/chirpy-hugo)（Jekyll/Hugo 主题，MIT）：
  本项目没有引用它的 HTML/SCSS/构建产物，而是用原生 CSS 变量与自绘 SVG 图标重建同样的布局语言
  （260px 侧栏、3rem 顶栏、卡片列表、右侧面板、目录）。
- 图标为内联 SVG，不依赖 Font Awesome 或任何 CDN。
- 字体：[Noto Sans SC](https://fonts.google.com/noto/specimen/Noto+Sans+SC) 与
  [Noto Serif SC](https://fonts.google.com/noto/specimen/Noto+Serif+SC)（Google / Adobe 思源系列），
  许可 SIL Open Font License 1.1，原文见 `static/shared/fonts/*/LICENSE.txt`。
  字体文件原样复制，仅按 Unicode 区间分包，未做任何字形修改。

## 许可

[MIT](LICENSE)
