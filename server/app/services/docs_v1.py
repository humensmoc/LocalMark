from __future__ import annotations

import hashlib
import posixpath
from typing import Any

from app.repositories import PageRepository
from app.security import validate_page_id
from app.services.auth import ServiceError
from app.services.pages import serialize_page_detail


def normalize_source_path(raw: str) -> str:
    cleaned = raw.strip().replace("\\", "/")
    cleaned = posixpath.normpath(cleaned).lstrip("/")
    if not cleaned or cleaned in {".", ".."} or cleaned.startswith("../"):
        raise ServiceError(400, "source_path 路径无效")
    return cleaned


def deterministic_markdown_page_id(source_path: str) -> str:
    norm = normalize_source_path(source_path)
    return hashlib.sha256(f"md:{norm}".encode("utf-8")).hexdigest()[:16]


def compute_markdown_sha256(markdown_body: str) -> str:
    return hashlib.sha256(markdown_body.encode("utf-8")).hexdigest()


class DocsV1Service:
    def __init__(self, pages: PageRepository, doc_clean_service: Any = None) -> None:
        self.pages = pages
        self._doc_clean_service = doc_clean_service

    def upsert_markdown(
        self,
        user_id: int,
        *,
        source_path: str,
        title: str,
        markdown_body: str,
        tags: list[str] | None = None,
        category: str = "未分类",
        doc_origin: str = "ai_generated",
        content_sha256: str = "",
        source_type: str = "markdown_doc",
        url: str = "",
        author: str = "",
        published: str = "",
        site: str = "",
        force: bool = False,
        record_version: bool = True,
    ) -> dict[str, Any]:
        norm_path = normalize_source_path(source_path)
        page_id = deterministic_markdown_page_id(norm_path)
        sha = content_sha256.strip() or compute_markdown_sha256(markdown_body)
        effective_title = title.strip() or posixpath.basename(norm_path).removesuffix(".md")
        effective_url = url.strip() or f"https://localmark.local/doc/{page_id}"
        extra_meta = {
            "author": author.strip(),
            "published": published.strip(),
            "site": site.strip(),
        }
        rec, action = self.pages.upsert_markdown_doc(
            user_id,
            page_id=page_id,
            title=effective_title,
            url=effective_url,
            source_type=source_type,
            doc_origin=doc_origin.strip(),
            source_path=norm_path,
            content_sha256=sha,
            markdown_body=markdown_body,
            category_id=category.strip() or "未分类",
            tags=tags or [],
            extra_meta=extra_meta,
            force=force,
        )
        if self._doc_clean_service is not None and record_version and action in {"created", "updated"}:
            stage = "markdown"
            label = "初始 Markdown" if action == "created" else "文档更新"
            if source_type == "podcast_transcript":
                stage = "raw_text" if "未精校" in markdown_body[:600] else "cleaned"
                label = "原始逐字稿" if stage == "raw_text" else "播客文稿"
            elif source_type == "video_transcript":
                stage = "cleaned" if "AI 整理" in markdown_body[:600] else "markdown"
                label = "视频整理稿" if stage == "cleaned" else "视频文字稿"
            self._doc_clean_service.record_version(
                user_id,
                rec.page_id,
                stage=stage,
                step_label=label,
                markdown_body=markdown_body,
            )
        return {
            "status": action,
            "pageId": rec.page_id,
            "sourcePath": rec.source_path,
            "contentSha256": rec.content_sha256,
            "revision": rec.revision,
            "page": serialize_page_detail(rec),
        }

    def batch_check(
        self, user_id: int, items: list[dict[str, str]]
    ) -> dict[str, Any]:
        normalized_items: list[tuple[str, str]] = []
        for item in items:
            norm_path = normalize_source_path(item["source_path"])
            normalized_items.append((norm_path, (item.get("content_sha256") or "").strip()))

        existing_map = self.pages.get_hashes_by_source_paths(
            user_id, [p for p, _ in normalized_items]
        )
        need_upload: list[dict[str, Any]] = []
        unchanged: list[dict[str, Any]] = []
        for norm_path, sha in normalized_items:
            found = existing_map.get(norm_path)
            if found is None:
                need_upload.append(
                    {
                        "source_path": norm_path,
                        "pageId": deterministic_markdown_page_id(norm_path),
                        "reason": "new",
                    }
                )
            elif not sha or found[1] != sha:
                need_upload.append(
                    {
                        "source_path": norm_path,
                        "pageId": found[0],
                        "reason": "modified",
                    }
                )
            else:
                unchanged.append(
                    {
                        "source_path": norm_path,
                        "pageId": found[0],
                    }
                )
        return {
            "needUpload": need_upload,
            "unchanged": unchanged,
            "needUploadCount": len(need_upload),
            "unchangedCount": len(unchanged),
        }

    def get_doc_content(self, user_id: int, raw_page_id: str) -> dict[str, Any]:
        try:
            page_id = validate_page_id(raw_page_id)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc
        rec = self.pages.get_page(user_id, page_id)
        if rec is None:
            raise ServiceError(404, "文档不存在")
        article = rec.data.get("article") if isinstance(rec.data, dict) else None
        md = rec.markdown_body
        if not md and isinstance(article, dict) and isinstance(article.get("markdown"), str):
            md = article["markdown"]
        return {
            "pageId": rec.page_id,
            "title": rec.title,
            "url": rec.url,
            "sourceType": rec.source_type,
            "docOrigin": rec.doc_origin,
            "sourcePath": rec.source_path,
            "contentSha256": rec.content_sha256,
            "markdownBody": md,
            "categoryId": rec.category_id,
            "tags": rec.tags,
            "revision": rec.revision,
            "updatedAt": rec.updated_at,
        }
