from __future__ import annotations

from typing import Any

from app.repositories import (
    AlreadyExistsError,
    ConflictError,
    NotFoundError,
    PageRecord,
    PageRepository,
    TaxonomyRepository,
)
from app.security import validate_page_id
from app.services.auth import ServiceError


def infer_content_stage(
    rec: PageRecord,
    *,
    has_cleaned_version: bool = False,
) -> int:
    """Infer 4-stage content lifecycle (1=原始, 2=文本, 3=Markdown, 4=清洗)."""
    if has_cleaned_version:
        return 4
    data = rec.data if isinstance(rec.data, dict) else {}
    article = data.get("article")
    md = (rec.markdown_body or "").strip()
    if not md and isinstance(article, dict) and isinstance(article.get("markdown"), str):
        md = article["markdown"].strip()
    source_type = rec.source_type or "web"
    if md:
        head = md[:600]
        if source_type in {"podcast_transcript", "video_transcript"}:
            if "未精校" in head or "原始逐字稿" in head:
                return 2
            if "AI 整理" in head or "AI 精整" in head or "AI 清洗" in head or "## 摘要" in head:
                return 4
            return 3
        if "AI 整理" in head or "AI 精整" in head or "AI 清洗" in head:
            return 4
        return 3
    video_marks = data.get("videoMarks") if isinstance(data.get("videoMarks"), list) else []
    if source_type == "video_transcript" and any(
        isinstance(m, dict) and m.get("kind") == "subtitle" for m in video_marks
    ):
        return 2
    return 1


def serialize_page_summary(
    rec: PageRecord,
    thread_counts: dict[str, int] | None = None,
    *,
    has_cleaned_version: bool = False,
) -> dict[str, Any]:
    data = rec.data if isinstance(rec.data, dict) else {}
    annotations = data.get("annotations") if isinstance(data.get("annotations"), list) else []
    video_marks = data.get("videoMarks") if isinstance(data.get("videoMarks"), list) else []
    note_count = sum(
        1
        for m in [*annotations, *video_marks]
        if isinstance(m, dict) and isinstance(m.get("note"), str) and m["note"].strip()
    )
    article = data.get("article")
    counts = thread_counts or {}
    summary: dict[str, Any] = {
        "pageId": rec.page_id,
        "title": rec.title,
        "url": rec.url,
        "categoryId": rec.category_id,
        "tags": rec.tags,
        "sourceType": rec.source_type,
        "docOrigin": rec.doc_origin,
        "sourcePath": rec.source_path,
        "annotationCount": len(annotations),
        "videoMarkCount": len(video_marks),
        "noteCount": note_count,
        "webNoteCount": int(counts.get("web_notes", 0)),
        "hasArticle": bool(rec.markdown_body or (isinstance(article, dict) and article.get("markdown"))),
        "contentStage": infer_content_stage(rec, has_cleaned_version=has_cleaned_version),
        "openThreadCount": int(counts.get("open", 0)),
        "pendingReviewThreadCount": int(counts.get("pending_review", 0)),
        "resolvedThreadCount": int(counts.get("resolved", 0)),
        "totalThreadReplyCount": int(counts.get("total_replies", 0)),
        "webHighlightCount": int(counts.get("web_highlights", 0)),
        "revision": rec.revision,
        "syncSeq": rec.sync_seq,
        "createdAt": rec.created_at,
        "updatedAt": rec.updated_at,
    }
    if isinstance(data.get("favicon"), str) and data["favicon"]:
        summary["favicon"] = data["favicon"]
    rating = data.get("rating")
    if isinstance(rating, (int, float)) and not isinstance(rating, bool):
        summary["rating"] = int(rating)
    if isinstance(data.get("comment"), str) and data["comment"].strip():
        summary["comment"] = data["comment"]
    return summary


def serialize_page_detail(
    rec: PageRecord, *, has_cleaned_version: bool = False
) -> dict[str, Any]:
    return {
        "pageId": rec.page_id,
        "title": rec.title,
        "url": rec.url,
        "categoryId": rec.category_id,
        "tags": rec.tags,
        "sourceType": rec.source_type,
        "docOrigin": rec.doc_origin,
        "sourcePath": rec.source_path,
        "contentSha256": rec.content_sha256,
        "markdownBody": rec.markdown_body,
        "contentStage": infer_content_stage(rec, has_cleaned_version=has_cleaned_version),
        "data": rec.data,
        "revision": rec.revision,
        "syncSeq": rec.sync_seq,
        "createdAt": rec.created_at,
        "updatedAt": rec.updated_at,
        "deletedAt": rec.deleted_at,
    }


