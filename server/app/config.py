from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

SERVER_ROOT = Path(__file__).resolve().parent.parent


def _env_bool(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    db_path: Path = SERVER_ROOT / "data" / "localmark.sqlite3"
    media_dir: Path = SERVER_ROOT / "data" / "media"
    static_dir: Path = SERVER_ROOT / "static"
    allow_public_register: bool = False
    session_days: int = 30
    session_cookie_name: str = "lm_session"
    cookie_secure: bool = True
    max_json_bytes: int = 4 * 1024 * 1024
    max_media_bytes: int = 20 * 1024 * 1024
    login_rate_limit_max: int = 5
    login_rate_limit_window_sec: int = 60
    cors_origins: tuple[str, ...] = ()

    @classmethod
    def from_env(cls) -> "Settings":
        db_path = Path(
            os.environ.get("LOCALMARK_DB_PATH", str(SERVER_ROOT / "data" / "localmark.sqlite3"))
        )
        media_dir = Path(
            os.environ.get("LOCALMARK_MEDIA_DIR", str(db_path.parent / "media"))
        )
        static_dir = Path(
            os.environ.get("LOCALMARK_STATIC_DIR", str(SERVER_ROOT / "static"))
        )
        cors_raw = os.environ.get("LOCALMARK_CORS_ORIGINS", "").strip()
        cors_origins = tuple(o.strip() for o in cors_raw.split(",") if o.strip())
        return cls(
            db_path=db_path,
            media_dir=media_dir,
            static_dir=static_dir,
            allow_public_register=_env_bool("ALLOW_PUBLIC_REGISTER", False),
            session_days=int(os.environ.get("LOCALMARK_SESSION_DAYS", "30")),
            session_cookie_name=os.environ.get("LOCALMARK_SESSION_COOKIE", "lm_session"),
            cookie_secure=_env_bool("LOCALMARK_COOKIE_SECURE", True),
            max_json_bytes=int(os.environ.get("LOCALMARK_MAX_JSON_BYTES", str(4 * 1024 * 1024))),
            max_media_bytes=int(os.environ.get("LOCALMARK_MAX_MEDIA_BYTES", str(20 * 1024 * 1024))),
            login_rate_limit_max=int(os.environ.get("LOCALMARK_LOGIN_RATE_LIMIT_MAX", "5")),
            login_rate_limit_window_sec=int(
                os.environ.get("LOCALMARK_LOGIN_RATE_LIMIT_WINDOW_SEC", "60")
            ),
            cors_origins=cors_origins,
        )
