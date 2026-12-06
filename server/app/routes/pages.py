from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request

from app.models import PageCreateRequest, PageUpdateRequest
from app.routes.deps import get_auth_context, optional_if_match, require_if_match
from app.services.auth import AuthContext

router = APIRouter(tags=["pages"])


@router.get("/api/pages")
def list_pages(
    request: Request,
    q: str | None = Query(default=None),
    category_id: str | None = Query(default=None),
    tag_id: str | None = Query(default=None),
    tag_ids: str | None = Query(default=None),
    ratings: str | None = Query(default=None),
    source_type: str | None = Query(default=None),
    doc_origin: str | None = Query(default=None),
    thread_status: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    parsed_tag_ids = [t.strip() for t in tag_ids.split(",") if t.strip()] if tag_ids else None
    parsed_ratings = [r.strip() for r in ratings.split(",") if r.strip()] if ratings else None
    return request.app.state.page_service.list_pages(
        ctx.user.id,
        q=q,
        category_id=category_id,
        tag_id=tag_id,
        tag_ids=parsed_tag_ids,
        ratings=parsed_ratings,
        source_type=source_type,
        doc_origin=doc_origin,
        thread_status=thread_status,
        limit=limit,
        offset=offset,
    )


@router.post("/api/pages", status_code=201)
def create_page(
    body: PageCreateRequest,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.page_service.create_page(ctx.user.id, body.pageId, body.data)


@router.get("/api/pages/{page_id}")
def get_page(
    page_id: str,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.page_service.get_page(ctx.user.id, page_id)


@router.put("/api/pages/{page_id}")
def update_page(
    page_id: str,
    body: PageUpdateRequest,
    request: Request,
    expected_revision: int = Depends(require_if_match),
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.page_service.update_page(
        ctx.user.id, page_id, body.data, expected_revision
    )


@router.delete("/api/pages/{page_id}")
def delete_page(
    page_id: str,
    request: Request,
    expected_revision: int | None = Depends(optional_if_match),
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.page_service.delete_page(ctx.user.id, page_id, expected_revision)
