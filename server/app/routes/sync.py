from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request

from app.routes.deps import get_auth_context
from app.services.auth import AuthContext

router = APIRouter(tags=["sync"])


@router.get("/api/sync/changes")
def sync_changes(
    request: Request,
    since_seq: int = Query(default=0, ge=0),
    limit: int = Query(default=200, ge=1, le=500),
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.page_service.sync_changes(
        ctx.user.id, since_seq=since_seq, limit=limit
    )
