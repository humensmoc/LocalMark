from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from app.models import TaxonomyUpdateRequest
from app.routes.deps import get_auth_context, require_if_match
from app.services.auth import AuthContext

router = APIRouter(tags=["taxonomy"])


@router.get("/api/taxonomy")
def get_taxonomy(
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.taxonomy_service.get_taxonomy(ctx.user.id)


@router.put("/api/taxonomy")
def update_taxonomy(
    body: TaxonomyUpdateRequest,
    request: Request,
    expected_revision: int = Depends(require_if_match),
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.taxonomy_service.update_taxonomy(
        ctx.user.id, body.data, expected_revision
    )
