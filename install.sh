#!/usr/bin/env bash
set -Eeuo pipefail
# Quiet Ink · Ubuntu/Debian · FastAPI + SQLite + KVM_LC + Caddy
[[ $EUID -eq 0 ]] || { echo '请使用 sudo 执行。'; exit 1; }
[[ -r /etc/os-release ]] || { echo '无法识别操作系统。'; exit 1; }
. /etc/os-release
[[ ${ID:-} == ubuntu || ${ID:-} == debian ]] || { echo '当前一键安装脚本支持 Ubuntu / Debian。'; exit 1; }

REPO=${BLOG_REPO:-https://github.com/Kazene1/blog}
BRANCH=${BLOG_BRANCH:-main}
ROOT=${BLOG_HOME:-/opt/quiet-ink}
DATA="$ROOT/data"
MODE=${BLOG_DOMAIN_MODE:-}
BLOG_DOMAIN=${BLOG_DOMAIN:-}
ADMIN_DOMAIN=${ADMIN_DOMAIN:-}
LE_EMAIL=${LE_EMAIL:-}

if [[ -r /dev/tty ]]; then
  echo 'Quiet Ink 博客部署设置'
  if [[ -z $MODE ]]; then
    read -rp '域名方式：[1] 自有域名 [2] 使用 nip.io（自动检测服务器公网 IPv4） (1/2): ' MODE </dev/tty
  fi
  if [[ $MODE == 1 ]]; then
    [[ -n $BLOG_DOMAIN ]] || read -rp '博客域名（例如 blog.example.com）: ' BLOG_DOMAIN </dev/tty
    [[ -n $ADMIN_DOMAIN ]] || read -rp '管理后台域名（例如 admin.example.com）: ' ADMIN_DOMAIN </dev/tty
    [[ -n $LE_EMAIL ]] || read -rp '证书通知邮箱（可留空）: ' LE_EMAIL </dev/tty
  elif [[ $MODE == 2 ]]; then
    :
  else
    echo '请输入 1 或 2。'; exit 1
  fi
else
  MODE=${MODE:-2}
fi

if [[ $MODE == 2 ]]; then
  echo '正在检测公网 IPv4（nip.io 需要公网可达地址）…'
  PUBLIC_IP=$(curl -4fsS --max-time 12 https://api.ipify.org || true)
  if [[ ! $PUBLIC_IP =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
    echo '无法检测公网 IPv4。请设置 BLOG_DOMAIN_MODE=1 并提供自有域名，或检查服务器网络。'; exit 1
  fi
  BLOG_DOMAIN="blog.${PUBLIC_IP}.nip.io"
  ADMIN_DOMAIN="admin.${PUBLIC_IP}.nip.io"
elif [[ $MODE != 1 ]]; then
  echo 'BLOG_DOMAIN_MODE 必须为 1（自有域名）或 2（nip.io）。'; exit 1
fi

valid_domain() { [[ $1 =~ ^[A-Za-z0-9.-]+$ && $1 != .* && $1 != *. ]]; }
valid_domain "$BLOG_DOMAIN" && valid_domain "$ADMIN_DOMAIN" || { echo '博客域名或管理域名格式无效。'; exit 1; }
[[ $BLOG_DOMAIN != "$ADMIN_DOMAIN" ]] || { echo '博客域名与管理域名必须不同。'; exit 1; }

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y ca-certificates curl tar gzip iproute2 python3 python3-venv python3-pip nodejs
install -d -m 755 "$ROOT" "$DATA"
ARCHIVE=$(mktemp)
trap 'rm -f "$ARCHIVE"' EXIT
curl -fL --retry 3 "https://codeload.github.com/Kazene1/blog/tar.gz/refs/heads/${BRANCH}" -o "$ARCHIVE"
# Keep persistent data on upgrades; replace only application code.
find "$ROOT" -mindepth 1 -maxdepth 1 ! -name data -exec rm -rf -- {} +
tar -xzf "$ARCHIVE" --strip-components=1 -C "$ROOT"
python3 -m venv "$ROOT/.venv"
"$ROOT/.venv/bin/pip" install --disable-pip-version-check -r "$ROOT/api/requirements.txt"
if ! id quiet-ink >/dev/null 2>&1; then
  useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin quiet-ink
fi
if [[ ! -s "$DATA/admin.token" ]]; then
  python3 -c 'import secrets; print(secrets.token_urlsafe(32))' > "$DATA/admin.token"
fi
chown -R quiet-ink:quiet-ink "$DATA"
chmod 700 "$DATA"
chmod 600 "$DATA/admin.token"

# Install Caddy from its official Debian package repository if not already installed.
if ! command -v caddy >/dev/null; then
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' -o /etc/apt/sources.list.d/caddy-stable.list
  apt-get update && apt-get install -y caddy
fi

# Debian's Caddy package may auto-start with its default :80 site. Stop that
# transient service now; we start it again only after writing/validating our config.
systemctl stop caddy >/dev/null 2>&1 || true
PORT_LISTENERS=$(ss -H -ltnp '( sport = :80 or sport = :443 )' 2>/dev/null || true)
if [[ -n $PORT_LISTENERS ]]; then
  echo '80/443 端口仍被其他进程占用，已停止安装以避免覆盖/中断现有网站：' >&2
  printf '%s\n' "$PORT_LISTENERS" >&2
  echo '请确认该服务可停止后释放端口，再重跑安装。' >&2
  exit 1
fi

cat >/etc/systemd/system/quiet-ink-api.service <<EOF
[Unit]
Description=Quiet Ink Blog API
After=network.target
[Service]
Type=simple
WorkingDirectory=$ROOT
Environment=BLOG_DATA=$DATA
ExecStart=$ROOT/.venv/bin/uvicorn api.app:app --host 127.0.0.1 --port 8081
Restart=on-failure
User=quiet-ink
Group=quiet-ink
NoNewPrivileges=true
PrivateTmp=true
[Install]
WantedBy=multi-user.target
EOF
cat >/etc/systemd/system/quiet-ink-web.service <<EOF
[Unit]
Description=Quiet Ink KVM blog site
After=network.target
[Service]
Type=simple
WorkingDirectory=$ROOT
ExecStart=/usr/bin/node $ROOT/server/serve.mjs --port 8080
Restart=on-failure
User=quiet-ink
Group=quiet-ink
NoNewPrivileges=true
PrivateTmp=true
[Install]
WantedBy=multi-user.target
EOF
: >/etc/caddy/Caddyfile
if [[ -n $LE_EMAIL ]]; then
  [[ $LE_EMAIL =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || { echo '邮箱格式无效。'; exit 1; }
  cat >>/etc/caddy/Caddyfile <<EOF
{
  email $LE_EMAIL
}

EOF
fi
cat >>/etc/caddy/Caddyfile <<EOF
$BLOG_DOMAIN {
  handle /api/* {
    reverse_proxy 127.0.0.1:8081
  }
  handle {
    reverse_proxy 127.0.0.1:8080
  }
}

$ADMIN_DOMAIN {
  handle /api/* {
    reverse_proxy 127.0.0.1:8081
  }
  handle {
    reverse_proxy 127.0.0.1:8080
  }
}
EOF

# Validate the generated config before restarting the public proxy. On failure,
# keep the diagnostic in the terminal rather than leaving a silent broken site.
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl daemon-reload
systemctl enable --now quiet-ink-api quiet-ink-web

# Verify both upstream services before asking Caddy to route public traffic.
api_ready=0
for _ in $(seq 1 20); do
  if curl -fsS --max-time 2 http://127.0.0.1:8081/api/health >/dev/null; then
    api_ready=1
    break
  fi
  sleep 1
done
if [[ $api_ready != 1 ]]; then
  echo 'FastAPI 未能通过健康检查，Caddy 尚未切换。API 服务日志：' >&2
  journalctl -u quiet-ink-api -n 60 --no-pager >&2 || true
  exit 1
fi
if ! curl -fsS --max-time 3 http://127.0.0.1:8080/ >/dev/null; then
  echo 'KVM 静态站点未能响应，Caddy 尚未切换。Web 服务日志：' >&2
  journalctl -u quiet-ink-web -n 60 --no-pager >&2 || true
  exit 1
fi

systemctl enable caddy
if ! systemctl restart caddy; then
  systemctl --no-pager --full status caddy || true
  journalctl -u caddy -n 80 --no-pager || true
  exit 1
fi

printf '\n部署完成（Caddy 会自动申请和续期 HTTPS 证书）。\n博客界面: https://%s\n管理员界面: https://%s\nSQLite 数据: %s/blog.sqlite3\n管理员 API Token 文件: %s/admin.token\n' "$BLOG_DOMAIN" "$ADMIN_DOMAIN" "$DATA" "$DATA"
if [[ -t 1 ]]; then
  echo '管理 API Token（请立即保存，不要公开）：'
  cat "$DATA/admin.token"
fi
echo 'DNS/网络注意：自有域名需分别解析到本机；nip.io 地址依赖公网 IPv4。TCP 80/443 必须可达。'
