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


def serialize_page_summary(rec: PageRecord) -> dict[str, Any]:
    return {
        "pageId": rec.page_id,
        "title": rec.title,
        "url": rec.url,
        "categoryId": rec.category_id,
        "tags": rec.tags,
        "revision": rec.revision,
        "syncSeq": rec.sync_seq,
        "createdAt": rec.created_at,
        "updatedAt": rec.updated_at,
    }


def serialize_page_detail(rec: PageRecord) -> dict[str, Any]:
    return {
        "pageId": rec.page_id,
        "title": rec.title,
        "url": rec.url,
        "categoryId": rec.category_id,
        "tags": rec.tags,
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
        limit: int = 50,
        offset: int = 0,
    ) -> dict[str, Any]:
        safe_limit = max(1, min(limit, 200))
        safe_offset = max(0, offset)
        records, total = self.pages.list_pages(
            user_id,
            q=q,
            category_id=category_id,
            tag_id=tag_id,
            limit=safe_limit,
            offset=safe_offset,
        )
        return {
            "pages": [serialize_page_summary(r) for r in records],
            "total": total,
            "limit": safe_limit,
            "offset": safe_offset,
        }

    def get_page(self, user_id: int, raw_page_id: str) -> dict[str, Any]:
        try:
            page_id = validate_page_id(raw_page_id)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc
        rec = self.pages.get_page(user_id, page_id)
        if rec is None:
            raise ServiceError(404, "网页不存在")
        return serialize_page_detail(rec)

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
