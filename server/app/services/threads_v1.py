from __future__ import annotations

import uuid
from typing import Any

from app.repositories import NotFoundError, ReplyRecord, ThreadRecord, ThreadRepository
from app.security import validate_page_id
from app.services.auth import ServiceError

VALID_STATUSES = {"note", "open", "pending_review", "resolved"}


def serialize_reply(rec: ReplyRecord) -> dict[str, Any]:
    return {
        "id": rec.id,
        "threadId": rec.thread_id,
        "parentReplyId": rec.parent_reply_id,
        "role": rec.role,
        "bodyMarkdown": rec.body_markdown,
        "modelName": rec.model_name,
        "createdAt": rec.created_at,
    }


def serialize_thread(rec: ThreadRecord) -> dict[str, Any]:
    return {
        "id": rec.id,
        "pageId": rec.page_id,
        "pageTitle": rec.page_title,
        "pageUrl": rec.page_url,
        "pageSourceType": rec.page_source_type,
        "pageSourcePath": rec.page_source_path,
        "annotationId": rec.annotation_id,
        "quoteText": rec.quote_text,
        "headingContext": rec.heading_context,
        "color": rec.color,
        "question": rec.question,
        "needAi": rec.need_ai,
        "status": rec.status,
        "createdAt": rec.created_at,
        "updatedAt": rec.updated_at,
        "replies": [serialize_reply(r) for r in rec.replies],
    }


class ThreadsV1Service:
    def __init__(self, threads: ThreadRepository) -> None:
        self.threads = threads

    def create_thread(
        self,
        user_id: int,
        *,
        page_id: str,
        annotation_id: str = "",
        quote_text: str = "",
        heading_context: str = "",
        color: str = "yellow",
        question: str = "",
        need_ai: bool = False,
    ) -> dict[str, Any]:
        try:
            clean_page_id = validate_page_id(page_id)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc

        status = "open" if need_ai else "note"
        thread_id = uuid.uuid4().hex
        try:
            rec = self.threads.create_thread(
                thread_id=thread_id,
                user_id=user_id,
                page_id=clean_page_id,
                annotation_id=annotation_id.strip(),
                quote_text=quote_text,
                heading_context=heading_context.strip()[:500],
                color=color.strip() or "yellow",
                question=question,
                need_ai=need_ai,
                status=status,
            )
        except NotFoundError as exc:
            raise ServiceError(404, exc.message) from exc
        return serialize_thread(rec)

    def get_thread(self, user_id: int, thread_id: str) -> dict[str, Any]:
        rec = self.threads.get_thread(user_id, thread_id)
        if rec is None:
            raise ServiceError(404, "标注线程不存在")
        return serialize_thread(rec)

    def list_threads(
        self,
        user_id: int,
        *,
        status: str | None = None,
        page_id: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> dict[str, Any]:
        clean_status = status.strip() if status else None
        if clean_status and clean_status not in VALID_STATUSES:
            raise ServiceError(400, f"无效的线程状态: {clean_status}")
        clean_page_id: str | None = None
        if page_id:
            try:
                clean_page_id = validate_page_id(page_id)
            except ValueError as exc:
                raise ServiceError(400, str(exc)) from exc
        safe_limit = max(1, min(limit, 200))
        safe_offset = max(0, offset)
        records, total = self.threads.list_threads(
            user_id,
            status=clean_status,
            page_id=clean_page_id,
            limit=safe_limit,
            offset=safe_offset,
        )
        return {
            "threads": [serialize_thread(r) for r in records],
            "total": total,
            "limit": safe_limit,
            "offset": safe_offset,
        }

    def add_reply(
        self,
        user_id: int,
        thread_id: str,
        *,
        role: str,
        body_markdown: str,
        model_name: str = "",
        parent_reply_id: str | None = None,
    ) -> dict[str, Any]:
        if role not in {"user", "assistant"}:
            raise ServiceError(400, "role 仅支持 user 或 assistant")
        clean_body = body_markdown.strip()
        if not clean_body:
            raise ServiceError(400, "回复内容不能为空")
        reply_id = uuid.uuid4().hex
        try:
            thread_rec, reply_rec = self.threads.add_reply(
                user_id=user_id,
                thread_id=thread_id,
                reply_id=reply_id,
                role=role,
                body_markdown=clean_body,
                model_name=model_name.strip()[:200],
                parent_reply_id=parent_reply_id.strip() if parent_reply_id else None,
            )
        except NotFoundError as exc:
            raise ServiceError(404, exc.message) from exc
        return {
            "reply": serialize_reply(reply_rec),
            "thread": serialize_thread(thread_rec),
        }

    def patch_thread(
        self,
        user_id: int,
        thread_id: str,
        *,
        status: str | None = None,
        question: str | None = None,
        color: str | None = None,
        need_ai: bool | None = None,
    ) -> dict[str, Any]:
        if status is not None and status not in VALID_STATUSES:
            raise ServiceError(400, f"无效的线程状态: {status}")
        try:
            rec = self.threads.update_thread(
                user_id,
                thread_id,
                status=status,
                question=question,
                color=color,
                need_ai=need_ai,
            )
        except NotFoundError as exc:
            raise ServiceError(404, exc.message) from exc
        return serialize_thread(rec)

    def delete_thread(self, user_id: int, thread_id: str) -> dict[str, Any]:
        deleted = self.threads.delete_thread(user_id, thread_id)
        if not deleted:
            raise ServiceError(404, "标注线程不存在")
        return {"ok": True, "id": thread_id}

    def get_page_thread_stats(self, user_id: int) -> dict[str, Any]:
        return {"stats": self.threads.get_page_thread_stats(user_id)}
