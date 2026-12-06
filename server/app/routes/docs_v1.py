from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from app.models import MarkdownBatchCheckRequest, MarkdownDocUpsertRequest
from app.routes.deps import get_auth_context
from app.services.auth import AuthContext

router = APIRouter(tags=["docs-v1"])


@router.put("/api/v1/docs/markdown")
def upsert_markdown_doc(
    body: MarkdownDocUpsertRequest,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.docs_v1_service.upsert_markdown(
        ctx.user.id,
        source_path=body.source_path,
        title=body.title,
        markdown_body=body.markdown_body,
        tags=body.tags,
        category=body.category,
        doc_origin=body.doc_origin,
        content_sha256=body.content_sha256,
        source_type=body.source_type,
        url=body.url,
        author=body.author,
        published=body.published,
        site=body.site,
        force=body.force,
    )


@router.post("/api/v1/docs/markdown/batch-check")
def batch_check_markdown_docs(
    body: MarkdownBatchCheckRequest,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.docs_v1_service.batch_check(
        ctx.user.id,
        [{"source_path": item.source_path, "content_sha256": item.content_sha256} for item in body.items],
    )


@router.get("/api/v1/docs/{page_id}/content")
def get_doc_content(
    page_id: str,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.docs_v1_service.get_doc_content(ctx.user.id, page_id)
