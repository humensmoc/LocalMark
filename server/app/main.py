from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.config import Settings
from app.db import init_sqlite_db
from app.repositories import (
    SqliteApiTokenRepository,
    SqliteMediaRepository,
    SqlitePageRepository,
    SqliteSessionRepository,
    SqliteShareRepository,
    SqliteTaxonomyRepository,
    SqliteThreadRepository,
    SqliteUserRepository,
)
from app.routes import (
    asr_router,
    auth_router,
    docs_v1_router,
    health_router,
    media_router,
    pages_router,
    podcasts_v1_router,
    shares_router,
    sync_router,
    taxonomy_router,
    threads_v1_router,
)
from app.security import SlidingWindowRateLimiter
from app.services import (
    AsrService,
    AuthService,
    DocCleanService,
    DocsV1Service,
    MediaService,
    PageService,
    PodcastService,
    ShareService,
    TaxonomyService,
    ThreadsV1Service,
    VideoCleanService,
)
from app.services.auth import ServiceError


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or Settings.from_env()
    init_sqlite_db(cfg.db_path)

    user_repo = SqliteUserRepository(cfg.db_path)
    session_repo = SqliteSessionRepository(cfg.db_path)
    api_token_repo = SqliteApiTokenRepository(cfg.db_path)
    page_repo = SqlitePageRepository(cfg.db_path)
    taxonomy_repo = SqliteTaxonomyRepository(cfg.db_path)
    media_repo = SqliteMediaRepository(cfg.db_path, cfg.media_dir)
    share_repo = SqliteShareRepository(cfg.db_path)
    thread_repo = SqliteThreadRepository(cfg.db_path)

    rate_limiter = SlidingWindowRateLimiter(
        max_requests=cfg.login_rate_limit_max,
        window_seconds=cfg.login_rate_limit_window_sec,
    )

    auth_service = AuthService(cfg, user_repo, session_repo, rate_limiter, api_token_repo)
    page_service = PageService(page_repo, taxonomy_repo)
    taxonomy_service = TaxonomyService(taxonomy_repo)
    media_service = MediaService(cfg, media_repo)
    share_service = ShareService(share_repo, page_repo, media_repo)
    asr_service = AsrService(cfg)
    video_clean_service = VideoCleanService()
    doc_clean_service = DocCleanService(cfg, page_repo, thread_repo)
    docs_v1_service = DocsV1Service(page_repo, doc_clean_service=doc_clean_service)
    threads_v1_service = ThreadsV1Service(thread_repo)
    podcast_service = PodcastService(
        cfg,
        docs_v1_service,
        asr_service,
        video_clean_service,
        doc_clean_service=doc_clean_service,
    )

    application = FastAPI(title="LocalMark API", version="0.1.0")
    application.state.settings = cfg
    application.state.user_repo = user_repo
    application.state.session_repo = session_repo
    application.state.api_token_repo = api_token_repo
    application.state.page_repo = page_repo
    application.state.taxonomy_repo = taxonomy_repo
    application.state.media_repo = media_repo
    application.state.share_repo = share_repo
    application.state.thread_repo = thread_repo
    application.state.rate_limiter = rate_limiter
    application.state.auth_service = auth_service
    application.state.page_service = page_service
    application.state.taxonomy_service = taxonomy_service
    application.state.media_service = media_service
    application.state.share_service = share_service
    application.state.asr_service = asr_service
    application.state.video_clean_service = video_clean_service
    application.state.doc_clean_service = doc_clean_service
    application.state.docs_v1_service = docs_v1_service
    application.state.threads_v1_service = threads_v1_service
    application.state.podcast_service = podcast_service

    if cfg.cors_origins:
        application.add_middleware(
            CORSMiddleware,
            allow_origins=list(cfg.cors_origins),
            allow_credentials=True,
            allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
            allow_headers=["Content-Type", "Authorization", "If-Match", "If-None-Match"],
        )

    @application.exception_handler(ServiceError)
    async def handle_service_error(_request: Request, exc: ServiceError) -> JSONResponse:
        headers: dict[str, str] = {}
        if "retryAfter" in exc.extra:
            headers["Retry-After"] = str(exc.extra["retryAfter"])
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": exc.message, **exc.extra},
            headers=headers,
        )

    application.include_router(health_router)
    application.include_router(auth_router)
    application.include_router(pages_router)
    application.include_router(sync_router)
    application.include_router(taxonomy_router)
    application.include_router(media_router)
    application.include_router(shares_router)
    application.include_router(asr_router)
    application.include_router(docs_v1_router)
    application.include_router(threads_v1_router)
    application.include_router(podcasts_v1_router)

    assets_dir = cfg.static_dir / "assets"
    if assets_dir.is_dir():
        application.mount("/assets", StaticFiles(directory=str(assets_dir)), name="static-assets")

    def _serve_spa():
        index_file = cfg.static_dir / "index.html"
        if index_file.is_file():
            return FileResponse(index_file)
        return JSONResponse({"ok": True, "service": "localmark-api"})

    @application.get("/", include_in_schema=False)
    def index():
        return _serve_spa()

    @application.get("/share/{token}", include_in_schema=False)
    def share_page(token: str):
        return _serve_spa()

    @application.get("/doc/{page_id}", include_in_schema=False)
    def doc_page(page_id: str):
        return _serve_spa()

    return application
