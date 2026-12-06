from __future__ import annotations

import uuid
from dataclasses import dataclass

from app.config import Settings
from app.repositories import (
    AlreadyExistsError,
    ApiTokenRecord,
    ApiTokenRepository,
    NotFoundError,
    SessionRecord,
    SessionRepository,
    UserRecord,
    UserRepository,
)
from app.security import (
    SlidingWindowRateLimiter,
    generate_token,
    hash_password,
    hash_token,
    now_ts,
    validate_email,
    validate_password,
    verify_password,
)


class ServiceError(Exception):
    def __init__(self, status_code: int, message: str, extra: dict | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.extra = extra or {}


@dataclass(frozen=True)
class AuthContext:
    user: UserRecord
    session: SessionRecord
    raw_token: str


class AuthService:
    def __init__(
        self,
        settings: Settings,
        users: UserRepository,
        sessions: SessionRepository,
        rate_limiter: SlidingWindowRateLimiter,
        api_tokens: ApiTokenRepository | None = None,
    ) -> None:
        self.settings = settings
        self.users = users
        self.sessions = sessions
        self.rate_limiter = rate_limiter
        self.api_tokens = api_tokens

    def create_user_direct(self, email: str, password: str, display_name: str = "") -> UserRecord:
        try:
            clean_email = validate_email(email)
            clean_password = validate_password(password)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc
        salt, digest = hash_password(clean_password)
        try:
            return self.users.create_user(clean_email, digest, salt, display_name.strip())
        except AlreadyExistsError as exc:
            raise ServiceError(409, exc.message) from exc

    def reset_password_direct(self, email: str, new_password: str) -> UserRecord:
        try:
            clean_email = validate_email(email)
            clean_password = validate_password(new_password)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc
        salt, digest = hash_password(clean_password)
        try:
            return self.users.update_password(clean_email, digest, salt)
        except NotFoundError as exc:
            raise ServiceError(404, exc.message) from exc

    def register_public(
        self, email: str, password: str, display_name: str = ""
    ) -> tuple[UserRecord, SessionRecord, str]:
        if not self.settings.allow_public_register:
            raise ServiceError(403, "当前已关闭公开注册，请通过管理员 CLI 创建账号")
        user = self.create_user_direct(email, password, display_name)
        session, token = self._issue_session(user.id, "web", "")
        return user, session, token

    def login(
        self,
        email: str,
        password: str,
        *,
        client_type: str = "web",
        device_desc: str = "",
        client_ip: str = "unknown",
    ) -> tuple[UserRecord, SessionRecord, str]:
        try:
            clean_email = validate_email(email)
            clean_password = validate_password(password)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc

        rate_key = f"{client_ip}:{clean_email}"
        allowed, retry_after = self.rate_limiter.check_and_record(rate_key)
        if not allowed:
            raise ServiceError(
                429,
                "登录尝试过于频繁，请稍后再试",
                {"retryAfter": retry_after},
            )

        user = self.users.get_by_email(clean_email)
        if user is None or not verify_password(clean_password, user.password_salt, user.password_hash):
            raise ServiceError(401, "邮箱或密码错误")

        session, token = self._issue_session(user.id, client_type, device_desc[:200])
        return user, session, token

    def _issue_session(
        self, user_id: int, client_type: str, device_desc: str
    ) -> tuple[SessionRecord, str]:
        token = generate_token(32)
        session_id = uuid.uuid4().hex
        expires_at = now_ts() + self.settings.session_days * 86400
        session = self.sessions.create_session(
            session_id=session_id,
            token_hash=hash_token(token),
            user_id=user_id,
            client_type=client_type,
            device_desc=device_desc,
            expires_at=expires_at,
        )
        return session, token

    def authenticate_token(self, raw_token: str) -> AuthContext:
        if not raw_token:
            raise ServiceError(401, "请先登录")
        ts = now_ts()
        if raw_token.startswith("lm_pat_") and self.api_tokens is not None:
            tok = self.api_tokens.get_valid_by_token_hash(hash_token(raw_token), now=ts)
            if tok is None:
                raise ServiceError(401, "API Token 无效或已失效")
            user = self.users.get_by_id(tok.user_id)
            if user is None:
                raise ServiceError(401, "用户不存在")
            synthetic_session = SessionRecord(
                id=f"pat:{tok.id}",
                user_id=tok.user_id,
                client_type="api_token",
                device_desc=tok.name or "Personal API Token",
                created_at=tok.created_at,
                last_used_at=tok.last_used_at or ts,
                expires_at=tok.expires_at or (ts + 3650 * 86400),
            )
            return AuthContext(user=user, session=synthetic_session, raw_token=raw_token)
        slide_to = ts + self.settings.session_days * 86400
        session = self.sessions.get_valid_session_by_token_hash(
            hash_token(raw_token), now=ts, slide_to=slide_to
        )
        if session is None:
            raise ServiceError(401, "登录已过期或令牌无效")
        user = self.users.get_by_id(session.user_id)
        if user is None:
            raise ServiceError(401, "用户不存在")
        return AuthContext(user=user, session=session, raw_token=raw_token)

    def create_api_token(
        self, user_id: int, name: str, expires_in_days: int | None = None
    ) -> tuple[ApiTokenRecord, str]:
        if self.api_tokens is None:
            raise ServiceError(500, "未启用 API Token 存储")
        clean_name = name.strip()[:120] or "API Token"
        raw_token = f"lm_pat_{generate_token(32)}"
        token_id = uuid.uuid4().hex
        expires_at = now_ts() + expires_in_days * 86400 if expires_in_days else None
        record = self.api_tokens.create_token(
            token_id=token_id,
            user_id=user_id,
            name=clean_name,
            token_hash=hash_token(raw_token),
            token_prefix=raw_token[:15],
            expires_at=expires_at,
        )
        return record, raw_token

    def list_api_tokens(self, user_id: int) -> list[ApiTokenRecord]:
        if self.api_tokens is None:
            return []
        return self.api_tokens.list_user_tokens(user_id)

    def revoke_api_token(self, user_id: int, token_id: str) -> None:
        if self.api_tokens is None:
            raise ServiceError(404, "API Token 不存在")
        revoked = self.api_tokens.revoke_user_token(user_id, token_id)
        if not revoked:
            raise ServiceError(404, "API Token 不存在")

    def logout(self, raw_token: str | None) -> None:
        if raw_token:
            self.sessions.delete_by_token_hash(hash_token(raw_token))

    def list_sessions(self, user_id: int) -> list[SessionRecord]:
        return self.sessions.list_user_sessions(user_id, now=now_ts())

    def revoke_session(self, user_id: int, session_id: str) -> None:
        deleted = self.sessions.delete_user_session(user_id, session_id)
        if not deleted:
            raise ServiceError(404, "会话不存在")
