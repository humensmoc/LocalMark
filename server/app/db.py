from __future__ import annotations

import sqlite3
from pathlib import Path

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_type TEXT NOT NULL DEFAULT 'web',
  device_desc TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  expires_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens(user_id);

CREATE TABLE IF NOT EXISTS user_sync_state (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_seq INTEGER NOT NULL DEFAULT 0,
  min_retained_seq INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS pages (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  category_id TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  data_json TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'web',
  doc_origin TEXT NOT NULL DEFAULT '',
  source_path TEXT NOT NULL DEFAULT '',
  content_sha256 TEXT NOT NULL DEFAULT '',
  markdown_body TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL,
  sync_seq INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  PRIMARY KEY (user_id, page_id)
);
CREATE INDEX IF NOT EXISTS idx_pages_user_seq ON pages(user_id, sync_seq);
CREATE INDEX IF NOT EXISTS idx_pages_user_active_updated ON pages(user_id, deleted_at, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_pages_user_category ON pages(user_id, category_id);
CREATE INDEX IF NOT EXISTS idx_pages_user_source_type ON pages(user_id, source_type, doc_origin);
CREATE INDEX IF NOT EXISTS idx_pages_user_source_path ON pages(user_id, source_path);

CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(
  user_id UNINDEXED,
  page_id UNINDEXED,
  title,
  url,
  body,
  tokenize='unicode61'
);

CREATE TABLE IF NOT EXISTS annotation_threads (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL,
  annotation_id TEXT NOT NULL DEFAULT '',
  quote_text TEXT NOT NULL DEFAULT '',
  heading_context TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT 'yellow',
  question TEXT NOT NULL DEFAULT '',
  need_ai INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'note',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_threads_user_status ON annotation_threads(user_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_threads_page ON annotation_threads(user_id, page_id, created_at ASC);

CREATE TABLE IF NOT EXISTS annotation_replies (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES annotation_threads(id) ON DELETE CASCADE,
  parent_reply_id TEXT,
  role TEXT NOT NULL,
  body_markdown TEXT NOT NULL,
  model_name TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_replies_thread ON annotation_replies(thread_id, created_at ASC);

CREATE TABLE IF NOT EXISTS podcast_jobs (
  job_id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  phase TEXT NOT NULL DEFAULT 'queued',
  stage TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT '',
  episode_json TEXT NOT NULL DEFAULT '{}',
  asr_cues_count INTEGER NOT NULL DEFAULT 0,
  clean_done_chunks INTEGER NOT NULL DEFAULT 0,
  clean_total_chunks INTEGER NOT NULL DEFAULT 0,
  clean_used INTEGER NOT NULL DEFAULT 0,
  already_exists INTEGER NOT NULL DEFAULT 0,
  page_id TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_podcast_jobs_user_created ON podcast_jobs(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS document_versions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL,
  version_no INTEGER NOT NULL,
  parent_version_id TEXT NOT NULL DEFAULT '',
  stage TEXT NOT NULL DEFAULT 'markdown',
  step_label TEXT NOT NULL DEFAULT '',
  instruction TEXT NOT NULL DEFAULT '',
  markdown_body TEXT NOT NULL DEFAULT '',
  content_sha256 TEXT NOT NULL DEFAULT '',
  annotations_snapshot_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, page_id, version_no)
);
CREATE INDEX IF NOT EXISTS idx_doc_versions_page ON document_versions(user_id, page_id, version_no ASC);

CREATE TABLE IF NOT EXISTS doc_clean_jobs (
  job_id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL,
  source_version_id TEXT NOT NULL DEFAULT '',
  target_version_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued',
  phase TEXT NOT NULL DEFAULT 'queued',
  stage TEXT NOT NULL DEFAULT '',
  instruction TEXT NOT NULL DEFAULT '',
  done_chunks INTEGER NOT NULL DEFAULT 0,
  total_chunks INTEGER NOT NULL DEFAULT 0,
  marks_total INTEGER NOT NULL DEFAULT 0,
  marks_matched INTEGER NOT NULL DEFAULT 0,
  retry_count INTEGER NOT NULL DEFAULT 0,
  warning TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_doc_clean_jobs_page ON doc_clean_jobs(user_id, page_id, created_at DESC);

CREATE TABLE IF NOT EXISTS taxonomies (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data_json TEXT NOT NULL,
  revision INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS media_files (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL,
  image_id TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, page_id, image_id)
);

CREATE TABLE IF NOT EXISTS shares (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  media_allowlist_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_shares_owner ON shares(owner_user_id);
"""


def connect_sqlite(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=30.0, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    return conn


def _table_columns(conn: sqlite3.Connection, table: str) -> set[str]:
    rows = conn.execute(f"PRAGMA table_info({table})").fetchall()
    return {str(r["name"]) for r in rows}


def _migrate_legacy_prototype_schema(conn: sqlite3.Connection) -> None:
    """Upgrade tables created by the 2026-10 prototype if present."""
    user_cols = _table_columns(conn, "users")
    if user_cols:
        if "display_name" not in user_cols:
            conn.execute("ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT ''")
        if "updated_at" not in user_cols:
            conn.execute("ALTER TABLE users ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0")

    session_cols = _table_columns(conn, "sessions")
    if session_cols and "id" not in session_cols:
        conn.execute("DROP TABLE sessions")

    page_cols = _table_columns(conn, "pages")
    if page_cols:
        additions = [
            ("title", "TEXT NOT NULL DEFAULT ''"),
            ("url", "TEXT NOT NULL DEFAULT ''"),
            ("category_id", "TEXT NOT NULL DEFAULT ''"),
            ("tags_json", "TEXT NOT NULL DEFAULT '[]'"),
            ("source_type", "TEXT NOT NULL DEFAULT 'web'"),
            ("doc_origin", "TEXT NOT NULL DEFAULT ''"),
            ("source_path", "TEXT NOT NULL DEFAULT ''"),
            ("content_sha256", "TEXT NOT NULL DEFAULT ''"),
            ("markdown_body", "TEXT NOT NULL DEFAULT ''"),
            ("sync_seq", "INTEGER NOT NULL DEFAULT 0"),
            ("created_at", "INTEGER NOT NULL DEFAULT 0"),
            ("deleted_at", "INTEGER"),
        ]
        for col, ddl in additions:
            if col not in page_cols:
                conn.execute(f"ALTER TABLE pages ADD COLUMN {col} {ddl}")


def init_sqlite_db(db_path: Path) -> None:
    conn = connect_sqlite(db_path)
    try:
        _migrate_legacy_prototype_schema(conn)
        conn.executescript(SCHEMA_SQL)
    finally:
        conn.close()
