# 从 blog-l-ui 到 KV：这次搬了什么、丢了什么

旧仓库：[`Kazene1/blog-l-ui`](https://github.com/Kazene1/blog-l-ui)（Python 17.8k 行 + 前端 17.8k 行 + 4.7 MB 静态资源）
新仓库：本仓库（Python 2.7k 行 + 前端 1.4k 行 + 静态资源 107 KB）

## 结论先行

| 项目 | 旧 | 新 |
| --- | --- | --- |
| 后端 Python | 17 794 行，38 个文件 | 2 663 行，28 个文件（含 `__init__`） |
| 前端 JS/CSS | 17 836 行（admin.js 7.3k、blog.js 2.4k） | 1 641 行 |
| 静态资源 | 4.7 MB（含字体/世界地图/预览图） | 107 KB |
| 数据表 | 20 张，8 个「迁移函数」补丁 | 8 张，1 段声明式迁移 |
| 测试 | 6 个文件 | 40 项（Markdown/认证/文章/评论/媒体/备份） |

## 保留并重做的能力

| 旧实现 | 新实现 | 说明 |
| --- | --- | --- |
| `admin_core.py`（2090 行）登录/首设/仪表盘 | `api/auth.py` + `repositories/users.py` | 拆成认证与会话两件事；首设授权码改为文件/环境变量 |
| `admin_posts.py` 文章 CRUD | `api/admin_posts.py` + `services/article.py` | 校验逻辑从路由里抽出，可单测 |
| `public.py` 前台读接口 | `api/public.py` | 去掉访问统计、IP 记录、广告插入 |
| `comments.py`（600 行） | `api/{public,admin_comments}.py` + `repositories/comments.py` | 保留审核状态机、限流、蜜罐 |
| `media_store.py` + `thumbs.py` | `services/media.py` | 去掉分片上传、Telegram 存储、缩略图管线 |
| `site_config.py`（897 行） | `repositories/settings.py` + `api/admin_settings.py` | 只保留 16 个真正影响页面的键 |
| 备份/恢复（散落在 admin_core） | `services/backup.py` + `api/admin_ops.py` | 结构固定为 `format/version`，导入前校验 |
| `db.py`（774 行） | `core/db.py` + `core/schema.py` | 连接策略简化：按需连接 + WAL；迁移改为 `user_version` |
| `security.py`（907 行） | `core/security.py`（140 行） | scrypt、会话、限流三个原语 |
| `md.js`（浏览器端渲染） | `services/markdown.py` | 服务端渲染 + 全量转义，SEO 与安全同时改善 |
| `install.sh`（7.1k 行 bash） | `deploy/install.sh`（150 行） | 只做必要的四件事：用户、venv、systemd、Caddy |

## 删除的模块及原因

| 模块 | 旧行数 | 为什么删 |
| --- | --- | --- |
| `xray.py` | 997 | 在博客进程里下载并托管代理核心，与博客无关，安全面极大 |
| `cloudflare.py` / `admin_cf.py` | 409 + 640 | 绑定小黄云属于运维操作，放 Cloudflare 面板更合适 |
| `telegram.py` / `admin_storage.py` | ~700 | 第三方文件存储让备份与权限模型变复杂；本地磁盘足够个人博客 |
| `archive_sync.py` | 245 | 定时向 Wayback 提交，失败日志与重试都是维护负担 |
| `passkeys.py` / `admin_passkeys.py` | 317 + 300 | WebAuthn 依赖链长、恢复流程复杂；scrypt + 限流已够单管理员用 |
| `turnstile.py` | 261 | 需要外部站点密钥，且与自建评论限流重复 |
| `ads.py`、`community.py`（友链/相册）、`geo.py`、`visit_log` 统计 | ~1500 | 与「安静写作」的核心目标无关；需要时再作为独立插件加回 |
| `sensitive_words.py` | 421 | 手写繁简/同形字映射维护成本高；若要做简繁转换应使用 OpenCC 这类成熟库，而不是词表补丁 |
| `frontend_export.py`、`storage_migrate.py`、`archive_sync` 的进度页 | ~1200 | 一次性迁移工具，主体数据模型已经变了，没有复用价值 |
| `docs/archive/AUDIT*.md`、`SECURITY_REVIEW.md` | — | 描述的是旧实现；结论已浓缩进本仓库 README 的「安全模型」与 `ARCHITECTURE.md` |
| `admin/*.css` 五个叠加主题、`shared/world.svg`、字体 woff2 | 4.8 MB | 视觉重做，只保留一套设计变量 |

## 旧数据怎么办

新库的表结构是重新设计的，不自动兼容旧 `blog.db`。迁移路径：

1. 在旧站后台「备份」导出 JSON（或直接读旧库）。
2. 写一个一次性脚本，把旧 `posts`（`title/slug/content_md/summary/published_at`）、
   `comments`（`author/content/created_at/status`）、`settings` 映射到
   `services/backup.import_data` 期望的结构（参考 `BACKUP_VERSION = 1`）。
3. 调用 `POST /api/admin/restore` 导入，或直接写库后重启。

图片：把旧 `data/localmedia/*` 复制到新 `data/media/`，并按 `media` 表重建索引
（`filename / stored_name / mime / size / created_at`）；正文里的 `/media/<id>` 需要按新 id 重写。

如果旧站数据量很大，更稳妥的做法是先只迁文章与评论，站点设置在新后台重新填一遍。

## 界面：按 Chirpy 重建

第一版重构用的是自定义视觉；后来确认目标是
[`cpalau/chirpy-hugo`](https://github.com/cpalau/chirpy-hugo)（Chirpy 主题的 Hugo 移植），
于是前台按它的设计语言重写了一遍：

| 元素 | 做法 |
| --- | --- |
| 侧栏 | 260px 固定（≥1650px 300px），圆形头像 + 站点标题 + 斜体副标题 + 图标导航 + 底部工具条 |
| 顶栏 | 3rem 吸顶，面包屑 + 圆角搜索框，滚动时半透明模糊 |
| 主区 | 卡片列表：标题、两行摘要、日历/标签图标元信息，右侧封面图 |
| 面板 | 首页「最近更新 + 热门标签」，文章页「目录」（滚动高亮） |
| 归档 | 年份时间线与分隔点 |
| 主题 | 浅色 / 深色 / 跟随系统三态，颜色取自 Chirpy 的 light/dark 变量 |
| 图标 | 自绘内联 SVG sprite，替代 Font Awesome |

实现上是**重写**而不是搬运：Chirpy 是 Hugo 主题（Go 模板 + SCSS + Bootstrap + Font Awesome），
本项目没有前端构建链，所以只借用它的版式与配色变量，代码全部是新写的原生 CSS/JS。
Chirpy 为 MIT 许可，页脚保留「界面参考 Chirpy」的署名。

## 关于 OpenCC

旧仓库在 `sensitive_words.py` 里手写了繁体→简体字符映射表（用于关键词归一化）。
这次重构把该模块整体移除；如果将来要做「简繁切换 / 敏感词归一化」，
应直接依赖 [BYVoid/OpenCC](https://github.com/BYVoid/OpenCC)（`pip install opencc`），
把转换放在 `services/` 里作为一个纯函数，而不是继续维护字符表。

> OpenCC 是中文简繁转换库，不是 UI 框架或主题模板。本仓库的前台 UI 是全新重写的，
> 没有引用任何第三方界面模板。
