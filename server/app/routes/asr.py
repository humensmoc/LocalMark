from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app.routes.deps import get_auth_context
from app.services.auth import AuthContext, ServiceError

router = APIRouter(tags=["asr"])


class AsrJobCreateRequest(BaseModel):
    url: str = Field(min_length=8, max_length=2000)
    videoKey: str = Field(default="", max_length=500)


class AsrUploadCreateRequest(BaseModel):
    videoKey: str = Field(default="", max_length=500)
    totalChunks: int = Field(ge=1, le=600)
    filename: str = Field(default="audio.m4s", max_length=200)


class SubtitleCueInput(BaseModel):
    start: float
    end: float
    text: str


class CleanJobCreateRequest(BaseModel):
    videoKey: str = Field(default="", max_length=500)
    title: str = Field(default="", max_length=1000)
    author: str = Field(default="", max_length=500)
    description: str = Field(default="", max_length=4000)
    cues: list[SubtitleCueInput] = Field(min_length=1, max_length=20000)
    deepseekApiKey: str = Field(default="", max_length=500)
    deepseekModel: str = Field(default="", max_length=200)
    deepseekBaseUrl: str = Field(default="", max_length=500)
    force: bool = False


@router.post("/api/asr/jobs", status_code=202)
def create_asr_job(
    body: AsrJobCreateRequest,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.asr_service.submit_job(ctx.user.id, body.url, body.videoKey)


@router.get("/api/asr/jobs/{job_id}")
def get_asr_job(
    job_id: str,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.asr_service.get_job(ctx.user.id, job_id)


@router.post("/api/asr/uploads", status_code=201)
def create_asr_upload(
    body: AsrUploadCreateRequest,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.asr_service.create_upload(
        ctx.user.id, body.videoKey, body.totalChunks, body.filename
    )


@router.put("/api/asr/uploads/{upload_id}/chunks/{index}")
async def upload_asr_chunk(
    upload_id: str,
    index: int,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    data = await request.body()
    return request.app.state.asr_service.append_upload_chunk(ctx.user.id, upload_id, index, data)


@router.post("/api/asr/uploads/{upload_id}/commit", status_code=202)
def commit_asr_upload(
    upload_id: str,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.asr_service.commit_upload(ctx.user.id, upload_id)


@router.post("/api/asr/clean-jobs", status_code=202)
def create_clean_job(
    body: CleanJobCreateRequest,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    settings = request.app.state.settings
    api_key = (body.deepseekApiKey or settings.deepseek_api_key or "").strip()
    if not api_key:
        raise ServiceError(400, "服务端未配置 DeepSeek API Key，且请求未提供临时 Key")
    model = (body.deepseekModel or settings.deepseek_model or "deepseek-chat").strip()
    base_url = (body.deepseekBaseUrl or settings.deepseek_base_url or "https://api.deepseek.com").strip()
    return request.app.state.video_clean_service.submit_job(
        user_id=ctx.user.id,
        video_key=body.videoKey,
        cues=[c.model_dump() for c in body.cues],
        title=body.title,
        author=body.author,
        description=body.description,
        api_key=api_key,
        model=model,
        base_url=base_url,
        force=body.force,
    )


@router.get("/api/asr/clean-jobs/{job_id}")
def get_clean_job(
    job_id: str,
    request: Request,
    ctx: AuthContext = Depends(get_auth_context),
) -> dict:
    return request.app.state.video_clean_service.get_job(ctx.user.id, job_id)
