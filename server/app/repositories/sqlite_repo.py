from __future__ import annotations

import json
import os
import re
import sqlite3
import tempfile
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from app.db import connect_sqlite
from app.security import now_ts

from .base import (
    AlreadyExistsError,
    ApiTokenRecord,
    ConflictError,
    MediaRecord,
    NotFoundError,
    PageRecord,
    ReplyRecord,
    SessionRecord,
    ShareRecord,
    TaxonomyRecord,
    ThreadRecord,
    UserRecord,
)

CJK_CHAR_RE = re.compile(r"([\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff])")
FTS_TOKEN_RE = re.compile(r"[0-9A-Za-z_\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+")


def _tokenize_fts(text: str) -> str:
    if not text:
        return ""
    return CJK_CHAR_RE.sub(r" \1 ", text)


def _build_fts_query(raw: str) -> str:
    spaced = _tokenize_fts(raw)
    tokens = [t for t in FTS_TOKEN_RE.findall(spaced) if t]
    if not tokens:
        return ""
    return " ".join(f'"{t}"' for t in tokens)


def _iso_utc(ts: int) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _sanitize_folder_name(raw: str, fallback: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "_", raw).strip(" .")
    if not cleaned or cleaned in {".", ".."}:
        return fallback
    return cleaned[:120].rstrip(" .") or fallback


def _infer_source_type(data: dict[str, Any], url: str) -> str:
    explicit = str(data.get("sourceType") or data.get("source_type") or "").strip()
    if explicit in {"web", "video_transcript", "podcast_transcript", "markdown_doc"}:
        return explicit
    video_marks = data.get("videoMarks")
    if isinstance(video_marks, list) and len(video_marks) > 0:
        return "video_transcript"
    lower_url = url.lower()
    if any(h in lower_url for h in ("bilibili.com/video", "youtube.com/watch", "youtu.be/", "gdcvault.com/")):
        return "video_transcript"
    if any(h in lower_url for h in ("xiaoyuzhoufm.com/episode/", "gcores.com/radios/", "podcasts.apple.com/")):
        return "podcast_transcript"
    return "web"


def _extract_page_index_fields(
    data: dict[str, Any],
) -> tuple[str, str, str, list[str], str, str, str, str, str, str]:
    title = str(data.get("title") or "")
    url = str(data.get("url") or "")
    category_id = str(data.get("categoryId") or data.get("category_id") or "")
    raw_tags = data.get("tagIds")
    if not isinstance(raw_tags, list):
        raw_tags = data.get("tags")
    tags = [str(t) for t in raw_tags] if isinstance(raw_tags, list) else []

    source_type = _infer_source_type(data, url)
    doc_origin = str(data.get("docOrigin") or data.get("doc_origin") or "")
    source_path = str(data.get("sourcePath") or data.get("source_path") or "")
    content_sha256 = str(data.get("contentSha256") or data.get("content_sha256") or "")
    article = data.get("article")
    markdown_body = ""
    if isinstance(data.get("markdownBody"), str) and data["markdownBody"]:
        markdown_body = data["markdownBody"]
    elif isinstance(article, dict) and isinstance(article.get("markdown"), str):
        markdown_body = article["markdown"]

    body_parts: list[str] = []
    comment = data.get("comment")
    if isinstance(comment, str) and comment:
        body_parts.append(comment)

    if markdown_body:
        body_parts.append(markdown_body)

    for ann in data.get("annotations") or []:
        if not isinstance(ann, dict):
            continue
        if isinstance(ann.get("text"), str) and ann["text"]:
            body_parts.append(ann["text"])
        if isinstance(ann.get("note"), str) and ann["note"]:
            body_parts.append(ann["note"])

    for vm in data.get("videoMarks") or []:
        if not isinstance(vm, dict):
            continue
        if isinstance(vm.get("text"), str) and vm["text"]:
            body_parts.append(vm["text"])
        if isinstance(vm.get("note"), str) and vm["note"]:
            body_parts.append(vm["note"])

    return (
        title,
        url,
        category_id,
        tags,
        "\n".join(body_parts),
        source_type,
        doc_origin,
        source_path,
        content_sha256,
        markdown_body,
    )


@contextmanager
def _transaction(db_path: Path, *, write: bool = False) -> Iterator[sqlite3.Connection]:
    conn = connect_sqlite(db_path)
    try:
        if write:
            conn.execute("BEGIN IMMEDIATE")
        yield conn
        if write:
            conn.execute("COMMIT")
    except Exception:
        if write:
            try:
                conn.execute("ROLLBACK")
            except sqlite3.Error:
                pass
        raise
    finally:
        conn.close()


def _next_sync_seq(conn: sqlite3.Connection, user_id: int) -> int:
    conn.execute(
        "INSERT OR IGNORE INTO user_sync_state(user_id, last_seq, min_retained_seq) VALUES (?, 0, 0)",
        (user_id,),
    )
    conn.execute(
        "UPDATE user_sync_state SET last_seq = last_seq + 1 WHERE user_id = ?",
        (user_id,),
    )
    row = conn.execute(
        "SELECT last_seq FROM user_sync_state WHERE user_id = ?",
        (user_id,),
    ).fetchone()
    return int(row["last_seq"])


def _upsert_page_fts(
    conn: sqlite3.Connection,
    user_id: int,
    page_id: str,
    title: str,
    url: str,
    body: str,
) -> None:
    conn.execute(
        "DELETE FROM pages_fts WHERE user_id = ? AND page_id = ?",
        (user_id, page_id),
    )
    conn.execute(
        "INSERT INTO pages_fts(user_id, page_id, title, url, body) VALUES (?, ?, ?, ?, ?)",
        (user_id, page_id, _tokenize_fts(title), _tokenize_fts(url), _tokenize_fts(body)),
    )


def _delete_page_fts(conn: sqlite3.Connection, user_id: int, page_id: str) -> None:
    conn.execute(
        "DELETE FROM pages_fts WHERE user_id = ? AND page_id = ?",
        (user_id, page_id),
    )


def _row_to_user(row: sqlite3.Row) -> UserRecord:
    return UserRecord(
        id=int(row["id"]),
        email=str(row["email"]),
        display_name=str(row["display_name"]),
        password_hash=str(row["password_hash"]),
        password_salt=str(row["password_salt"]),
        created_at=int(row["created_at"]),
        updated_at=int(row["updated_at"]),
    )


def _row_to_session(row: sqlite3.Row) -> SessionRecord:
    return SessionRecord(
        id=str(row["id"]),
        user_id=int(row["user_id"]),
        client_type=str(row["client_type"]),
        device_desc=str(row["device_desc"]),
        created_at=int(row["created_at"]),
        last_used_at=int(row["last_used_at"]),
        expires_at=int(row["expires_at"]),
    )


def _row_to_page(row: sqlite3.Row) -> PageRecord:
    keys = set(row.keys())
    return PageRecord(
        user_id=int(row["user_id"]),
        page_id=str(row["page_id"]),
        title=str(row["title"]),
        url=str(row["url"]),
        category_id=str(row["category_id"]),
        tags=json.loads(row["tags_json"]),
        data=json.loads(row["data_json"]),
        revision=int(row["revision"]),
        sync_seq=int(row["sync_seq"]),
        created_at=int(row["created_at"]),
        updated_at=int(row["updated_at"]),
        deleted_at=int(row["deleted_at"]) if row["deleted_at"] is not None else None,
        source_type=str(row["source_type"]) if "source_type" in keys and row["source_type"] else "web",
        doc_origin=str(row["doc_origin"]) if "doc_origin" in keys and row["doc_origin"] else "",
        source_path=str(row["source_path"]) if "source_path" in keys and row["source_path"] else "",
        content_sha256=str(row["content_sha256"]) if "content_sha256" in keys and row["content_sha256"] else "",
        markdown_body=str(row["markdown_body"]) if "markdown_body" in keys and row["markdown_body"] else "",
    )


