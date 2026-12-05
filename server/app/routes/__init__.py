from .asr import router as asr_router
from .auth import router as auth_router
from .health import router as health_router
from .media import router as media_router
from .pages import router as pages_router
from .shares import router as shares_router
from .sync import router as sync_router
from .taxonomy import router as taxonomy_router

__all__ = [
    "asr_router",
    "auth_router",
    "health_router",
    "media_router",
    "pages_router",
    "shares_router",
    "sync_router",
    "taxonomy_router",
]
