# Quiet Ink 博客一键部署

为 `Kazene1/blog` 提供轻量自托管博客骨架：**FastAPI + SQLite + 原生 KVM_LC 虚拟机 + Caddy + systemd**。博客与管理入口分开（`/` 和 `/admin/`），前台采用 Void 风格的克制留白、清晰排版和文章卡片；没有部署进度页面。管理入口底层沿用参考项目的 FastAPI/SQLite、systemd 与反向代理思路，但实现保持小而可审计，不复制其复杂子系统。

## 一键安装（Ubuntu / Debian）

在 VPS 上执行安装命令，脚本会询问使用自有域名还是 nip.io，并分别配置博客和管理后台域名：

```bash
curl -fsSL https://raw.githubusercontent.com/Kazene1/blog/main/install.sh | sudo bash
```

自有域名需将两个域名（例如 `blog.example.com` 与 `admin.example.com`）解析到 VPS；选择 nip.io 时会自动检测公网 IPv4 并生成 `blog.<IP>.nip.io` / `admin.<IP>.nip.io`。两种方式都要求 TCP 80/443 入站可达，Caddy 会自动申请和续期 HTTPS 证书。脚本从 GitHub 拉取程序、安装 Python/Node/Caddy、创建 systemd 服务；SQLite 文件及管理员 API Token 文件位于 `/opt/quiet-ink/data/`。部署完成后应妥善保存 Token。

无交互安装可设置 `BLOG_DOMAIN_MODE=1 BLOG_DOMAIN=blog.example.com ADMIN_DOMAIN=admin.example.com`，nip.io 使用 `BLOG_DOMAIN_MODE=2`。也可用 `BLOG_BRANCH` 指定下载分支，`BLOG_HOME` 修改安装目录。服务名 `quiet-ink-web`、`quiet-ink-api`；日志用 `journalctl -u quiet-ink-web -u quiet-ink-api -f` 查看。升级前先备份数据目录。卸载前自行备份并停止服务，脚本不会自动删除数据。

## 架构与当前范围

- **KVM_LC**：页面源文件仅使用 `.kvm/.kvs/.kvl`，通过虚拟机引导、编译与渲染；`/admin/` 载入独立的管理页，`/` 载入博客页。内核源自 [Kazene1/KVM-LC](https://github.com/Kazene1/KVM-LC)，保留其原有许可。
- **Void 风格**：博客首页按 [Daucloud/hugo-theme-void](https://github.com/Daucloud/hugo-theme-void) 实际模板与样式重新用 KVM_LC 编写：顶栏导航、居中个人介绍与胶囊菜单、年份归档、文章卡片、日期/标签和蓝色强调色；不是 Hugo/Tailwind 构建产物，也不加载其 HTML/CSS/JS。
- **API / DB**：`api/` 独立管理 FastAPI 与依赖；健康检查 `/api/health`、已发布文章读取 `/api/articles`、Token 保护的文章创建 `/api/admin/articles`；数据库为 SQLite，服务以专用 `quiet-ink` 系统账户运行。
- **限制**：这是可运行的部署起点和管理页 UI，不是对参考博客的完整复刻。登录页面、编辑器、会话/RBAC、动态文章前台与媒体/备份管理尚未完成；当前管理 API 使用部署时生成的 bearer 风格 `X-Admin-Token` 请求头，暂不应当作完整生产级 CMS。不要把 Token 放入公共客户端。
- 目标安装系统当前为 Ubuntu/Debian；不承诺其他发行版。TLS 自动证书由 Caddy 在 DNS 正确且端口可达时申请。

## 本地开发与检查

```bash
npm test                  # KVM 运行时、路由和安全策略回归
npm run check:pages        # 校验全部 KVM 页面（包括 @use 拆分文件）
npm run serve              # 博客预览
```

打开 `http://localhost:8080/`（博客）或 `http://localhost:8080/admin/`（管理页）。API 需先安装 `api/requirements.txt`，再以 `uvicorn api.app:app --host 127.0.0.1 --port 8081` 启动。目录职责、改动地图和提交检查见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。
