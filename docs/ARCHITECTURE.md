# 仓库结构与维护约定

目标：每种职责只有一个明确落点；改动沿单向依赖，不让页面、存储、部署逻辑互相穿透。开始修改前先读本文件，变更后运行对应检查。

## 目录地图

```text
apps/                 实际由站点暴露的 KVM 页面和 @use 资源
  blog.kvm             博客前台
  admin.kvm            管理界面
  counter/guide/todo…  KVM_LC 语言/能力演示和测试样例
kvm.js + kvm/          KVM_LC 上游语言运行时（编译、解释、渲染、能力门）
server/serve.mjs       只负责 HTTP 外壳、静态资源白名单、后缀安全策略
api/                   FastAPI 应用与 HTTP API
scripts/               KVM 编译/构建 CLI，不含服务端业务逻辑
install.sh             Ubuntu/Debian VPS 部署入口
test/                  KVM_LC 回归测试与 DOM 测试替身
 docs/                 架构、接口和操作手册
```

`apps/` 中的 `blog.kvm`、`admin.kvm` 是产品页面；其余页面是语言回归演示，不是新的业务入口。运行时只提供 `.kvm/.kvs/.kvl`、VM 白名单模块和 API，不对外提供工具脚本或构建产物。

## 依赖方向（不可反向引用）

```text
浏览器 → server/serve.mjs → apps/* + kvm.js/kvm/*
浏览器 → Caddy → api/app.py → SQLite (data/blog.sqlite3)
install.sh → 系统依赖 / systemd / Caddy / 上述应用
scripts/、test/ → KVM 源码与 apps（仅离线开发，不进入运行时）
```

- KVM 页面只能使用 KVM_LC 自有语法，不写宿主 HTML/CSS/JS，也不访问原生浏览器 API；能力必须由 KVM 的能力层声明与门控。
- `server/serve.mjs` 是唯一公开静态文件策略入口；增加 `.js`/`.kvm` 等路由时要审查白名单和路径穿越风险，禁止以通配静态目录代替。
- API 是唯一业务数据入口；前端不能连接 SQLite。数据库访问只能由 FastAPI 执行。
- 安装脚本仅做主机部署编排。不得把站点业务、文章规则或数据库查询塞进 shell。
- `data/`、虚拟环境、构建目录和日志不纳入 Git；数据库结构变更要向后兼容或提供明确迁移步骤。

## 常见需求改哪里

| 需求 | 主要文件 | 同步检查 |
| --- | --- | --- |
| 改博客排版、首页文案 | `apps/blog.kvm` | `npm run check:pages`，浏览器预览 |
| 改管理界面 | `apps/admin.kvm` | `npm run check:pages` |
| 新增可复用页面样式/逻辑 | `apps/*.kvs` / `apps/*.kvl`，从页面 `@use` | `npm run check:pages` |
| 新增 API 路由/验证 | `api/app.py`（业务小而集中时） | Python 编译检查、手动 API 冒烟 |
| 改 SQLite 结构 | `api/app.py` 初始化段 | 先定义升级兼容策略，再验证新旧数据 |
| 改静态路由/安全头 | `server/serve.mjs` | `npm test`（服务器策略测试） |
| 改 KVM 语法/运行时 | `kvm/` 对应层；不要把逻辑堆到 `kvm.js` | `npm test`（完整语言回归） |
| 改 VPS 安装、证书、systemd | `install.sh` | `bash -n install.sh`，并审阅升级/重跑影响 |

## KVM 内核职责

- `core.js`：词表、错误类型、URL 清理、基础常量。
- `parser.js` / `mind.js`：页面结构/样式和 mind 语言解析、静态检查。
- `runtime.js`：与 DOM 无关的状态解释执行。
- `render.js`：IR 到 DOM/CSSOM 的唯一渲染边界。
- `caps.js`：浏览器能力实现与默认拒绝门控。
- `boot.js`：启动、路由、资源加载及错误界面。
- `codegen.js`：离线翻译出口；不用于站点运行路径。

新增语法时保持解析、解释执行、渲染/代码生成的语义一致；补回归测试，避免只修改一个阶段造成线上与离线行为不一致。

## 变更准则

1. 先定位职责，不要用“再加一个大文件”绕过现有模块边界。
2. 一个改动只解决一个主题；新依赖要说明为何现有模块不够。
3. 优先改原有职责模块；确需新增模块时，用单一职责命名，并在本地图和对应表登记。
4. 配置从一个地方读，避免默认值在前端、API、安装器里复制多份。
5. 修 bug 时增加可复现测试；不靠手工改生成文件解决源代码问题。
6. 引入数据库字段、后台权限或可写 API 前，先补认证、授权、输入校验和数据升级策略；不要把管理员密钥注入网页代码。
7. 仓库不存私钥、密码、生产数据库、编译产物或部署日志。

## 开发检查

```bash
npm test                  # KVM 语言 / 服务策略回归
npm run check:pages       # 检查全部线上 KVM 页面及拆分资源
npm run serve             # 本地站点预览
bash -n install.sh        # 安装脚本语法
python3 -m py_compile api/app.py
```

遇到线上问题时先检查：`journalctl -u quiet-ink-web -u quiet-ink-api -f`、`systemctl status quiet-ink-web quiet-ink-api caddy`、`/api/health`、`/opt/quiet-ink/data/` 权限和备份。升级前备份数据库；回滚应用代码不得回滚/覆盖数据目录。
