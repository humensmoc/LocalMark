from __future__ import annotations

from fastapi import APIRouter, Depends, Request, Response

from app.models import ApiTokenCreateRequest, LoginRequest, RegisterRequest
from app.routes.deps import extract_raw_token, get_auth_context, get_client_ip
from app.services.auth import AuthContext

router = APIRouter(tags=["auth"])


def _set_session_cookie(response: Response, request: Request, token: str) -> None:
    settings = request.app.state.settings
    response.set_cookie(
        key=settings.session_cookie_name,
        value=token,
        max_age=settings.session_days * 86400,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )


def _clear_session_cookie(response: Response, request: Request) -> None:
    settings = request.app.state.settings
    response.delete_cookie(
        key=settings.session_cookie_name,
        path="/",
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
    )


@router.post("/api/auth/register")
def register(body: RegisterRequest, request: Request, response: Response) -> dict:
    user, session, token = request.app.state.auth_service.register_public(
        body.email, body.password, body.displayName
    )
    _set_session_cookie(response, request, token)
    return {
        "expiresAt": session.expires_at,
        "user": {
            "id": user.id,
            "email": user.email,
            "displayName": user.display_name,
        },
    }


@router.post("/api/auth/login")
def login(body: LoginRequest, request: Request, response: Response) -> dict:
    client_ip = get_client_ip(request)
    device_desc = body.device_desc or request.headers.get("User-Agent", "")[:120]
    user, session, token = request.app.state.auth_service.login(
        body.email,
        body.password,
        client_type=body.client_type,
        device_desc=device_desc,
        client_ip=client_ip,
    )
    payload: dict = {
        "expiresAt": session.expires_at,
        "user": {
            "id": user.id,
            "email": user.email,
            "displayName": user.display_name,
        },
    }
    if body.client_type == "extension":
        payload["token"] = token
    else:
        _set_session_cookie(response, request, token)
    return payload


@router.post("/api/auth/logout")
def logout(request: Request, response: Response) -> dict:
    raw_token = extract_raw_token(request)
    request.app.state.auth_service.logout(raw_token)
    _clear_session_cookie(response, request)
    return {"ok": True}


@router.get("/api/me")
def me(ctx: AuthContext = Depends(get_auth_context)) -> dict:
    return {
        "id": ctx.user.id,
        "email": ctx.user.email,
        "displayName": ctx.user.display_name,
        "createdAt": ctx.user.created_at,
    }


@router.get("/api/me/sessions")
def list_sessions(request: Request, ctx: AuthContext = Depends(get_auth_context)) -> dict:
    records = request.app.state.auth_service.list_sessions(ctx.user.id)
    return {
        "sessions": [
            {
                "id": s.id,
                "clientType": s.client_type,
                "deviceDesc": s.device_desc,
                "createdAt": s.created_at,
                "lastUsedAt": s.last_used_at,
                "expiresAt": s.expires_at,
                "current": s.id == ctx.session.id,
            }
            for s in records
        ]
    }


@router.delete("/api/me/sessions/{session_id}")
def revoke_session(
    session_id: str,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    request.app.state.auth_service.revoke_session(ctx.user.id, session_id)
    return {"ok": True}


@router.get("/api/me/tokens")
def list_api_tokens(request: Request, ctx: AuthContext = Depends(get_auth_context)) -> dict:
    tokens = request.app.state.auth_service.list_api_tokens(ctx.user.id)
    return {
        "tokens": [
            {
                "id": t.id,
                "name": t.name,
                "tokenPrefix": t.token_prefix,
                "createdAt": t.created_at,
                "lastUsedAt": t.last_used_at,
                "expiresAt": t.expires_at,
            }
            for t in tokens
        ]
    }


@router.post("/api/me/tokens", status_code=201)
def create_api_token(
    body: ApiTokenCreateRequest,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    rec, raw_token = request.app.state.auth_service.create_api_token(
        ctx.user.id, body.name, body.expiresInDays
    )
    return {
        "id": rec.id,
        "name": rec.name,
        "tokenPrefix": rec.token_prefix,
        "token": raw_token,
        "createdAt": rec.created_at,
        "expiresAt": rec.expires_at,
    }


@router.delete("/api/me/tokens/{token_id}")
def revoke_api_token(
    token_id: str,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    request.app.state.auth_service.revoke_api_token(ctx.user.id, token_id)
    return {"ok": True}