def _row_to_api_token(row: sqlite3.Row) -> ApiTokenRecord:
    return ApiTokenRecord(
        id=str(row["id"]),
        user_id=int(row["user_id"]),
        name=str(row["name"]),
        token_prefix=str(row["token_prefix"]),
        created_at=int(row["created_at"]),
        last_used_at=int(row["last_used_at"]) if row["last_used_at"] is not None else None,
        expires_at=int(row["expires_at"]) if row["expires_at"] is not None else None,
        revoked_at=int(row["revoked_at"]) if row["revoked_at"] is not None else None,
    )


def _row_to_reply(row: sqlite3.Row) -> ReplyRecord:
    return ReplyRecord(
        id=str(row["id"]),
        thread_id=str(row["thread_id"]),
        parent_reply_id=str(row["parent_reply_id"]) if row["parent_reply_id"] is not None else None,
        role=str(row["role"]),
        body_markdown=str(row["body_markdown"]),
        model_name=str(row["model_name"] or ""),
        created_at=int(row["created_at"]),
    )


def _row_to_thread(row: sqlite3.Row, replies: tuple[ReplyRecord, ...] = ()) -> ThreadRecord:
    keys = set(row.keys())
    return ThreadRecord(
        id=str(row["id"]),
        user_id=int(row["user_id"]),
        page_id=str(row["page_id"]),
        annotation_id=str(row["annotation_id"] or ""),
        quote_text=str(row["quote_text"] or ""),
        heading_context=str(row["heading_context"] or ""),
        color=str(row["color"] or "yellow"),
        question=str(row["question"] or ""),
        need_ai=bool(int(row["need_ai"])),
        status=str(row["status"] or "note"),
        created_at=int(row["created_at"]),
        updated_at=int(row["updated_at"]),
        page_title=str(row["page_title"] or "") if "page_title" in keys else "",
        page_url=str(row["page_url"] or "") if "page_url" in keys else "",
        page_source_type=str(row["page_source_type"] or "web") if "page_source_type" in keys else "web",
        page_source_path=str(row["page_source_path"] or "") if "page_source_path" in keys else "",
        replies=replies,
    )


