from __future__ import annotations

import hashlib
from typing import Any

from app.config import Settings
from app.repositories import MediaRecord, MediaRepository
from app.security import validate_image_id, validate_page_id
from app.services.auth import ServiceError

ALLOWED_MIME_BY_MAGIC: list[tuple[bytes, str]] = [
    (b"\x89PNG\r\n\x1a\n", "image/png"),
    (b"\xff\xd8\xff", "image/jpeg"),
    (b"GIF87a", "image/gif"),
    (b"GIF89a", "image/gif"),
]


def detect_image_mime(payload: bytes) -> str | None:
    for magic, mime in ALLOWED_MIME_BY_MAGIC:
        if payload.startswith(magic):
            return mime
    if len(payload) >= 12 and payload[:4] == b"RIFF" and payload[8:12] == b"WEBP":
        return "image/webp"
    return None


class MediaService:
    def __init__(self, settings: Settings, media: MediaRepository) -> None:
        self.settings = settings
        self.media = media

    def upload_media(
        self,
        user_id: int,
        raw_page_id: str,
        raw_image_id: str,
        payload: bytes,
        declared_content_type: str | None = None,
    ) -> dict[str, Any]:
        try:
            page_id = validate_page_id(raw_page_id)
            image_id = validate_image_id(raw_image_id)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc

        if not payload:
            raise ServiceError(400, "图片内容不能为空")
        if len(payload) > self.settings.max_media_bytes:
            raise ServiceError(413, f"图片大小超过上限（{self.settings.max_media_bytes} 字节）")

        detected_mime = detect_image_mime(payload)
        if detected_mime is None:
            raise ServiceError(415, "不支持的图片格式，仅支持 PNG、JPEG、WEBP、GIF")

        if declared_content_type:
            base_declared = declared_content_type.split(";", 1)[0].strip().lower()
            if base_declared and base_declared != "application/octet-stream" and base_declared != detected_mime:
                raise ServiceError(415, f"图片 Content-Type（{base_declared}）与文件内容（{detected_mime}）不匹配")

        digest = hashlib.sha256(payload).hexdigest()
        rec = self.media.put_media(user_id, page_id, image_id, detected_mime, payload, digest)
        return {
            "pageId": rec.page_id,
            "imageId": rec.image_id,
            "path": f"media/{rec.page_id}/{rec.image_id}",
            "contentType": rec.content_type,
            "size": rec.size_bytes,
            "sha256": rec.sha256,
            "etag": f'"{rec.sha256}"',
        }

    def download_media(
        self, user_id: int, raw_page_id: str, raw_image_id: str
    ) -> tuple[MediaRecord, bytes]:
        try:
            page_id = validate_page_id(raw_page_id)
            image_id = validate_image_id(raw_image_id)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc

        result = self.media.get_media(user_id, page_id, image_id)
        if result is None:
            raise ServiceError(404, "图片不存在")
        return result
