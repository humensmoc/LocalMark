from __future__ import annotations

from fastapi import APIRouter, Depends, Request, Response

from app.models import ShareCreateRequest
from app.routes.deps import get_auth_context
from app.services.auth import AuthContext

router = APIRouter(tags=["shares"])


def _public_origin(request: Request) -> str:
    proto = request.headers.get("X-Forwarded-Proto") or request.url.scheme
    host = request.headers.get("X-Forwarded-Host") or request.headers.get("Host") or request.url.netloc
    return f"{proto}://{host}" if host else ""


@router.post("/api/shares", status_code=201)
def create_share(
    body: ShareCreateRequest,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.share_service.create_share(
        ctx.user,
        body.pageId,
        annotation_ids=body.annotationIds,
        video_mark_ids=body.videoMarkIds,
        include_comment=body.includeComment,
        expires_in_days=body.expiresInDays,
        public_base_url=_public_origin(request),
    )


@router.get("/api/me/shares")
def list_my_shares(
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.share_service.list_my_shares(ctx.user.id)


@router.delete("/api/shares/{share_id}")
def revoke_share(
    share_id: str,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.share_service.revoke_share(ctx.user.id, share_id)


@router.get("/api/shares/{token}")
def get_public_share(token: str, request: Request) -> dict:
    return request.app.state.share_service.get_public_share(token)


@router.get("/api/shares/{token}/media/{image_id}")
def get_public_share_media(token: str, image_id: str, request: Request) -> Response:
    rec, payload = request.app.state.share_service.get_public_share_media(token, image_id)
    etag = f'"{rec.sha256}"'
    headers = {
        "ETag": etag,
        "Cache-Control": "public, max-age=3600",
    }
    if_none_match = request.headers.get("If-None-Match")
    if if_none_match and if_none_match.strip() == etag:
        return Response(status_code=304, headers=headers)
    return Response(content=payload, media_type=rec.content_type, headers=headers)
