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
