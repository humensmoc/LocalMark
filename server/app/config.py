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
    asr_model_dir: Path = SERVER_ROOT / "data" / "asr-models"
    asr_idle_unload_sec: int = 300
    asr_threads: int = 2
    asr_yt_dlp_bin: str = "yt-dlp"
    asr_ffmpeg_bin: str = "ffmpeg"
    podcast_asr_provider: str = "auto"  # auto | volcengine | dashscope | local
    volcengine_asr_app_key: str = ""
    volcengine_asr_access_key: str = ""
    volcengine_asr_resource_id: str = "volc.bigasr.auc"
    dashscope_api_key: str = ""
    dashscope_asr_model: str = "paraformer-v2"
    deepseek_api_key: str = ""
    deepseek_model: str = "deepseek-chat"
    deepseek_base_url: str = "https://api.deepseek.com"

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
        asr_model_dir = Path(
            os.environ.get("LOCALMARK_ASR_MODEL_DIR", str(db_path.parent / "asr-models"))
        )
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
            asr_model_dir=asr_model_dir,
            asr_idle_unload_sec=int(os.environ.get("LOCALMARK_ASR_IDLE_UNLOAD_SEC", "300")),
            asr_threads=int(os.environ.get("LOCALMARK_ASR_THREADS", "2")),
            asr_yt_dlp_bin=os.environ.get("LOCALMARK_ASR_YTDLP_BIN", "yt-dlp"),
            asr_ffmpeg_bin=os.environ.get("LOCALMARK_ASR_FFMPEG_BIN", "ffmpeg"),
            podcast_asr_provider=os.environ.get("LOCALMARK_PODCAST_ASR_PROVIDER", "auto").strip().lower(),
            volcengine_asr_app_key=os.environ.get("LOCALMARK_VOLCENGINE_ASR_APP_KEY", "").strip(),
            volcengine_asr_access_key=os.environ.get("LOCALMARK_VOLCENGINE_ASR_ACCESS_KEY", "").strip(),
            volcengine_asr_resource_id=os.environ.get(
                "LOCALMARK_VOLCENGINE_ASR_RESOURCE_ID", "volc.bigasr.auc"
            ).strip(),
            dashscope_api_key=os.environ.get("LOCALMARK_DASHSCOPE_API_KEY", "").strip(),
            dashscope_asr_model=os.environ.get("LOCALMARK_DASHSCOPE_ASR_MODEL", "paraformer-v2").strip(),
            deepseek_api_key=os.environ.get("LOCALMARK_DEEPSEEK_API_KEY", "").strip(),
            deepseek_model=os.environ.get("LOCALMARK_DEEPSEEK_MODEL", "deepseek-chat").strip(),
            deepseek_base_url=os.environ.get(
                "LOCALMARK_DEEPSEEK_BASE_URL", "https://api.deepseek.com"
            ).strip(),
        )