class PageService:
    def __init__(self, pages: PageRepository, taxonomies: TaxonomyRepository) -> None:
        self.pages = pages
        self.taxonomies = taxonomies

    def list_pages(
        self,
        user_id: int,
        *,
        q: str | None = None,
        category_id: str | None = None,
        tag_id: str | None = None,
        tag_ids: list[str] | None = None,
        ratings: list[str] | None = None,
        source_type: str | None = None,
        doc_origin: str | None = None,
        thread_status: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> dict[str, Any]:
        safe_limit = max(1, min(limit, 200))
        safe_offset = max(0, offset)
        merged_tags = list(dict.fromkeys([*(tag_ids or []), *([tag_id] if tag_id else [])]))
        records, total = self.pages.list_pages(
            user_id,
            q=q,
            category_id=category_id,
            tag_id=None,
            tag_ids=merged_tags or None,
            ratings=ratings or None,
            source_type=source_type or None,
            doc_origin=doc_origin or None,
            thread_status=thread_status or None,
            limit=safe_limit,
            offset=safe_offset,
        )
        facets = self.pages.compute_facets(
            user_id,
            q=q,
            category_id=category_id,
            tag_ids=merged_tags or None,
            ratings=ratings or None,
            source_type=source_type or None,
            doc_origin=doc_origin or None,
            thread_status=thread_status or None,
        )
        page_ids = [r.page_id for r in records]
        thread_counts_map = self.pages.get_thread_counts_for_pages(user_id, page_ids)
        cleaned_ids = self.pages.get_cleaned_page_ids(user_id, page_ids)
        return {
            "pages": [
                serialize_page_summary(
                    r,
                    thread_counts_map.get(r.page_id),
                    has_cleaned_version=(r.page_id in cleaned_ids),
                )
                for r in records
            ],
            "total": total,
            "limit": safe_limit,
            "offset": safe_offset,
            "facets": facets,
        }

    def get_page(self, user_id: int, raw_page_id: str) -> dict[str, Any]:
        try:
            page_id = validate_page_id(raw_page_id)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc
        rec = self.pages.get_page(user_id, page_id)
        if rec is None:
            raise ServiceError(404, "网页不存在")
        cleaned_ids = self.pages.get_cleaned_page_ids(user_id, [rec.page_id])
        return serialize_page_detail(rec, has_cleaned_version=(rec.page_id in cleaned_ids))

    def create_page(self, user_id: int, raw_page_id: str, data: dict[str, Any]) -> dict[str, Any]:
        try:
            page_id = validate_page_id(raw_page_id)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc
        try:
            rec = self.pages.create_page(user_id, page_id, data)
        except AlreadyExistsError as exc:
            raise ServiceError(409, exc.message) from exc
        except ConflictError as exc:
            raise ServiceError(409, exc.message, exc.detail) from exc
        return serialize_page_detail(rec)

    def update_page(
        self, user_id: int, raw_page_id: str, data: dict[str, Any], expected_revision: int
    ) -> dict[str, Any]:
        try:
            page_id = validate_page_id(raw_page_id)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc
        try:
            rec = self.pages.update_page(user_id, page_id, data, expected_revision)
        except NotFoundError as exc:
            raise ServiceError(404, exc.message) from exc
        except ConflictError as exc:
            raise ServiceError(409, exc.message, exc.detail) from exc
        return serialize_page_detail(rec)

    def delete_page(
        self, user_id: int, raw_page_id: str, expected_revision: int | None = None
    ) -> dict[str, Any]:
        try:
            page_id = validate_page_id(raw_page_id)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc
        try:
            rec = self.pages.soft_delete_page(user_id, page_id, expected_revision)
        except NotFoundError as exc:
            raise ServiceError(404, exc.message) from exc
        except ConflictError as exc:
            raise ServiceError(409, exc.message, exc.detail) from exc
        return {
            "pageId": rec.page_id,
            "revision": rec.revision,
            "syncSeq": rec.sync_seq,
            "deletedAt": rec.deleted_at,
            "updatedAt": rec.updated_at,
        }

    def sync_changes(self, user_id: int, since_seq: int, limit: int = 200) -> dict[str, Any]:
        safe_since = max(0, since_seq)
        safe_limit = max(1, min(limit, 500))
        records, next_seq, has_more, min_retained_seq = self.pages.list_changes(
            user_id, safe_since, safe_limit
        )
        tax = self.taxonomies.get_taxonomy(user_id)
        changes = []
        for r in records:
            if r.deleted_at is not None:
                changes.append(
                    {
                        "pageId": r.page_id,
                        "revision": r.revision,
                        "syncSeq": r.sync_seq,
                        "updatedAt": r.updated_at,
                        "deletedAt": r.deleted_at,
                        "data": None,
                    }
                )
            else:
                changes.append(serialize_page_detail(r))
        return {
            "changes": changes,
            "nextSeq": next_seq,
            "hasMore": has_more,
            "minRetainedSeq": min_retained_seq,
            "taxonomyRevision": tax.revision if tax else 0,
        }
