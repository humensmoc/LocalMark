from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol


@dataclass(frozen=True)
class UserRecord:
    id: int
    email: str
    display_name: str
    password_hash: str
    password_salt: str
    created_at: int
    updated_at: int


@dataclass(frozen=True)
class SessionRecord:
    id: str
    user_id: int
    client_type: str
    device_desc: str
    created_at: int
    last_used_at: int
    expires_at: int


@dataclass(frozen=True)
class ApiTokenRecord:
    id: str
    user_id: int
    name: str
    token_prefix: str
    created_at: int
    last_used_at: int | None
    expires_at: int | None
    revoked_at: int | None


@dataclass(frozen=True)
class PageRecord:
    user_id: int
    page_id: str
    title: str
    url: str
    category_id: str
    tags: list[str]
    data: dict[str, Any]
    revision: int
    sync_seq: int
    created_at: int
    updated_at: int
    deleted_at: int | None
    source_type: str = "web"
    doc_origin: str = ""
    source_path: str = ""
    content_sha256: str = ""
    markdown_body: str = ""


@dataclass(frozen=True)
class ReplyRecord:
    id: str
    thread_id: str
    parent_reply_id: str | None
    role: str
    body_markdown: str
    model_name: str
    created_at: int


@dataclass(frozen=True)
class ThreadRecord:
    id: str
    user_id: int
    page_id: str
    annotation_id: str
    quote_text: str
    heading_context: str
    color: str
    question: str
    need_ai: bool
    status: str
    created_at: int
    updated_at: int
    page_title: str = ""
    page_url: str = ""
    page_source_type: str = "web"
    page_source_path: str = ""
    replies: tuple[ReplyRecord, ...] = ()


@dataclass(frozen=True)
class TaxonomyRecord:
    user_id: int
    data: dict[str, Any]
    revision: int
    updated_at: int


@dataclass(frozen=True)
class MediaRecord:
    user_id: int
    page_id: str
    image_id: str
    content_type: str
    size_bytes: int
    sha256: str
    created_at: int
    updated_at: int


@dataclass(frozen=True)
class ShareRecord:
    id: str
    owner_user_id: int
    page_id: str
    snapshot: dict[str, Any]
    media_allowlist: list[str]
    created_at: int
    expires_at: int | None
    revoked_at: int | None


class ConflictError(Exception):
    def __init__(self, message: str, detail: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.detail = detail or {}


class NotFoundError(Exception):
    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class AlreadyExistsError(Exception):
    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class UserRepository(Protocol):
    def create_user(
        self, email: str, password_hash: str, password_salt: str, display_name: str = ""
    ) -> UserRecord: ...
    def get_by_email(self, email: str) -> UserRecord | None: ...
    def get_by_id(self, user_id: int) -> UserRecord | None: ...
    def update_password(self, email: str, password_hash: str, password_salt: str) -> UserRecord: ...
    def list_users(self) -> list[UserRecord]: ...


class SessionRepository(Protocol):
    def create_session(
        self,
        session_id: str,
        token_hash: str,
        user_id: int,
        client_type: str,
        device_desc: str,
        expires_at: int,
    ) -> SessionRecord: ...
    def get_valid_session_by_token_hash(
        self, token_hash: str, now: int, slide_to: int | None = None
    ) -> SessionRecord | None: ...
    def list_user_sessions(self, user_id: int, now: int) -> list[SessionRecord]: ...
    def delete_by_token_hash(self, token_hash: str) -> bool: ...
    def delete_user_session(self, user_id: int, session_id: str) -> bool: ...


class ApiTokenRepository(Protocol):
    def create_token(
        self,
        token_id: str,
        user_id: int,
        name: str,
        token_hash: str,
        token_prefix: str,
        expires_at: int | None,
    ) -> ApiTokenRecord: ...
    def get_valid_by_token_hash(self, token_hash: str, now: int) -> ApiTokenRecord | None: ...
    def list_user_tokens(self, user_id: int) -> list[ApiTokenRecord]: ...
    def revoke_user_token(self, user_id: int, token_id: str) -> bool: ...


class PageRepository(Protocol):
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
    ) -> tuple[list[PageRecord], int]: ...
    def compute_facets(
        self,
        user_id: int,
        *,
        q: str | None = None,
        category_id: str | None = None,
        tag_ids: list[str] | None = None,
        ratings: list[str] | None = None,
        source_type: str | None = None,
        doc_origin: str | None = None,
        thread_status: str | None = None,
    ) -> dict[str, dict[str, int]]: ...
    def get_page(self, user_id: int, page_id: str, *, include_deleted: bool = False) -> PageRecord | None: ...
    def create_page(self, user_id: int, page_id: str, data: dict[str, Any]) -> PageRecord: ...
    def update_page(
        self, user_id: int, page_id: str, data: dict[str, Any], expected_revision: int
    ) -> PageRecord: ...
    def soft_delete_page(
        self, user_id: int, page_id: str, expected_revision: int | None = None
    ) -> PageRecord: ...
    def list_changes(
        self, user_id: int, since_seq: int, limit: int = 200
    ) -> tuple[list[PageRecord], int, bool, int]: ...
    def get_hashes_by_source_paths(self, user_id: int, source_paths: list[str]) -> dict[str, tuple[str, str]]: ...
    def upsert_markdown_doc(
        self,
        user_id: int,
        *,
        page_id: str,
        title: str,
        url: str,
        source_type: str,
        doc_origin: str,
        source_path: str,
        content_sha256: str,
        markdown_body: str,
        category_id: str,
        tags: list[str],
        extra_meta: dict[str, Any] | None = None,
        force: bool = False,
    ) -> tuple[PageRecord, str]: ...
    def get_thread_counts_for_pages(
        self, user_id: int, page_ids: list[str]
    ) -> dict[str, dict[str, int]]: ...
    def get_cleaned_page_ids(
        self, user_id: int, page_ids: list[str]
    ) -> set[str]: ...


