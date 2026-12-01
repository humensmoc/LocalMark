from __future__ import annotations

import re
import uuid
from typing import Any

from app.repositories import (
    MediaRecord,
    MediaRepository,
    PageRepository,
    ShareRecord,
    ShareRepository,
    UserRecord,
)
from app.security import generate_token, hash_token, now_ts, validate_image_id, validate_page_id
from app.services.auth import ServiceError

MEDIA_PATH_RE = re.compile(r"^media/([A-Za-z0-9_-]+)/([A-Za-z0-9._-]+)$")


def _extract_image_id(image_path: object, expected_page_id: str) -> str | None:
    if not isinstance(image_path, str):
        return None
    m = MEDIA_PATH_RE.fullmatch(image_path)
    if not m or m.group(1) != expected_page_id:
        return None
    return m.group(2)


class ShareService:
    def __init__(
        self,
        shares: ShareRepository,
        pages: PageRepository,
        media: MediaRepository,
    ) -> None:
        self.shares = shares
        self.pages = pages
        self.media = media

    def create_share(
        self,
        user: UserRecord,
        raw_page_id: str,
        *,
        annotation_ids: list[str] | None = None,
        video_mark_ids: list[str] | None = None,
        include_comment: bool = False,
        expires_in_days: int | None = None,
        public_base_url: str = "",
    ) -> dict[str, Any]:
        try:
            page_id = validate_page_id(raw_page_id)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc

        page = self.pages.get_page(user.id, page_id)
        if page is None:
            raise ServiceError(404, "网页不存在")

        ann_filter = set(annotation_ids) if annotation_ids is not None else None
        vm_filter = set(video_mark_ids) if video_mark_ids is not None else None

        allowlist: list[str] = []
        allowlist_set: set[str] = set()

        sanitized_annotations: list[dict[str, Any]] = []
        for ann in page.data.get("annotations") or []:
            if not isinstance(ann, dict):
                continue
            ann_id = str(ann.get("id") or "")
            if ann_filter is not None and ann_id not in ann_filter:
                continue
            img_id = _extract_image_id(ann.get("imagePath"), page_id)
            if img_id and img_id not in allowlist_set:
                allowlist_set.add(img_id)
                allowlist.append(img_id)
            item: dict[str, Any] = {
                "text": str(ann.get("text") or ""),
                "note": str(ann.get("note") or ""),
                "color": str(ann.get("color") or "yellow"),
            }
            if isinstance(ann.get("anchor"), dict):
                item["anchor"] = ann["anchor"]
            if img_id:
                item["imageId"] = img_id
            sanitized_annotations.append(item)

        sanitized_video_marks: list[dict[str, Any]] = []
        for vm in page.data.get("videoMarks") or []:
            if not isinstance(vm, dict):
                continue
            vm_id = str(vm.get("id") or "")
            if vm_filter is not None and vm_id not in vm_filter:
                continue
            img_id = _extract_image_id(vm.get("imagePath"), page_id)
            if img_id and img_id not in allowlist_set:
                allowlist_set.add(img_id)
                allowlist.append(img_id)
            vitem: dict[str, Any] = {
                "kind": str(vm.get("kind") or "subtitle"),
                "time": float(vm.get("time") or 0),
                "text": str(vm.get("text") or ""),
                "note": str(vm.get("note") or ""),
                "color": str(vm.get("color") or "yellow"),
            }
            if isinstance(vm.get("videoKey"), str) and vm["videoKey"]:
                vitem["videoKey"] = vm["videoKey"]
            if isinstance(vm.get("trackId"), str) and vm["trackId"]:
                vitem["trackId"] = vm["trackId"]
            if isinstance(vm.get("from"), dict):
                vitem["from"] = vm["from"]
            if isinstance(vm.get("to"), dict):
                vitem["to"] = vm["to"]
            if img_id:
                vitem["imageId"] = img_id
            sanitized_video_marks.append(vitem)

        if not sanitized_annotations and not sanitized_video_marks and not (include_comment and page.data.get("comment")):
            raise ServiceError(400, "请至少选择一条高亮、视频标注或网页评论再生成分享")

        owner_name = user.display_name.strip() or "LocalMark 用户"
        snapshot: dict[str, Any] = {
            "ownerName": owner_name,
            "title": page.title,
            "url": page.url,
            "annotations": sanitized_annotations,
            "videoMarks": sanitized_video_marks,
        }
        if include_comment and isinstance(page.data.get("comment"), str) and page.data["comment"].strip():
            snapshot["comment"] = page.data["comment"]

        token = generate_token(24)
        share_id = uuid.uuid4().hex
        expires_at = (now_ts() + expires_in_days * 86400) if expires_in_days else None

        rec = self.shares.create_share(
            share_id=share_id,
            token_hash=hash_token(token),
            owner_user_id=user.id,
            page_id=page_id,
            snapshot=snapshot,
            media_allowlist=allowlist,
            expires_at=expires_at,
        )
        base = public_base_url.rstrip("/")
        share_path = f"/share/{token}"
        return {
            "id": rec.id,
            "token": token,
            "sharePath": share_path,
            "shareUrl": f"{base}{share_path}" if base else share_path,
            "pageId": rec.page_id,
            "title": page.title,
            "annotationCount": len(sanitized_annotations),
            "videoMarkCount": len(sanitized_video_marks),
            "mediaCount": len(allowlist),
            "createdAt": rec.created_at,
            "expiresAt": rec.expires_at,
        }

    def _require_active_share(self, raw_token: str) -> ShareRecord:
        if not raw_token or len(raw_token) > 200:
            raise ServiceError(404, "分享链接不存在或已失效")
        rec = self.shares.get_by_token_hash(hash_token(raw_token))
        if rec is None or rec.revoked_at is not None:
            raise ServiceError(404, "分享链接不存在或已失效")
        if rec.expires_at is not None and rec.expires_at <= now_ts():
            raise ServiceError(404, "分享链接已过期")
        return rec

    def get_public_share(self, raw_token: str) -> dict[str, Any]:
        rec = self._require_active_share(raw_token)
        snap = rec.snapshot
        annotations = []
        for ann in snap.get("annotations") or []:
            item = {
                "text": ann.get("text", ""),
                "note": ann.get("note", ""),
                "color": ann.get("color", "yellow"),
            }
            if isinstance(ann.get("anchor"), dict):
                item["anchor"] = ann["anchor"]
            if ann.get("imageId"):
                item["imageUrl"] = f"/api/shares/{raw_token}/media/{ann['imageId']}"
            annotations.append(item)

        video_marks = []
        for vm in snap.get("videoMarks") or []:
            vitem = {
                "kind": vm.get("kind", "subtitle"),
                "time": vm.get("time", 0),
                "text": vm.get("text", ""),
                "note": vm.get("note", ""),
                "color": vm.get("color", "yellow"),
            }
            if isinstance(vm.get("videoKey"), str) and vm["videoKey"]:
                vitem["videoKey"] = vm["videoKey"]
            if isinstance(vm.get("trackId"), str) and vm["trackId"]:
                vitem["trackId"] = vm["trackId"]
            if isinstance(vm.get("from"), dict):
                vitem["from"] = vm["from"]
            if isinstance(vm.get("to"), dict):
                vitem["to"] = vm["to"]
            if vm.get("imageId"):
                vitem["imageUrl"] = f"/api/shares/{raw_token}/media/{vm['imageId']}"
            video_marks.append(vitem)

        result: dict[str, Any] = {
            "ownerName": snap.get("ownerName", "LocalMark 用户"),
            "title": snap.get("title", ""),
            "url": snap.get("url", ""),
            "annotations": annotations,
            "videoMarks": video_marks,
            "createdAt": rec.created_at,
            "expiresAt": rec.expires_at,
        }
        if snap.get("comment"):
            result["comment"] = snap["comment"]
        return result

    def get_public_share_media(
        self, raw_token: str, raw_image_id: str
    ) -> tuple[MediaRecord, bytes]:
        try:
            image_id = validate_image_id(raw_image_id)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc

        rec = self._require_active_share(raw_token)
        if image_id not in rec.media_allowlist:
            raise ServiceError(404, "图片不存在或无权访问")

        result = self.media.get_media(rec.owner_user_id, rec.page_id, image_id)
        if result is None:
            raise ServiceError(404, "图片不存在")
        return result

    def list_my_shares(self, user_id: int) -> dict[str, Any]:
        ts = now_ts()
        records = self.shares.list_by_owner(user_id)
        items = []
        for r in records:
            expired = r.expires_at is not None and r.expires_at <= ts
            status = "revoked" if r.revoked_at is not None else ("expired" if expired else "active")
            items.append(
                {
                    "id": r.id,
                    "pageId": r.page_id,
                    "title": r.snapshot.get("title", ""),
                    "url": r.snapshot.get("url", ""),
                    "annotationCount": len(r.snapshot.get("annotations") or []),
                    "videoMarkCount": len(r.snapshot.get("videoMarks") or []),
                    "mediaCount": len(r.media_allowlist),
                    "status": status,
                    "createdAt": r.created_at,
                    "expiresAt": r.expires_at,
                    "revokedAt": r.revoked_at,
                }
            )
        return {"shares": items}

    def revoke_share(self, user_id: int, share_id: str) -> dict[str, Any]:
        ok = self.shares.revoke_share(user_id, share_id)
        if not ok:
            raise ServiceError(404, "分享不存在或已撤销")
        return {"ok": True, "id": share_id}
