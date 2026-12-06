from __future__ import annotations

import argparse
import getpass
import sys
from pathlib import Path

from app.config import Settings
from app.db import init_sqlite_db
from app.repositories import SqliteApiTokenRepository, SqliteSessionRepository, SqliteUserRepository
from app.security import SlidingWindowRateLimiter
from app.services.auth import AuthService, ServiceError


def _build_auth_service(db_path: Path | None) -> tuple[AuthService, SqliteUserRepository]:
    base = Settings.from_env()
    cfg = Settings(
        db_path=db_path or base.db_path,
        media_dir=base.media_dir,
        static_dir=base.static_dir,
        allow_public_register=base.allow_public_register,
        session_days=base.session_days,
        session_cookie_name=base.session_cookie_name,
        cookie_secure=base.cookie_secure,
    )
    init_sqlite_db(cfg.db_path)
    user_repo = SqliteUserRepository(cfg.db_path)
    session_repo = SqliteSessionRepository(cfg.db_path)
    token_repo = SqliteApiTokenRepository(cfg.db_path)
    return AuthService(cfg, user_repo, session_repo, SlidingWindowRateLimiter(), token_repo), user_repo


def _prompt_password(confirm: bool = True) -> str:
    pwd = getpass.getpass("请输入密码（至少 8 位）: ")
    if confirm:
        pwd2 = getpass.getpass("请再次输入密码: ")
        if pwd != pwd2:
            raise ServiceError(400, "两次输入的密码不一致")
    return pwd


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli", description="LocalMark 服务器管理 CLI")
    parser.add_argument("--db-path", type=Path, default=None, help="覆盖 SQLite 数据库路径")
    sub = parser.add_subparsers(dest="command", required=True)

    p_create = sub.add_parser("create-user", help="创建新用户")
    p_create.add_argument("--email", required=True, help="用户邮箱")
    p_create.add_argument("--password", default=None, help="用户密码（不传则交互输入）")
    p_create.add_argument("--display-name", default="", help="显示名称")

    p_reset = sub.add_parser("reset-password", help="重置用户密码")
    p_reset.add_argument("--email", required=True, help="用户邮箱")
    p_reset.add_argument("--password", default=None, help="新密码（不传则交互输入）")

    sub.add_parser("list-users", help="列出所有用户")

    p_tok_create = sub.add_parser("create-token", help="为用户创建 Personal API Token")
    p_tok_create.add_argument("--email", required=True, help="用户邮箱")
    p_tok_create.add_argument("--name", default="CLI API Token", help="Token 备注名")
    p_tok_create.add_argument("--days", type=int, default=None, help="有效期天数（默认永不过期）")

    p_tok_list = sub.add_parser("list-tokens", help="列出用户的 API Token")
    p_tok_list.add_argument("--email", required=True, help="用户邮箱")

    p_tok_revoke = sub.add_parser("revoke-token", help="吊销指定 API Token")
    p_tok_revoke.add_argument("--email", required=True, help="用户邮箱")
    p_tok_revoke.add_argument("--token-id", required=True, help="Token ID")

    args = parser.parse_args(argv)
    auth_service, user_repo = _build_auth_service(args.db_path)

    try:
        if args.command == "create-user":
            password = args.password if args.password is not None else _prompt_password(confirm=True)
            user = auth_service.create_user_direct(args.email, password, args.display_name)
            print(f"已创建用户: id={user.id} email={user.email} display_name={user.display_name!r}")
            return 0
        if args.command == "reset-password":
            password = args.password if args.password is not None else _prompt_password(confirm=True)
            user = auth_service.reset_password_direct(args.email, password)
            print(f"已重置密码: id={user.id} email={user.email}")
            return 0
        if args.command == "list-users":
            users = user_repo.list_users()
            for u in users:
                print(f"id={u.id}\temail={u.email}\tdisplay_name={u.display_name!r}\tcreated_at={u.created_at}")
            return 0
        if args.command == "create-token":
            user = user_repo.get_by_email(args.email.strip().lower())
            if user is None:
                raise ServiceError(404, "用户不存在")
            rec, raw = auth_service.create_api_token(user.id, args.name, args.days)
            print(f"id={rec.id}\tname={rec.name!r}\ttoken={raw}")
            return 0
        if args.command == "list-tokens":
            user = user_repo.get_by_email(args.email.strip().lower())
            if user is None:
                raise ServiceError(404, "用户不存在")
            for tok in auth_service.list_api_tokens(user.id):
                print(
                    f"id={tok.id}\tprefix={tok.token_prefix}\tname={tok.name!r}\tcreated_at={tok.created_at}\tlast_used_at={tok.last_used_at}"
                )
            return 0
        if args.command == "revoke-token":
            user = user_repo.get_by_email(args.email.strip().lower())
            if user is None:
                raise ServiceError(404, "用户不存在")
            auth_service.revoke_api_token(user.id, args.token_id)
            print(f"已吊销 Token: {args.token_id}")
            return 0
    except ServiceError as exc:
        print(f"错误 ({exc.status_code}): {exc.message}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
