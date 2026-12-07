from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request

from app.models import ThreadCreateRequest, ThreadPatchRequest, ThreadReplyCreateRequest
from app.routes.deps import get_auth_context
from app.services.auth import AuthContext

router = APIRouter(tags=["threads-v1"])


@router.get("/api/v1/threads")
def list_threads(
    request: Request,
    status: str | None = Query(default=None),
    page_id: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.threads_v1_service.list_threads(
        ctx.user.id,
        status=status,
        page_id=page_id,
        limit=limit,
        offset=offset,
    )


@router.post("/api/v1/threads", status_code=201)
def create_thread(
    body: ThreadCreateRequest,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.threads_v1_service.create_thread(
        ctx.user.id,
        page_id=body.pageId,
        annotation_id=body.annotationId,
        quote_text=body.quoteText,
        heading_context=body.headingContext,
        color=body.color,
        question=body.question,
        need_ai=body.needAi,
    )


@router.get("/api/v1/threads/stats")
def get_thread_stats(
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.threads_v1_service.get_page_thread_stats(ctx.user.id)


@router.get("/api/v1/threads/{thread_id}")
def get_thread(
    thread_id: str,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.threads_v1_service.get_thread(ctx.user.id, thread_id)


@router.post("/api/v1/threads/{thread_id}/replies", status_code=201)
def add_thread_reply(
    thread_id: str,
    body: ThreadReplyCreateRequest,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.threads_v1_service.add_reply(
        ctx.user.id,
        thread_id,
        role=body.role,
        body_markdown=body.bodyMarkdown,
        model_name=body.modelName,
        parent_reply_id=body.parentReplyId,
    )


@router.patch("/api/v1/threads/{thread_id}")
def patch_thread(
    thread_id: str,
    body: ThreadPatchRequest,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.threads_v1_service.patch_thread(
        ctx.user.id,
        thread_id,
        status=body.status,
        question=body.question,
        color=body.color,
        need_ai=body.needAi,
    )


@router.delete("/api/v1/threads/{thread_id}")
def delete_thread(
    thread_id: str,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.threads_v1_service.delete_thread(ctx.user.id, thread_id)
