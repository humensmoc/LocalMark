from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from app.models import PodcastBatchRequest, XiaoyuzhouPodcastRequest
from app.routes.deps import get_auth_context
from app.services.auth import AuthContext

router = APIRouter(tags=["podcasts-v1"])


@router.get("/api/v1/podcasts/config")
def get_podcast_config(
    request: Request,
    _ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.podcast_service.get_config_summary()


@router.get("/api/v1/podcasts/jobs")
def list_podcast_jobs(
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return {"jobs": request.app.state.podcast_service.list_jobs(ctx.user.id)}


@router.post("/api/v1/podcasts/batch", status_code=202)
def submit_podcast_batch(
    body: PodcastBatchRequest,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.podcast_service.submit_batch_jobs(
        ctx.user.id,
        urls=body.urls,
        category=body.category,
        tags=body.tags,
        asr_provider=body.asrProvider,
        deepseek_api_key=body.deepseekApiKey,
        skip_clean=body.skipClean,
        force=body.force,
    )


@router.post("/api/v1/podcasts/xiaoyuzhou", status_code=202)
def submit_xiaoyuzhou_podcast(
    body: XiaoyuzhouPodcastRequest,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.podcast_service.submit_xiaoyuzhou_job(
        ctx.user.id,
        url=body.url,
        category=body.category,
        tags=body.tags,
        asr_provider=body.asrProvider,
        deepseek_api_key=body.deepseekApiKey,
        deepseek_model=body.deepseekModel,
        deepseek_base_url=body.deepseekBaseUrl,
        skip_clean=body.skipClean,
        force=body.force,
    )


@router.get("/api/v1/podcasts/jobs/{job_id}")
def get_podcast_job(
    job_id: str,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.podcast_service.get_job(ctx.user.id, job_id)
