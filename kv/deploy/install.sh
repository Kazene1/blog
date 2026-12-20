#!/usr/bin/env bash
# KV 一键部署：Debian / Ubuntu（apt）
#
#   curl -fsSL https://raw.githubusercontent.com/Kazene1/KV/main/deploy/install.sh | sudo bash
#
# 可选环境变量：
#   KV_DOMAIN=blog.example.com    域名；留空则用公网 IP 的 nip.io
#   KV_DIR=/opt/kv                安装目录
#   KV_BRANCH=main                代码分支
#   KV_SKIP_CADDY=1               不安装 Caddy（已有 Nginx 时用）
set -Eeuo pipefail

DOMAIN="${KV_DOMAIN:-}"
DIR="${KV_DIR:-/opt/kv}"
BRANCH="${KV_BRANCH:-main}"
REPO="${KV_REPO:-https://github.com/Kazene1/KV}"
SKIP_CADDY="${KV_SKIP_CADDY:-0}"

log()  { printf '\033[1;34m[kv]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[kv]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[kv]\033[0m %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "请用 root 运行（sudo bash install.sh）"
[[ -f /etc/debian_version ]] || warn "脚本只在 Debian/Ubuntu 上验证过，继续可能有差异"

if [[ -z "$DOMAIN" ]]; then
  read -r -p "博客域名（留空自动用 <公网IP>.nip.io）： " DOMAIN || true
fi
if [[ -z "${DOMAIN:-}" ]]; then
  IP="$(curl -fsS --max-time 8 https://api.ipify.org || true)"
  [[ -n "$IP" ]] || die "无法探测公网 IP，请手动指定 KV_DOMAIN"
  DOMAIN="${IP//./-}.nip.io"
  warn "使用 nip.io 临时域名：$DOMAIN"
fi

log "域名：$DOMAIN   目录：$DIR   分支：$BRANCH"

log "安装系统依赖"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq python3 python3-venv python3-pip curl ca-certificates rsync

log "创建服务用户与目录"
id -u kv >/dev/null 2>&1 || useradd --system --home "$DIR" --shell /usr/sbin/nologin kv
mkdir -p "$DIR" "$DIR/data"
chown -R kv:kv "$DIR"
chmod 700 "$DIR/data"

log "获取代码"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
curl -fsSL "$REPO/archive/refs/heads/$BRANCH.tar.gz" -o "$TMP/src.tar.gz" || die "下载代码失败"
tar -xzf "$TMP/src.tar.gz" -C "$TMP"
SRC="$(find "$TMP" -maxdepth 1 -type d -name 'KV-*' | head -n1)"
[[ -n "$SRC" ]] || die "压缩包结构异常"
for item in app static deploy requirements.txt pyproject.toml README.md LICENSE; do
  [[ -e "$SRC/$item" ]] && rm -rf "${DIR:?}/$item" && cp -a "$SRC/$item" "$DIR/"
done
chown -R kv:kv "$DIR"

log "创建虚拟环境并安装依赖"
python3 -m venv "$DIR/.venv"
"$DIR/.venv/bin/pip" install -q --upgrade pip
"$DIR/.venv/bin/pip" install -q -r "$DIR/requirements.txt"

log "执行数据库迁移"
sudo -u kv env KV_DATA_DIR="$DIR/data" "$DIR/.venv/bin/python" -c 'from app.core import db; db.migrate(); print("ok")'

SETUP_TOKEN="$(sudo -u kv env KV_DATA_DIR="$DIR/data" "$DIR/.venv/bin/python" -m app.cli setup-token)"

log "安装 systemd 服务"
install -m 644 "$DIR/deploy/kv.service" /etc/systemd/system/kv.service
systemctl daemon-reload
systemctl enable kv >/dev/null
systemctl restart kv

if [[ "$SKIP_CADDY" != "1" ]]; then
  if ! command -v caddy >/dev/null 2>&1; then
    log "安装 Caddy"
    apt-get install -y -qq debian-keyring debian-archive-keyring apt-transport-https gnupg
    curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key \
      | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt \
      > /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -qq
    apt-get install -y -qq caddy
  fi
  sed "s/blog.example.com/$DOMAIN/" "$DIR/deploy/Caddyfile" > /etc/caddy/Caddyfile
  systemctl reload caddy 2>/dev/null || systemctl restart caddy
fi

sleep 2
if ! systemctl is-active --quiet kv; then
  journalctl -u kv -n 30 --no-pager || true
  die "kv 服务未能启动，请查看上面的日志"
fi

cat <<EOF

  KV 部署完成

  访问地址   https://$DOMAIN
  管理后台   https://$DOMAIN/admin
  初始化授权码   $SETUP_TOKEN

  打开后台，用这个授权码创建管理员账号。授权码只显示这一次，
  也可以随时用下面的命令再取：
    sudo -u kv env KV_DATA_DIR=$DIR/data $DIR/.venv/bin/python -m app.cli setup-token

  常用命令
    查看日志   journalctl -u kv -f
    重启       systemctl restart kv
    备份数据   $DIR/data/kv.db 与 $DIR/data/media/

EOF
