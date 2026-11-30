from __future__ import annotations

from fastapi import Header, Request

from app.services.auth import AuthContext, ServiceError


def extract_raw_token(request: Request) -> str | None:
    auth_header = request.headers.get("Authorization", "")
    if auth_header.startswith("Bearer "):
        token = auth_header[7:].strip()
        if token:
            return token
    cookie_name = request.app.state.settings.session_cookie_name
    cookie_val = request.cookies.get(cookie_name)
    if cookie_val:
        return cookie_val.strip()
    return None


def get_auth_context(request: Request) -> AuthContext:
    raw_token = extract_raw_token(request)
    if not raw_token:
        raise ServiceError(401, "请先登录")
    return request.app.state.auth_service.authenticate_token(raw_token)


def parse_if_match_value(raw: str) -> int:
    cleaned = raw.strip()
    if cleaned.startswith("W/"):
        cleaned = cleaned[2:].strip()
    if len(cleaned) >= 2 and cleaned[0] == '"' and cleaned[-1] == '"':
        cleaned = cleaned[1:-1].strip()
    if not cleaned.isdigit():
        raise ServiceError(428, "If-Match 必须提供非负整数 revision")
    return int(cleaned)


def require_if_match(if_match: str | None = Header(default=None, alias="If-Match")) -> int:
    if if_match is None:
        raise ServiceError(428, "必须提供 If-Match revision 请求头")
    return parse_if_match_value(if_match)


def optional_if_match(if_match: str | None = Header(default=None, alias="If-Match")) -> int | None:
    if if_match is None:
        return None
    return parse_if_match_value(if_match)


def get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("CF-Connecting-IP") or request.headers.get("X-Forwarded-For")
    if forwarded:
        return forwarded.split(",", 1)[0].strip()
    if request.client and request.client.host:
        return request.client.host
    return "unknown"
