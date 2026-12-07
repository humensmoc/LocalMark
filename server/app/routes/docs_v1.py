from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request

from app.models import DocCleanStartRequest, MarkdownBatchCheckRequest, MarkdownDocUpsertRequest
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


@router.get("/api/v1/docs/{page_id}/versions")
def list_doc_versions(
    page_id: str,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.doc_clean_service.list_versions(ctx.user.id, page_id)


@router.get("/api/v1/docs/{page_id}/versions/{version_id}")
def get_doc_version(
    page_id: str,
    version_id: str,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.doc_clean_service.get_version(ctx.user.id, page_id, version_id)


@router.post("/api/v1/docs/{page_id}/versions/{version_id}/activate")
def activate_doc_version(
    page_id: str,
    version_id: str,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.doc_clean_service.activate_version(ctx.user.id, page_id, version_id)


@router.post("/api/v1/docs/{page_id}/clean", status_code=202)
def start_doc_clean(
    page_id: str,
    body: DocCleanStartRequest,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.doc_clean_service.submit_clean_job(
        ctx.user.id,
        page_id,
        instruction=body.instruction,
        base_version_id=body.baseVersionId,
        deepseek_api_key=body.deepseekApiKey,
        deepseek_model=body.deepseekModel,
        deepseek_base_url=body.deepseekBaseUrl,
    )


@router.get("/api/v1/docs/{page_id}/clean-jobs")
def list_doc_clean_jobs(
    page_id: str,
    request: Request,
    limit: int = Query(default=20, ge=1, le=50),
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    items = request.app.state.doc_clean_service.list_jobs(ctx.user.id, page_id, limit=limit)
    return {"items": items}


@router.get("/api/v1/docs/clean-jobs/{job_id}")
def get_doc_clean_job(
    job_id: str,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.doc_clean_service.get_job(ctx.user.id, job_id)
