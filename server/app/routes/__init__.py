from .asr import router as asr_router
from .auth import router as auth_router
from .docs_v1 import router as docs_v1_router
from .health import router as health_router
from .media import router as media_router
from .pages import router as pages_router
from .podcasts_v1 import router as podcasts_v1_router
from .shares import router as shares_router
from .sync import router as sync_router
from .taxonomy import router as taxonomy_router
from .threads_v1 import router as threads_v1_router

__all__ = [
    "asr_router",
    "auth_router",
    "docs_v1_router",
    "health_router",
    "media_router",
    "pages_router",
    "podcasts_v1_router",
    "shares_router",
    "sync_router",
    "taxonomy_router",
    "threads_v1_router",
]