class SqliteUserRepository:
    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path

    def create_user(
        self, email: str, password_hash: str, password_salt: str, display_name: str = ""
    ) -> UserRecord:
        ts = now_ts()
        with _transaction(self.db_path, write=True) as conn:
            try:
                cur = conn.execute(
                    """
                    INSERT INTO users(email, display_name, password_hash, password_salt, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (email, display_name, password_hash, password_salt, ts, ts),
                )
            except sqlite3.IntegrityError as exc:
                raise AlreadyExistsError("邮箱已经注册") from exc
            user_id = int(cur.lastrowid)
            conn.execute(
                "INSERT OR IGNORE INTO user_sync_state(user_id, last_seq, min_retained_seq) VALUES (?, 0, 0)",
                (user_id,),
            )
            row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            return _row_to_user(row)

    def get_by_email(self, email: str) -> UserRecord | None:
        with _transaction(self.db_path) as conn:
            row = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
            return _row_to_user(row) if row else None

    def get_by_id(self, user_id: int) -> UserRecord | None:
        with _transaction(self.db_path) as conn:
            row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            return _row_to_user(row) if row else None

    def update_password(self, email: str, password_hash: str, password_salt: str) -> UserRecord:
        ts = now_ts()
        with _transaction(self.db_path, write=True) as conn:
            cur = conn.execute(
                "UPDATE users SET password_hash = ?, password_salt = ?, updated_at = ? WHERE email = ?",
                (password_hash, password_salt, ts, email),
            )
            if cur.rowcount != 1:
                raise NotFoundError("用户不存在")
            row = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
            return _row_to_user(row)

    def list_users(self) -> list[UserRecord]:
        with _transaction(self.db_path) as conn:
            rows = conn.execute("SELECT * FROM users ORDER BY id ASC").fetchall()
            return [_row_to_user(r) for r in rows]


class SqliteSessionRepository:
    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path

    def create_session(
        self,
        session_id: str,
        token_hash: str,
        user_id: int,
        client_type: str,
        device_desc: str,
        expires_at: int,
    ) -> SessionRecord:
        ts = now_ts()
        with _transaction(self.db_path, write=True) as conn:
            conn.execute(
                """
                INSERT INTO sessions(id, token_hash, user_id, client_type, device_desc, created_at, last_used_at, expires_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (session_id, token_hash, user_id, client_type, device_desc, ts, ts, expires_at),
            )
            row = conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
            return _row_to_session(row)

    def get_valid_session_by_token_hash(
        self, token_hash: str, now: int, slide_to: int | None = None
    ) -> SessionRecord | None:
        with _transaction(self.db_path, write=slide_to is not None) as conn:
            row = conn.execute(
                "SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?",
                (token_hash, now),
            ).fetchone()
            if row is None:
                return None
            if slide_to is not None and slide_to > int(row["expires_at"]):
                conn.execute(
                    "UPDATE sessions SET last_used_at = ?, expires_at = ? WHERE id = ?",
                    (now, slide_to, row["id"]),
                )
                row = conn.execute("SELECT * FROM sessions WHERE id = ?", (row["id"],)).fetchone()
            return _row_to_session(row)

    def list_user_sessions(self, user_id: int, now: int) -> list[SessionRecord]:
        with _transaction(self.db_path) as conn:
            rows = conn.execute(
                """
                SELECT * FROM sessions
                WHERE user_id = ? AND expires_at > ?
                ORDER BY last_used_at DESC
                """,
                (user_id, now),
            ).fetchall()
            return [_row_to_session(r) for r in rows]

    def delete_by_token_hash(self, token_hash: str) -> bool:
        with _transaction(self.db_path, write=True) as conn:
            cur = conn.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
            return cur.rowcount > 0

    def delete_user_session(self, user_id: int, session_id: str) -> bool:
        with _transaction(self.db_path, write=True) as conn:
            cur = conn.execute(
                "DELETE FROM sessions WHERE user_id = ? AND id = ?",
                (user_id, session_id),
            )
            return cur.rowcount > 0


class SqliteApiTokenRepository:
    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path

    def create_token(
        self,
        token_id: str,
        user_id: int,
        name: str,
        token_hash: str,
        token_prefix: str,
        expires_at: int | None,
    ) -> ApiTokenRecord:
        ts = now_ts()
        with _transaction(self.db_path, write=True) as conn:
            conn.execute(
                """
                INSERT INTO api_tokens(id, user_id, name, token_hash, token_prefix, created_at, last_used_at, expires_at, revoked_at)
                VALUES (?, ?, ?, ?, ?, ?, NULL, ?, NULL)
                """,
                (token_id, user_id, name, token_hash, token_prefix, ts, expires_at),
            )
            row = conn.execute("SELECT * FROM api_tokens WHERE id = ?", (token_id,)).fetchone()
            return _row_to_api_token(row)

    def get_valid_by_token_hash(self, token_hash: str, now: int) -> ApiTokenRecord | None:
        with _transaction(self.db_path, write=True) as conn:
            row = conn.execute(
                """
                SELECT * FROM api_tokens
                WHERE token_hash = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)
                """,
                (token_hash, now),
            ).fetchone()
            if row is None:
                return None
            conn.execute(
                "UPDATE api_tokens SET last_used_at = ? WHERE id = ?",
                (now, row["id"]),
            )
            row = conn.execute("SELECT * FROM api_tokens WHERE id = ?", (row["id"],)).fetchone()
            return _row_to_api_token(row)

    def list_user_tokens(self, user_id: int) -> list[ApiTokenRecord]:
        with _transaction(self.db_path) as conn:
            rows = conn.execute(
                """
                SELECT * FROM api_tokens
                WHERE user_id = ? AND revoked_at IS NULL
                ORDER BY created_at DESC
                """,
                (user_id,),
            ).fetchall()
            return [_row_to_api_token(r) for r in rows]

    def revoke_user_token(self, user_id: int, token_id: str) -> bool:
        ts = now_ts()
        with _transaction(self.db_path, write=True) as conn:
            cur = conn.execute(
                """
                UPDATE api_tokens SET revoked_at = ?
                WHERE user_id = ? AND id = ? AND revoked_at IS NULL
                """,
                (ts, user_id, token_id),
            )
            return cur.rowcount == 1


class SqlitePageRepository:
    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path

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
    ) -> tuple[list[PageRecord], int]:
        where = ["p.user_id = ?", "p.deleted_at IS NULL"]
        params: list[Any] = [user_id]
        join_sql = ""
        order_sql = "ORDER BY p.updated_at DESC, p.page_id ASC"

        if q and q.strip():
            fts_query = _build_fts_query(q.strip())
            if not fts_query:
                return [], 0
            join_sql = (
                "JOIN pages_fts ON pages_fts.user_id = p.user_id "
                "AND pages_fts.page_id = p.page_id"
            )
            where.append("pages_fts MATCH ?")
            params.append(fts_query)
            order_sql = "ORDER BY bm25(pages_fts), p.updated_at DESC"

        if category_id:
            where.append("p.category_id = ?")
            params.append(category_id)

        if source_type:
            where.append("p.source_type = ?")
            params.append(source_type)

        if doc_origin:
            where.append("p.doc_origin = ?")
            params.append(doc_origin)

        if thread_status:
            where.append(
                "EXISTS (SELECT 1 FROM annotation_threads t "
                "WHERE t.user_id = p.user_id AND t.page_id = p.page_id AND t.status = ?)"
            )
            params.append(thread_status)

        merged_tags = list(dict.fromkeys([*(tag_ids or []), *([tag_id] if tag_id else [])]))
        for tid in merged_tags:
            where.append(
                "EXISTS (SELECT 1 FROM json_each(p.tags_json) WHERE json_each.value = ?)"
            )
            params.append(tid)

        if ratings:
            rating_clauses: list[str] = []
            for r in ratings:
                if r == "unrated":
                    rating_clauses.append("json_extract(p.data_json, '$.rating') IS NULL")
                elif r in {"1", "2", "3", "4", "5"}:
                    rating_clauses.append("CAST(json_extract(p.data_json, '$.rating') AS INTEGER) = ?")
                    params.append(int(r))
            if rating_clauses:
                where.append("(" + " OR ".join(rating_clauses) + ")")

        where_sql = " AND ".join(where)
        with _transaction(self.db_path) as conn:
            total_row = conn.execute(
                f"SELECT COUNT(*) AS cnt FROM pages p {join_sql} WHERE {where_sql}",
                params,
            ).fetchone()
            total = int(total_row["cnt"])
            rows = conn.execute(
                f"""
                SELECT p.* FROM pages p {join_sql}
                WHERE {where_sql}
                {order_sql}
                LIMIT ? OFFSET ?
                """,
                [*params, limit, offset],
            ).fetchall()
            return [_row_to_page(r) for r in rows], total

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
    ) -> dict[str, dict[str, int]]:
        where = ["p.user_id = ?", "p.deleted_at IS NULL"]
        params: list[Any] = [user_id]
        join_sql = ""

        if q and q.strip():
            fts_query = _build_fts_query(q.strip())
            if not fts_query:
                return {
                    "categories": {},
                    "tags": {},
                    "ratings": {"unrated": 0, "1": 0, "2": 0, "3": 0, "4": 0, "5": 0},
                    "sourceTypes": {},
                    "docOrigins": {},
                    "threadStatuses": {"open": 0, "pending_review": 0, "resolved": 0},
                }
            join_sql = (
                "JOIN pages_fts ON pages_fts.user_id = p.user_id "
                "AND pages_fts.page_id = p.page_id"
            )
            where.append("pages_fts MATCH ?")
            params.append(fts_query)

        where_sql = " AND ".join(where)
        with _transaction(self.db_path) as conn:
            rows = conn.execute(
                f"""
                SELECT p.page_id, p.category_id, p.tags_json, p.source_type, p.doc_origin,
                       json_extract(p.data_json, '$.rating') AS rating
                FROM pages p {join_sql}
                WHERE {where_sql}
                """,
                params,
            ).fetchall()
            thread_rows = conn.execute(
                """
                SELECT page_id, status
                FROM annotation_threads
                WHERE user_id = ? AND status IN ('open', 'pending_review', 'resolved')
                GROUP BY page_id, status
                """,
                (user_id,),
            ).fetchall()

        page_thread_statuses: dict[str, set[str]] = {}
        for tr in thread_rows:
            page_thread_statuses.setdefault(str(tr["page_id"]), set()).add(str(tr["status"]))

        active_tags = set(tag_ids or [])
        active_ratings = set(ratings or [])

        def _matches_rating(val: Any) -> bool:
            if not active_ratings:
                return True
            if val is None:
                return "unrated" in active_ratings
            try:
                return str(int(val)) in active_ratings
            except (TypeError, ValueError):
                return False

        cat_counts: dict[str, int] = {}
        tag_counts: dict[str, int] = {}
        rating_counts: dict[str, int] = {
            "unrated": 0,
            "1": 0,
            "2": 0,
            "3": 0,
            "4": 0,
            "5": 0,
        }
        source_type_counts: dict[str, int] = {}
        doc_origin_counts: dict[str, int] = {}
        thread_status_counts: dict[str, int] = {
            "open": 0,
            "pending_review": 0,
            "resolved": 0,
        }

        for row in rows:
            pid = str(row["page_id"])
            row_cat = row["category_id"] or ""
            row_src = row["source_type"] or "web"
            row_origin = row["doc_origin"] or ""
            row_statuses = page_thread_statuses.get(pid, set())
            try:
                row_tags = set(json.loads(row["tags_json"] or "[]"))
            except json.JSONDecodeError:
                row_tags = set()
            row_rating = row["rating"]
            has_all_tags = active_tags.issubset(row_tags)
            matches_rating = _matches_rating(row_rating)
            matches_cat = not category_id or row_cat == category_id
            matches_source = (not source_type or row_src == source_type) and (
                not doc_origin or row_origin == doc_origin
            )
            matches_thread = not thread_status or thread_status in row_statuses

            if has_all_tags and matches_rating and matches_cat and matches_thread:
                source_type_counts[row_src] = source_type_counts.get(row_src, 0) + 1
                if row_origin:
                    doc_origin_counts[row_origin] = doc_origin_counts.get(row_origin, 0) + 1

            if has_all_tags and matches_rating and matches_cat and matches_source:
                for st in row_statuses:
                    if st in thread_status_counts:
                        thread_status_counts[st] += 1

            if has_all_tags and matches_rating and matches_source and matches_thread:
                cat_counts[row_cat] = cat_counts.get(row_cat, 0) + 1

            if matches_cat and has_all_tags and matches_source and matches_thread:
                rk = "unrated" if row_rating is None else str(int(row_rating))
                if rk in rating_counts:
                    rating_counts[rk] += 1

            if matches_cat and has_all_tags and matches_rating and matches_source and matches_thread:
                for tid in row_tags:
                    tag_counts[tid] = tag_counts.get(tid, 0) + 1

        return {
            "categories": cat_counts,
            "tags": tag_counts,
            "ratings": rating_counts,
            "sourceTypes": source_type_counts,
            "docOrigins": doc_origin_counts,
            "threadStatuses": thread_status_counts,
        }

    def get_page(
        self, user_id: int, page_id: str, *, include_deleted: bool = False
    ) -> PageRecord | None:
        sql = "SELECT * FROM pages WHERE user_id = ? AND page_id = ?"
        if not include_deleted:
            sql += " AND deleted_at IS NULL"
        with _transaction(self.db_path) as conn:
            row = conn.execute(sql, (user_id, page_id)).fetchone()
            return _row_to_page(row) if row else None

    def create_page(self, user_id: int, page_id: str, data: dict[str, Any]) -> PageRecord:
        ts = now_ts()
        (
            title,
            url,
            category_id,
            tags,
            body,
            source_type,
            doc_origin,
            source_path,
            content_sha256,
            markdown_body,
        ) = _extract_page_index_fields(data)
        data_json = json.dumps(data, ensure_ascii=False)
        tags_json = json.dumps(tags, ensure_ascii=False)

        with _transaction(self.db_path, write=True) as conn:
            existing = conn.execute(
                "SELECT * FROM pages WHERE user_id = ? AND page_id = ?",
                (user_id, page_id),
            ).fetchone()

            if existing is not None:
                if existing["deleted_at"] is None:
                    raise AlreadyExistsError("网页已存在，请使用 PUT 同步")
                # Explicitly recreating a previously soft-deleted page bumps revision & sync_seq
                new_rev = int(existing["revision"]) + 1
                seq = _next_sync_seq(conn, user_id)
                cur = conn.execute(
                    """
                    UPDATE pages
                    SET title = ?, url = ?, category_id = ?, tags_json = ?, data_json = ?,
                        source_type = ?, doc_origin = ?, source_path = ?, content_sha256 = ?, markdown_body = ?,
                        revision = ?, sync_seq = ?, updated_at = ?, deleted_at = NULL
                    WHERE user_id = ? AND page_id = ? AND revision = ? AND deleted_at IS NOT NULL
                    """,
                    (
                        title,
                        url,
                        category_id,
                        tags_json,
                        data_json,
                        source_type,
                        doc_origin,
                        source_path,
                        content_sha256,
                        markdown_body,
                        new_rev,
                        seq,
                        ts,
                        user_id,
                        page_id,
                        int(existing["revision"]),
                    ),
                )
                if cur.rowcount != 1:
                    raise ConflictError("网页状态已变更，请重试")
            else:
                seq = _next_sync_seq(conn, user_id)
                conn.execute(
                    """
                    INSERT INTO pages(
                      user_id, page_id, title, url, category_id, tags_json, data_json,
                      source_type, doc_origin, source_path, content_sha256, markdown_body,
                      revision, sync_seq, created_at, updated_at, deleted_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, NULL)
                    """,
                    (
                        user_id,
                        page_id,
                        title,
                        url,
                        category_id,
                        tags_json,
                        data_json,
                        source_type,
                        doc_origin,
                        source_path,
                        content_sha256,
                        markdown_body,
                        seq,
                        ts,
                        ts,
                    ),
                )

            _upsert_page_fts(conn, user_id, page_id, title, url, body)
            row = conn.execute(
                "SELECT * FROM pages WHERE user_id = ? AND page_id = ?",
                (user_id, page_id),
            ).fetchone()
            return _row_to_page(row)

    def update_page(
        self, user_id: int, page_id: str, data: dict[str, Any], expected_revision: int
    ) -> PageRecord:
        ts = now_ts()
        (
            title,
            url,
            category_id,
            tags,
            body,
            source_type,
            doc_origin,
            source_path,
            content_sha256,
            markdown_body,
        ) = _extract_page_index_fields(data)
        data_json = json.dumps(data, ensure_ascii=False)
        tags_json = json.dumps(tags, ensure_ascii=False)

        with _transaction(self.db_path, write=True) as conn:
            row = conn.execute(
                "SELECT * FROM pages WHERE user_id = ? AND page_id = ?",
                (user_id, page_id),
            ).fetchone()
            if row is None:
                raise NotFoundError("网页不存在")

            if row["deleted_at"] is not None:
                raise ConflictError(
                    "网页已在其他设备删除",
                    {
                        "pageId": page_id,
                        "deleted": True,
                        "deletedAt": int(row["deleted_at"]),
                        "serverData": None,
                        "serverRevision": int(row["revision"]),
                        "clientData": data,
                        "clientRevision": expected_revision,
                    },
                )

            if int(row["revision"]) != expected_revision:
                raise ConflictError(
                    "网页已在其他设备修改",
                    {
                        "pageId": page_id,
                        "deleted": False,
                        "serverData": json.loads(row["data_json"]),
                        "serverRevision": int(row["revision"]),
                        "clientData": data,
                        "clientRevision": expected_revision,
                    },
                )

            # Preserve existing server-side markdown metadata when extension sync omits it
            final_source_type = source_type if source_type != "web" else str(row["source_type"] or "web")
            final_doc_origin = doc_origin or str(row["doc_origin"] or "")
            final_source_path = source_path or str(row["source_path"] or "")
            final_sha = content_sha256 or str(row["content_sha256"] or "")
            final_md = markdown_body or str(row["markdown_body"] or "")

            new_rev = expected_revision + 1
            seq = _next_sync_seq(conn, user_id)
            cur = conn.execute(
                """
                UPDATE pages
                SET title = ?, url = ?, category_id = ?, tags_json = ?, data_json = ?,
                    source_type = ?, doc_origin = ?, source_path = ?, content_sha256 = ?, markdown_body = ?,
                    revision = ?, sync_seq = ?, updated_at = ?
                WHERE user_id = ? AND page_id = ? AND revision = ? AND deleted_at IS NULL
                """,
                (
                    title,
                    url,
                    category_id,
                    tags_json,
                    data_json,
                    final_source_type,
                    final_doc_origin,
                    final_source_path,
                    final_sha,
                    final_md,
                    new_rev,
                    seq,
                    ts,
                    user_id,
                    page_id,
                    expected_revision,
                ),
            )
            if cur.rowcount != 1:
                latest = conn.execute(
                    "SELECT * FROM pages WHERE user_id = ? AND page_id = ?",
                    (user_id, page_id),
                ).fetchone()
                raise ConflictError(
                    "网页已在其他设备修改",
                    {
                        "pageId": page_id,
                        "deleted": bool(latest and latest["deleted_at"] is not None),
                        "serverData": (
                            json.loads(latest["data_json"])
                            if latest and latest["deleted_at"] is None
                            else None
                        ),
                        "serverRevision": int(latest["revision"]) if latest else None,
                        "clientData": data,
                        "clientRevision": expected_revision,
                    },
                )

            _upsert_page_fts(conn, user_id, page_id, title, url, body)
            updated = conn.execute(
                "SELECT * FROM pages WHERE user_id = ? AND page_id = ?",
                (user_id, page_id),
            ).fetchone()
            return _row_to_page(updated)

    def soft_delete_page(
        self, user_id: int, page_id: str, expected_revision: int | None = None
    ) -> PageRecord:
        ts = now_ts()
        with _transaction(self.db_path, write=True) as conn:
            row = conn.execute(
                "SELECT * FROM pages WHERE user_id = ? AND page_id = ?",
                (user_id, page_id),
            ).fetchone()
            if row is None or row["deleted_at"] is not None:
                raise NotFoundError("网页不存在")

            current_rev = int(row["revision"])
            if expected_revision is not None and current_rev != expected_revision:
                raise ConflictError(
                    "网页已在其他设备修改",
                    {
                        "pageId": page_id,
                        "deleted": False,
                        "serverData": json.loads(row["data_json"]),
                        "serverRevision": current_rev,
                        "clientRevision": expected_revision,
                    },
                )

            new_rev = current_rev + 1
            seq = _next_sync_seq(conn, user_id)
            cur = conn.execute(
                """
                UPDATE pages
                SET deleted_at = ?, revision = ?, sync_seq = ?, updated_at = ?
                WHERE user_id = ? AND page_id = ? AND revision = ? AND deleted_at IS NULL
                """,
                (ts, new_rev, seq, ts, user_id, page_id, current_rev),
            )
            if cur.rowcount != 1:
                raise ConflictError(
                    "网页已在其他设备修改",
                    {"pageId": page_id, "clientRevision": expected_revision},
                )

            _delete_page_fts(conn, user_id, page_id)
            deleted = conn.execute(
                "SELECT * FROM pages WHERE user_id = ? AND page_id = ?",
                (user_id, page_id),
            ).fetchone()
            return _row_to_page(deleted)

    def list_changes(
        self, user_id: int, since_seq: int, limit: int = 200
    ) -> tuple[list[PageRecord], int, bool, int]:
        with _transaction(self.db_path) as conn:
            state = conn.execute(
                "SELECT last_seq, min_retained_seq FROM user_sync_state WHERE user_id = ?",
                (user_id,),
            ).fetchone()
            min_retained_seq = int(state["min_retained_seq"]) if state else 0
            rows = conn.execute(
                """
                SELECT * FROM pages
                WHERE user_id = ? AND sync_seq > ?
                ORDER BY sync_seq ASC
                LIMIT ?
                """,
                (user_id, since_seq, limit + 1),
            ).fetchall()
            has_more = len(rows) > limit
            slice_rows = rows[:limit]
            records = [_row_to_page(r) for r in slice_rows]
            next_seq = records[-1].sync_seq if records else since_seq
            return records, next_seq, has_more, min_retained_seq

    def get_hashes_by_source_paths(
        self, user_id: int, source_paths: list[str]
    ) -> dict[str, tuple[str, str]]:
        cleaned = [p for p in dict.fromkeys(source_paths) if p]
        if not cleaned:
            return {}
        placeholders = ",".join("?" for _ in cleaned)
        with _transaction(self.db_path) as conn:
            rows = conn.execute(
                f"""
                SELECT source_path, page_id, content_sha256
                FROM pages
                WHERE user_id = ? AND deleted_at IS NULL AND source_path IN ({placeholders})
                """,
                [user_id, *cleaned],
            ).fetchall()
            return {
                str(r["source_path"]): (str(r["page_id"]), str(r["content_sha256"] or ""))
                for r in rows
            }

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
    ) -> tuple[PageRecord, str]:
        ts = now_ts()
        iso_now = _iso_utc(ts)
        clean_title = (title or source_path or page_id).strip()[:1000]
        clean_category = (category_id or "未分类").strip() or "未分类"
        clean_tags = list(dict.fromkeys([t.strip() for t in tags if isinstance(t, str) and t.strip()]))
        tags_json = json.dumps(clean_tags, ensure_ascii=False)
        word_count = len(markdown_body.strip())

        with _transaction(self.db_path, write=True) as conn:
            existing = conn.execute(
                "SELECT * FROM pages WHERE user_id = ? AND page_id = ?",
                (user_id, page_id),
            ).fetchone()

            if existing is not None and existing["deleted_at"] is None:
                if (
                    not force
                    and content_sha256
                    and str(existing["content_sha256"] or "") == content_sha256
                    and str(existing["title"] or "") == clean_title
                    and str(existing["source_type"] or "web") == source_type
                    and str(existing["doc_origin"] or "") == doc_origin
                ):
                    return _row_to_page(existing), "unchanged"

                prev_data = json.loads(existing["data_json"]) if existing["data_json"] else {}
                if not isinstance(prev_data, dict):
                    prev_data = {}

                annotations = prev_data.get("annotations") if isinstance(prev_data.get("annotations"), list) else []
                video_marks = prev_data.get("videoMarks") if isinstance(prev_data.get("videoMarks"), list) else None

                merged_article: dict[str, Any] = {
                    **(prev_data.get("article") if isinstance(prev_data.get("article"), dict) else {}),
                    "markdown": markdown_body,
                    "savedAt": iso_now,
                    "wordCount": word_count,
                    "annotationCount": len(annotations),
                }
                if extra_meta:
                    for key in ("author", "published", "site"):
                        if isinstance(extra_meta.get(key), str) and extra_meta[key].strip():
                            merged_article[key] = extra_meta[key].strip()[:500]

                new_data: dict[str, Any] = {
                    **prev_data,
                    "schemaVersion": 5,
                    "id": page_id,
                    "url": url,
                    "originalUrl": prev_data.get("originalUrl") or url,
                    "title": clean_title,
                    "favicon": prev_data.get("favicon") or "",
                    "folderName": prev_data.get("folderName") or _sanitize_folder_name(clean_title, page_id),
                    "createdAt": prev_data.get("createdAt") or iso_now,
                    "updatedAt": iso_now,
                    "annotations": annotations,
                    "tags": clean_tags,
                    "tagIds": prev_data.get("tagIds") if isinstance(prev_data.get("tagIds"), list) else [],
                    "categoryId": prev_data.get("categoryId") or clean_category,
                    "category": clean_category,
                    "sourceType": source_type,
                    "docOrigin": doc_origin,
                    "sourcePath": source_path,
                    "article": merged_article,
                }
                if video_marks is not None:
                    new_data["videoMarks"] = video_marks
                if extra_meta and isinstance(extra_meta.get("audioUrl"), str) and extra_meta["audioUrl"]:
                    new_data["audioUrl"] = extra_meta["audioUrl"]

                new_rev = int(existing["revision"]) + 1
                seq = _next_sync_seq(conn, user_id)
                data_json = json.dumps(new_data, ensure_ascii=False)
                conn.execute(
                    """
                    UPDATE pages
                    SET title = ?, url = ?, category_id = ?, tags_json = ?, data_json = ?,
                        source_type = ?, doc_origin = ?, source_path = ?, content_sha256 = ?, markdown_body = ?,
                        revision = ?, sync_seq = ?, updated_at = ?
                    WHERE user_id = ? AND page_id = ?
                    """,
                    (
                        clean_title,
                        url,
                        new_data["categoryId"],
                        tags_json,
                        data_json,
                        source_type,
                        doc_origin,
                        source_path,
                        content_sha256,
                        markdown_body,
                        new_rev,
                        seq,
                        ts,
                        user_id,
                        page_id,
                    ),
                )
                _, _, _, _, body, *_ = _extract_page_index_fields(new_data)
                _upsert_page_fts(conn, user_id, page_id, clean_title, url, body)
                row = conn.execute(
                    "SELECT * FROM pages WHERE user_id = ? AND page_id = ?",
                    (user_id, page_id),
                ).fetchone()
                return _row_to_page(row), "updated"

            # New page (or previously soft-deleted page)
            article_obj: dict[str, Any] = {
                "markdown": markdown_body,
                "savedAt": iso_now,
                "wordCount": word_count,
                "annotationCount": 0,
            }
            if extra_meta:
                for key in ("author", "published", "site"):
                    if isinstance(extra_meta.get(key), str) and extra_meta[key].strip():
                        article_obj[key] = extra_meta[key].strip()[:500]

            new_data = {
                "schemaVersion": 5,
                "id": page_id,
                "url": url,
                "originalUrl": url,
                "title": clean_title,
                "favicon": "",
                "folderName": _sanitize_folder_name(clean_title, page_id),
                "createdAt": iso_now,
                "updatedAt": iso_now,
                "annotations": [],
                "tags": clean_tags,
                "tagIds": [],
                "categoryId": clean_category,
                "category": clean_category,
                "sourceType": source_type,
                "docOrigin": doc_origin,
                "sourcePath": source_path,
                "article": article_obj,
            }
            if extra_meta and isinstance(extra_meta.get("audioUrl"), str) and extra_meta["audioUrl"]:
                new_data["audioUrl"] = extra_meta["audioUrl"]

            data_json = json.dumps(new_data, ensure_ascii=False)
            seq = _next_sync_seq(conn, user_id)
            if existing is not None:
                new_rev = int(existing["revision"]) + 1
                conn.execute(
                    """
                    UPDATE pages
                    SET title = ?, url = ?, category_id = ?, tags_json = ?, data_json = ?,
                        source_type = ?, doc_origin = ?, source_path = ?, content_sha256 = ?, markdown_body = ?,
                        revision = ?, sync_seq = ?, updated_at = ?, deleted_at = NULL
                    WHERE user_id = ? AND page_id = ?
                    """,
                    (
                        clean_title,
                        url,
                        clean_category,
                        tags_json,
                        data_json,
                        source_type,
                        doc_origin,
                        source_path,
                        content_sha256,
                        markdown_body,
                        new_rev,
                        seq,
                        ts,
                        user_id,
                        page_id,
                    ),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO pages(
                      user_id, page_id, title, url, category_id, tags_json, data_json,
                      source_type, doc_origin, source_path, content_sha256, markdown_body,
                      revision, sync_seq, created_at, updated_at, deleted_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, NULL)
                    """,
                    (
                        user_id,
                        page_id,
                        clean_title,
                        url,
                        clean_category,
                        tags_json,
                        data_json,
                        source_type,
                        doc_origin,
                        source_path,
                        content_sha256,
                        markdown_body,
                        seq,
                        ts,
                        ts,
                    ),
                )
            _, _, _, _, body, *_ = _extract_page_index_fields(new_data)
            _upsert_page_fts(conn, user_id, page_id, clean_title, url, body)
            row = conn.execute(
                "SELECT * FROM pages WHERE user_id = ? AND page_id = ?",
                (user_id, page_id),
            ).fetchone()
            return _row_to_page(row), "created"

    def get_thread_counts_for_pages(
        self, user_id: int, page_ids: list[str]
    ) -> dict[str, dict[str, int]]:
        cleaned = [p for p in dict.fromkeys(page_ids) if p]
        if not cleaned:
            return {}
        placeholders = ",".join("?" for _ in cleaned)
        with _transaction(self.db_path) as conn:
            rows = conn.execute(
                f"""
                SELECT t.page_id, t.status, COUNT(DISTINCT t.id) AS cnt, COUNT(r.id) AS reply_cnt,
                       COUNT(DISTINCT CASE WHEN t.annotation_id = '' THEN t.id END) AS web_cnt,
                       COUNT(DISTINCT CASE WHEN t.annotation_id = '' AND TRIM(t.question) <> '' THEN t.id END) AS web_note_cnt
                FROM annotation_threads t
                LEFT JOIN annotation_replies r ON r.thread_id = t.id
                WHERE t.user_id = ? AND t.page_id IN ({placeholders})
                GROUP BY t.page_id, t.status
                """,
                [user_id, *cleaned],
            ).fetchall()
        result: dict[str, dict[str, int]] = {}
        for r in rows:
            pid = str(r["page_id"])
            st = str(r["status"])
            bucket = result.setdefault(pid, {})
            bucket[st] = int(r["cnt"])
            bucket["total_replies"] = bucket.get("total_replies", 0) + int(r["reply_cnt"] or 0)
            bucket["web_highlights"] = bucket.get("web_highlights", 0) + int(r["web_cnt"] or 0)
            bucket["web_notes"] = bucket.get("web_notes", 0) + int(r["web_note_cnt"] or 0)
        return result

    def get_cleaned_page_ids(
        self, user_id: int, page_ids: list[str]
    ) -> set[str]:
        cleaned = [p for p in dict.fromkeys(page_ids) if p]
        if not cleaned:
            return set()
        placeholders = ",".join("?" for _ in cleaned)
        with _transaction(self.db_path) as conn:
            rows = conn.execute(
                f"""
                SELECT DISTINCT page_id
                FROM document_versions
                WHERE user_id = ? AND page_id IN ({placeholders}) AND stage = 'cleaned'
                """,
                [user_id, *cleaned],
            ).fetchall()
        return {str(r["page_id"]) for r in rows}


class SqliteTaxonomyRepository:
    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path

    def get_taxonomy(self, user_id: int) -> TaxonomyRecord | None:
        with _transaction(self.db_path) as conn:
            row = conn.execute(
                "SELECT * FROM taxonomies WHERE user_id = ?",
                (user_id,),
            ).fetchone()
            if row is None:
                return None
            return TaxonomyRecord(
                user_id=int(row["user_id"]),
                data=json.loads(row["data_json"]),
                revision=int(row["revision"]),
                updated_at=int(row["updated_at"]),
            )

    def upsert_taxonomy(
        self, user_id: int, data: dict[str, Any], expected_revision: int
    ) -> TaxonomyRecord:
        ts = now_ts()
        data_json = json.dumps(data, ensure_ascii=False)
        with _transaction(self.db_path, write=True) as conn:
            row = conn.execute(
                "SELECT * FROM taxonomies WHERE user_id = ?",
                (user_id,),
            ).fetchone()
            if row is None:
                if expected_revision != 0:
                    raise ConflictError(
                        "分类标签版本不匹配",
                        {
                            "serverData": None,
                            "serverRevision": 0,
                            "clientData": data,
                            "clientRevision": expected_revision,
                        },
                    )
                conn.execute(
                    "INSERT INTO taxonomies(user_id, data_json, revision, updated_at) VALUES (?, ?, 1, ?)",
                    (user_id, data_json, ts),
                )
                return TaxonomyRecord(user_id=user_id, data=data, revision=1, updated_at=ts)

            current_rev = int(row["revision"])
            if current_rev != expected_revision:
                raise ConflictError(
                    "分类标签已在其他设备修改",
                    {
                        "serverData": json.loads(row["data_json"]),
                        "serverRevision": current_rev,
                        "clientData": data,
                        "clientRevision": expected_revision,
                    },
                )

            new_rev = expected_revision + 1
            cur = conn.execute(
                """
                UPDATE taxonomies
                SET data_json = ?, revision = ?, updated_at = ?
                WHERE user_id = ? AND revision = ?
                """,
                (data_json, new_rev, ts, user_id, expected_revision),
            )
            if cur.rowcount != 1:
                latest = conn.execute(
                    "SELECT * FROM taxonomies WHERE user_id = ?",
                    (user_id,),
                ).fetchone()
                raise ConflictError(
                    "分类标签已在其他设备修改",
                    {
                        "serverData": json.loads(latest["data_json"]) if latest else None,
                        "serverRevision": int(latest["revision"]) if latest else 0,
                        "clientData": data,
                        "clientRevision": expected_revision,
                    },
                )
            return TaxonomyRecord(user_id=user_id, data=data, revision=new_rev, updated_at=ts)


class SqliteMediaRepository:
    def __init__(self, db_path: Path, media_dir: Path) -> None:
        self.db_path = db_path
        self.media_dir = media_dir.resolve()

    def _file_path(self, user_id: int, page_id: str, image_id: str) -> Path:
        target = (self.media_dir / str(user_id) / page_id / image_id).resolve()
        if self.media_dir not in target.parents:
            raise ValueError("非法的媒体文件路径")
        return target

    def put_media(
        self,
        user_id: int,
        page_id: str,
        image_id: str,
        content_type: str,
        payload: bytes,
        sha256: str,
    ) -> MediaRecord:
        target = self._file_path(user_id, page_id, image_id)
        target.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(prefix=".tmp-", dir=str(target.parent))
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(payload)
            os.replace(tmp_name, target)
        except Exception:
            if os.path.exists(tmp_name):
                os.unlink(tmp_name)
            raise

        ts = now_ts()
        with _transaction(self.db_path, write=True) as conn:
            conn.execute(
                """
                INSERT INTO media_files(user_id, page_id, image_id, content_type, size_bytes, sha256, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id, page_id, image_id) DO UPDATE SET
                  content_type = excluded.content_type,
                  size_bytes = excluded.size_bytes,
                  sha256 = excluded.sha256,
                  updated_at = excluded.updated_at
                """,
                (user_id, page_id, image_id, content_type, len(payload), sha256, ts, ts),
            )
            row = conn.execute(
                "SELECT * FROM media_files WHERE user_id = ? AND page_id = ? AND image_id = ?",
                (user_id, page_id, image_id),
            ).fetchone()
            return MediaRecord(
                user_id=int(row["user_id"]),
                page_id=str(row["page_id"]),
                image_id=str(row["image_id"]),
                content_type=str(row["content_type"]),
                size_bytes=int(row["size_bytes"]),
                sha256=str(row["sha256"]),
                created_at=int(row["created_at"]),
                updated_at=int(row["updated_at"]),
            )

    def get_media(
        self, user_id: int, page_id: str, image_id: str
    ) -> tuple[MediaRecord, bytes] | None:
        with _transaction(self.db_path) as conn:
            row = conn.execute(
                "SELECT * FROM media_files WHERE user_id = ? AND page_id = ? AND image_id = ?",
                (user_id, page_id, image_id),
            ).fetchone()
            if row is None:
                return None
            record = MediaRecord(
                user_id=int(row["user_id"]),
                page_id=str(row["page_id"]),
                image_id=str(row["image_id"]),
                content_type=str(row["content_type"]),
                size_bytes=int(row["size_bytes"]),
                sha256=str(row["sha256"]),
                created_at=int(row["created_at"]),
                updated_at=int(row["updated_at"]),
            )
        target = self._file_path(user_id, page_id, image_id)
        if not target.is_file():
            return None
        return record, target.read_bytes()


def _row_to_share(row: sqlite3.Row) -> ShareRecord:
    return ShareRecord(
        id=str(row["id"]),
        owner_user_id=int(row["owner_user_id"]),
        page_id=str(row["page_id"]),
        snapshot=json.loads(row["snapshot_json"]),
        media_allowlist=json.loads(row["media_allowlist_json"]),
        created_at=int(row["created_at"]),
        expires_at=int(row["expires_at"]) if row["expires_at"] is not None else None,
        revoked_at=int(row["revoked_at"]) if row["revoked_at"] is not None else None,
    )


class SqliteShareRepository:
    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path

    def create_share(
        self,
        share_id: str,
        token_hash: str,
        owner_user_id: int,
        page_id: str,
        snapshot: dict[str, Any],
        media_allowlist: list[str],
        expires_at: int | None,
    ) -> ShareRecord:
        ts = now_ts()
        with _transaction(self.db_path, write=True) as conn:
            conn.execute(
                """
                INSERT INTO shares(
                  id, token_hash, owner_user_id, page_id, snapshot_json,
                  media_allowlist_json, created_at, expires_at, revoked_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
                """,
                (
                    share_id,
                    token_hash,
                    owner_user_id,
                    page_id,
                    json.dumps(snapshot, ensure_ascii=False),
                    json.dumps(media_allowlist, ensure_ascii=False),
                    ts,
                    expires_at,
                ),
            )
            row = conn.execute("SELECT * FROM shares WHERE id = ?", (share_id,)).fetchone()
            return _row_to_share(row)

    def get_by_token_hash(self, token_hash: str) -> ShareRecord | None:
        with _transaction(self.db_path) as conn:
            row = conn.execute(
                "SELECT * FROM shares WHERE token_hash = ?",
                (token_hash,),
            ).fetchone()
            return _row_to_share(row) if row else None

    def list_by_owner(self, owner_user_id: int) -> list[ShareRecord]:
        with _transaction(self.db_path) as conn:
            rows = conn.execute(
                """
                SELECT * FROM shares
                WHERE owner_user_id = ?
                ORDER BY created_at DESC
                """,
                (owner_user_id,),
            ).fetchall()
            return [_row_to_share(r) for r in rows]

    def revoke_share(self, owner_user_id: int, share_id: str) -> bool:
        ts = now_ts()
        with _transaction(self.db_path, write=True) as conn:
            cur = conn.execute(
                """
                UPDATE shares SET revoked_at = ?
                WHERE id = ? AND owner_user_id = ? AND revoked_at IS NULL
                """,
                (ts, share_id, owner_user_id),
            )
            return cur.rowcount == 1


class SqliteThreadRepository:
    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path

    def _load_replies_map(
        self, conn: sqlite3.Connection, thread_ids: list[str]
    ) -> dict[str, tuple[ReplyRecord, ...]]:
        if not thread_ids:
            return {}
        placeholders = ",".join("?" for _ in thread_ids)
        rows = conn.execute(
            f"""
            SELECT * FROM annotation_replies
            WHERE thread_id IN ({placeholders})
            ORDER BY created_at ASC, id ASC
            """,
            thread_ids,
        ).fetchall()
        grouped: dict[str, list[ReplyRecord]] = {}
        for r in rows:
            rec = _row_to_reply(r)
            grouped.setdefault(rec.thread_id, []).append(rec)
        return {tid: tuple(items) for tid, items in grouped.items()}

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
    ) -> ThreadRecord:
        ts = now_ts()
        with _transaction(self.db_path, write=True) as conn:
            page = conn.execute(
                "SELECT page_id, title, url, source_type, source_path FROM pages WHERE user_id = ? AND page_id = ? AND deleted_at IS NULL",
                (user_id, page_id),
            ).fetchone()
            if page is None:
                raise NotFoundError("关联文档不存在")
            existing = None
            if annotation_id:
                existing = conn.execute(
                    """
                    SELECT * FROM annotation_threads
                    WHERE user_id = ? AND page_id = ? AND annotation_id = ?
                    ORDER BY created_at DESC LIMIT 1
                    """,
                    (user_id, page_id, annotation_id),
                ).fetchone()
            if existing is not None:
                target_id = str(existing["id"])
                final_quote = quote_text or str(existing["quote_text"] or "")
                final_heading = heading_context or str(existing["heading_context"] or "")
                final_color = color or str(existing["color"] or "yellow")
                final_question = question if question != "" else str(existing["question"] or "")
                final_need_ai = 1 if (need_ai or int(existing["need_ai"])) else 0
                final_status = "open" if need_ai else str(existing["status"] or status)
                conn.execute(
                    """
                    UPDATE annotation_threads
                    SET quote_text = ?, heading_context = ?, color = ?, question = ?,
                        need_ai = ?, status = ?, updated_at = ?
                    WHERE id = ? AND user_id = ?
                    """,
                    (
                        final_quote,
                        final_heading,
                        final_color,
                        final_question,
                        final_need_ai,
                        final_status,
                        ts,
                        target_id,
                        user_id,
                    ),
                )
                row = conn.execute(
                    """
                    SELECT t.*, p.title AS page_title, p.url AS page_url,
                           p.source_type AS page_source_type, p.source_path AS page_source_path
                    FROM annotation_threads t
                    LEFT JOIN pages p ON p.user_id = t.user_id AND p.page_id = t.page_id
                    WHERE t.id = ?
                    """,
                    (target_id,),
                ).fetchone()
                replies_map = self._load_replies_map(conn, [target_id])
                return _row_to_thread(row, replies_map.get(target_id, ()))

            conn.execute(
                """
                INSERT INTO annotation_threads(
                  id, user_id, page_id, annotation_id, quote_text, heading_context,
                  color, question, need_ai, status, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    thread_id,
                    user_id,
                    page_id,
                    annotation_id,
                    quote_text,
                    heading_context,
                    color,
                    question,
                    1 if need_ai else 0,
                    status,
                    ts,
                    ts,
                ),
            )
            row = conn.execute(
                """
                SELECT t.*, p.title AS page_title, p.url AS page_url,
                       p.source_type AS page_source_type, p.source_path AS page_source_path
                FROM annotation_threads t
                LEFT JOIN pages p ON p.user_id = t.user_id AND p.page_id = t.page_id
                WHERE t.id = ?
                """,
                (thread_id,),
            ).fetchone()
            return _row_to_thread(row, ())

    def get_thread(self, user_id: int, thread_id: str) -> ThreadRecord | None:
        with _transaction(self.db_path) as conn:
            row = conn.execute(
                """
                SELECT t.*, p.title AS page_title, p.url AS page_url,
                       p.source_type AS page_source_type, p.source_path AS page_source_path
                FROM annotation_threads t
                LEFT JOIN pages p ON p.user_id = t.user_id AND p.page_id = t.page_id
                WHERE t.user_id = ? AND t.id = ?
                """,
                (user_id, thread_id),
            ).fetchone()
            if row is None:
                return None
            replies_map = self._load_replies_map(conn, [thread_id])
            return _row_to_thread(row, replies_map.get(thread_id, ()))

    def list_threads(
        self,
        user_id: int,
        *,
        status: str | None = None,
        page_id: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[ThreadRecord], int]:
        where = ["t.user_id = ?"]
        params: list[Any] = [user_id]
        if status:
            where.append("t.status = ?")
            params.append(status)
        if page_id:
            where.append("t.page_id = ?")
            params.append(page_id)
        where_sql = " AND ".join(where)
        with _transaction(self.db_path) as conn:
            total_row = conn.execute(
                f"SELECT COUNT(*) AS cnt FROM annotation_threads t WHERE {where_sql}",
                params,
            ).fetchone()
            total = int(total_row["cnt"])
            rows = conn.execute(
                f"""
                SELECT t.*, p.title AS page_title, p.url AS page_url,
                       p.source_type AS page_source_type, p.source_path AS page_source_path
                FROM annotation_threads t
                LEFT JOIN pages p ON p.user_id = t.user_id AND p.page_id = t.page_id
                WHERE {where_sql}
                ORDER BY t.updated_at DESC, t.created_at DESC
                LIMIT ? OFFSET ?
                """,
                [*params, limit, offset],
            ).fetchall()
            ids = [str(r["id"]) for r in rows]
            replies_map = self._load_replies_map(conn, ids)
            return [_row_to_thread(r, replies_map.get(str(r["id"]), ())) for r in rows], total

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
    ) -> tuple[ThreadRecord, ReplyRecord]:
        ts = now_ts()
        with _transaction(self.db_path, write=True) as conn:
            existing = conn.execute(
                "SELECT * FROM annotation_threads WHERE user_id = ? AND id = ?",
                (user_id, thread_id),
            ).fetchone()
            if existing is None:
                raise NotFoundError("标注线程不存在")

            conn.execute(
                """
                INSERT INTO annotation_replies(
                  id, thread_id, parent_reply_id, role, body_markdown, model_name, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (reply_id, thread_id, parent_reply_id, role, body_markdown, model_name, ts),
            )
            if role == "assistant":
                next_status = "pending_review"
                next_need_ai = 1
            else:
                next_status = "open"
                next_need_ai = 1
            conn.execute(
                """
                UPDATE annotation_threads
                SET status = ?, need_ai = ?, updated_at = ?
                WHERE id = ? AND user_id = ?
                """,
                (next_status, next_need_ai, ts, thread_id, user_id),
            )
            reply_row = conn.execute(
                "SELECT * FROM annotation_replies WHERE id = ?",
                (reply_id,),
            ).fetchone()
            thread_row = conn.execute(
                """
                SELECT t.*, p.title AS page_title, p.url AS page_url,
                       p.source_type AS page_source_type, p.source_path AS page_source_path
                FROM annotation_threads t
                LEFT JOIN pages p ON p.user_id = t.user_id AND p.page_id = t.page_id
                WHERE t.id = ?
                """,
                (thread_id,),
            ).fetchone()
            replies_map = self._load_replies_map(conn, [thread_id])
            return _row_to_thread(thread_row, replies_map.get(thread_id, ())), _row_to_reply(reply_row)

    def update_thread(
        self,
        user_id: int,
        thread_id: str,
        *,
        status: str | None = None,
        question: str | None = None,
        color: str | None = None,
        need_ai: bool | None = None,
    ) -> ThreadRecord:
        ts = now_ts()
        with _transaction(self.db_path, write=True) as conn:
            existing = conn.execute(
                "SELECT * FROM annotation_threads WHERE user_id = ? AND id = ?",
                (user_id, thread_id),
            ).fetchone()
            if existing is None:
                raise NotFoundError("标注线程不存在")

            final_status = status if status is not None else str(existing["status"])
            final_question = question if question is not None else str(existing["question"])
            final_color = color if color is not None else str(existing["color"])
            if need_ai is not None:
                final_need_ai = 1 if need_ai else 0
            elif final_status in {"open", "pending_review"}:
                final_need_ai = 1
            else:
                final_need_ai = int(existing["need_ai"])

            conn.execute(
                """
                UPDATE annotation_threads
                SET status = ?, question = ?, color = ?, need_ai = ?, updated_at = ?
                WHERE id = ? AND user_id = ?
                """,
                (final_status, final_question, final_color, final_need_ai, ts, thread_id, user_id),
            )
            thread_row = conn.execute(
                """
                SELECT t.*, p.title AS page_title, p.url AS page_url,
                       p.source_type AS page_source_type, p.source_path AS page_source_path
                FROM annotation_threads t
                LEFT JOIN pages p ON p.user_id = t.user_id AND p.page_id = t.page_id
                WHERE t.id = ?
                """,
                (thread_id,),
            ).fetchone()
            replies_map = self._load_replies_map(conn, [thread_id])
            return _row_to_thread(thread_row, replies_map.get(thread_id, ()))

    def delete_thread(self, user_id: int, thread_id: str) -> bool:
        with _transaction(self.db_path, write=True) as conn:
            cur = conn.execute(
                "DELETE FROM annotation_threads WHERE user_id = ? AND id = ?",
                (user_id, thread_id),
            )
            return cur.rowcount == 1

    def get_page_thread_stats(self, user_id: int) -> dict[str, dict[str, int]]:
        with _transaction(self.db_path) as conn:
            rows = conn.execute(
                """
                SELECT t.page_id, t.status, COUNT(DISTINCT t.id) AS cnt, COUNT(r.id) AS reply_cnt,
                       COUNT(DISTINCT CASE WHEN t.annotation_id = '' THEN t.id END) AS web_cnt,
                       COUNT(DISTINCT CASE WHEN t.annotation_id = '' AND TRIM(t.question) <> '' THEN t.id END) AS web_note_cnt
                FROM annotation_threads t
                LEFT JOIN annotation_replies r ON r.thread_id = t.id
                WHERE t.user_id = ?
                GROUP BY t.page_id, t.status
                """,
                (user_id,),
            ).fetchall()
        result: dict[str, dict[str, int]] = {}
        for r in rows:
            pid = str(r["page_id"])
            st = str(r["status"])
            bucket = result.setdefault(
                pid,
                {
                    "open": 0,
                    "pendingReview": 0,
                    "resolved": 0,
                    "totalReplies": 0,
                    "webHighlights": 0,
                    "webNotes": 0,
                },
            )
            if st == "open":
                bucket["open"] = int(r["cnt"])
            elif st == "pending_review":
                bucket["pendingReview"] = int(r["cnt"])
            elif st == "resolved":
                bucket["resolved"] = int(r["cnt"])
            bucket["totalReplies"] += int(r["reply_cnt"] or 0)
            bucket["webHighlights"] += int(r["web_cnt"] or 0)
            bucket["webNotes"] += int(r["web_note_cnt"] or 0)
        return result
