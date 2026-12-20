"""命令行入口：初始化管理员、改密码、查看授权码、启动服务。

    python -m app.cli create-admin --username me --password '...'
    python -m app.cli reset-password --username me --password '...'
    python -m app.cli setup-token
    python -m app.cli serve --port 8080
"""

from __future__ import annotations

import argparse
import getpass
import sys

from .core import db, security
from .core.config import APP_VERSION, settings
from .repositories import users


def _password(raw: str | None) -> str:
    if raw:
        return raw
    first = getpass.getpass("密码：")
    second = getpass.getpass("再输一次：")
    if first != second:
        sys.exit("两次密码不一致")
    return first


def cmd_create_admin(args: argparse.Namespace) -> None:
    db.migrate()
    password = _password(args.password)
    try:
        user = users.create_user(args.username, password)
    except ValueError as exc:
        sys.exit(str(exc))
    print(f"已创建管理员 {user['username']}；请妥善保存密码。")


def cmd_reset_password(args: argparse.Namespace) -> None:
    db.migrate()
    row = users.get_by_username(args.username)
    if row is None:
        sys.exit("用户不存在")
    password = _password(args.password)
    try:
        users.update_password(row["id"], password)
    except ValueError as exc:
        sys.exit(str(exc))
    print("密码已更新，所有旧会话已失效。")


def cmd_setup_token(_: argparse.Namespace) -> None:
    print(settings.setup_token())


def cmd_serve(args: argparse.Namespace) -> None:
    import uvicorn

    uvicorn.run(
        "app.main:app",
        host=args.host or settings.host,
        port=args.port or settings.port,
        proxy_headers=settings.behind_proxy,
        forwarded_allow_ips="127.0.0.1" if settings.behind_proxy else "",
    )


def cmd_hash(args: argparse.Namespace) -> None:
    password = _password(args.password)
    problem = security.password_problem(password)
    if problem:
        sys.exit(problem)
    print(security.hash_password(password))


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="kv", description=f"KV 命令行 v{APP_VERSION}")
    parser.add_argument("--version", action="version", version=APP_VERSION)
    sub = parser.add_subparsers(dest="command", required=True)

    create = sub.add_parser("create-admin", help="创建管理员（仅首次）")
    create.add_argument("--username", required=True)
    create.add_argument("--password")
    create.set_defaults(func=cmd_create_admin)

    reset = sub.add_parser("reset-password", help="重置管理员密码")
    reset.add_argument("--username", required=True)
    reset.add_argument("--password")
    reset.set_defaults(func=cmd_reset_password)

    token = sub.add_parser("setup-token", help="打印首次初始化授权码")
    token.set_defaults(func=cmd_setup_token)

    serve = sub.add_parser("serve", help="启动 HTTP 服务")
    serve.add_argument("--host")
    serve.add_argument("--port", type=int)
    serve.set_defaults(func=cmd_serve)

    hashing = sub.add_parser("hash-password", help="生成密码哈希（调试用）")
    hashing.add_argument("--password")
    hashing.set_defaults(func=cmd_hash)

    args = parser.parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
