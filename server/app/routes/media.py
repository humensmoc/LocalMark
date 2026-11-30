from __future__ import annotations

from fastapi import APIRouter, Depends, Request, Response

from app.routes.deps import get_auth_context
from app.services.auth import AuthContext, ServiceError

router = APIRouter(tags=["media"])


@router.put("/api/media/{page_id}/{image_id}")
async def upload_media(
    page_id: str,
    image_id: str,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    max_bytes = request.app.state.settings.max_media_bytes
    content_length = request.headers.get("Content-Length")
    if content_length and content_length.isdigit() and int(content_length) > max_bytes:
        raise ServiceError(413, f"图片大小超过上限（{max_bytes} 字节）")
    payload = await request.body()
    declared_type = request.headers.get("Content-Type")
    return request.app.state.media_service.upload_media(
        ctx.user.id, page_id, image_id, payload, declared_type
    )


@router.get("/api/media/{page_id}/{image_id}")
def download_media(
    page_id: str,
    image_id: str,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> Response:
    rec, payload = request.app.state.media_service.download_media(ctx.user.id, page_id, image_id)
    etag = f'"{rec.sha256}"'
    headers = {
        "ETag": etag,
        "Cache-Control": "private, max-age=31536000, immutable",
    }
    if_none_match = request.headers.get("If-None-Match")
    if if_none_match and if_none_match.strip() == etag:
        return Response(status_code=304, headers=headers)
    return Response(content=payload, media_type=rec.content_type, headers=headers)