class ThreadRepository(Protocol):
    def create_thread(
        self,
        *,
        thread_id: str,
        user_id: int,
        page_id: str,
        annotation_id: str,
        quote_text: str,
        heading_context: str,
        color: str,
        question: str,
        need_ai: bool,
        status: str,
    ) -> ThreadRecord: ...
    def get_thread(self, user_id: int, thread_id: str) -> ThreadRecord | None: ...
    def list_threads(
        self,
        user_id: int,
        *,
        status: str | None = None,
        page_id: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[ThreadRecord], int]: ...
    def add_reply(
        self,
        *,
        user_id: int,
        thread_id: str,
        reply_id: str,
        role: str,
        body_markdown: str,
        model_name: str = "",
        parent_reply_id: str | None = None,
    ) -> tuple[ThreadRecord, ReplyRecord]: ...
    def update_thread(
        self,
        user_id: int,
        thread_id: str,
        *,
        status: str | None = None,
        question: str | None = None,
        color: str | None = None,
        need_ai: bool | None = None,
    ) -> ThreadRecord: ...
    def delete_thread(self, user_id: int, thread_id: str) -> bool: ...
    def get_page_thread_stats(self, user_id: int) -> dict[str, dict[str, int]]: ...


class TaxonomyRepository(Protocol):
    def get_taxonomy(self, user_id: int) -> TaxonomyRecord | None: ...
    def upsert_taxonomy(
        self, user_id: int, data: dict[str, Any], expected_revision: int
    ) -> TaxonomyRecord: ...


class MediaRepository(Protocol):
    def put_media(
        self,
        user_id: int,
        page_id: str,
        image_id: str,
        content_type: str,
        payload: bytes,
        sha256: str,
    ) -> MediaRecord: ...
    def get_media(self, user_id: int, page_id: str, image_id: str) -> tuple[MediaRecord, bytes] | None: ...


class ShareRepository(Protocol):
    def create_share(
        self,
        share_id: str,
        token_hash: str,
        owner_user_id: int,
        page_id: str,
        snapshot: dict[str, Any],
        media_allowlist: list[str],
        expires_at: int | None,
    ) -> ShareRecord: ...
    def get_by_token_hash(self, token_hash: str) -> ShareRecord | None: ...
    def list_by_owner(self, owner_user_id: int) -> list[ShareRecord]: ...
    def revoke_share(self, owner_user_id: int, share_id: str) -> bool: ...
