from __future__ import annotations

import json
import os
import re
import sqlite3
import tempfile
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from app.db import connect_sqlite
from app.security import now_ts

from .base import (
    AlreadyExistsError,
    ConflictError,
    MediaRecord,
    NotFoundError,
    PageRecord,
    SessionRecord,
    ShareRecord,
    TaxonomyRecord,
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


def _extract_page_index_fields(data: dict[str, Any]) -> tuple[str, str, str, list[str], str]:
    title = str(data.get("title") or "")
    url = str(data.get("url") or "")
    category_id = str(data.get("categoryId") or data.get("category_id") or "")
    raw_tags = data.get("tagIds")
    if not isinstance(raw_tags, list):
        raw_tags = data.get("tags")
    tags = [str(t) for t in raw_tags] if isinstance(raw_tags, list) else []

    body_parts: list[str] = []
    comment = data.get("comment")
    if isinstance(comment, str) and comment:
        body_parts.append(comment)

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

    return title, url, category_id, tags, "\n".join(body_parts)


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
                SELECT p.category_id, p.tags_json, json_extract(p.data_json, '$.rating') AS rating
                FROM pages p {join_sql}
                WHERE {where_sql}
                """,
                params,
            ).fetchall()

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

        for row in rows:
            row_cat = row["category_id"] or ""
            try:
                row_tags = set(json.loads(row["tags_json"] or "[]"))
            except json.JSONDecodeError:
                row_tags = set()
            row_rating = row["rating"]
            has_all_tags = active_tags.issubset(row_tags)

            if has_all_tags and _matches_rating(row_rating):
                cat_counts[row_cat] = cat_counts.get(row_cat, 0) + 1

            if (not category_id or row_cat == category_id) and has_all_tags:
                rk = "unrated" if row_rating is None else str(int(row_rating))
                if rk in rating_counts:
                    rating_counts[rk] += 1

            if (not category_id or row_cat == category_id) and has_all_tags and _matches_rating(row_rating):
                for tid in row_tags:
                    tag_counts[tid] = tag_counts.get(tid, 0) + 1

        return {
            "categories": cat_counts,
            "tags": tag_counts,
            "ratings": rating_counts,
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
        title, url, category_id, tags, body = _extract_page_index_fields(data)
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
                        revision = ?, sync_seq = ?, updated_at = ?, deleted_at = NULL
                    WHERE user_id = ? AND page_id = ? AND revision = ? AND deleted_at IS NOT NULL
                    """,
                    (
                        title,
                        url,
                        category_id,
                        tags_json,
                        data_json,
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
                      revision, sync_seq, created_at, updated_at, deleted_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, NULL)
                    """,
                    (user_id, page_id, title, url, category_id, tags_json, data_json, seq, ts, ts),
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
        title, url, category_id, tags, body = _extract_page_index_fields(data)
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

            new_rev = expected_revision + 1
            seq = _next_sync_seq(conn, user_id)
            cur = conn.execute(
                """
                UPDATE pages
                SET title = ?, url = ?, category_id = ?, tags_json = ?, data_json = ?,
                    revision = ?, sync_seq = ?, updated_at = ?
                WHERE user_id = ? AND page_id = ? AND revision = ? AND deleted_at IS NULL
                """,
                (
                    title,
                    url,
                    category_id,
                    tags_json,
                    data_json,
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
