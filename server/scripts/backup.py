#!/usr/bin/env python3
"""LocalMark online SQLite backup, integrity check, retention, and optional NAS rsync."""

from __future__ import annotations

import argparse
import datetime
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path


def online_sqlite_backup(src_db: Path, dst_db: Path) -> None:
    dst_db.parent.mkdir(parents=True, exist_ok=True)
    tmp_db = dst_db.with_suffix(".sqlite3.tmp")
    if tmp_db.exists():
        tmp_db.unlink()
    src = sqlite3.connect(f"file:{src_db}?mode=ro", uri=True, timeout=30.0)
    dst = sqlite3.connect(tmp_db)
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()

    check = sqlite3.connect(tmp_db)
    try:
        row = check.execute("PRAGMA integrity_check").fetchone()
        if not row or row[0] != "ok":
            raise RuntimeError(f"Backup integrity_check failed: {row}")
    finally:
        check.close()
    os.replace(tmp_db, dst_db)


def verify_restore(backup_dir: Path) -> dict[str, int]:
    db_file = backup_dir / "localmark.sqlite3"
    if not db_file.is_file():
        raise FileNotFoundError(f"Missing backup DB: {db_file}")

    with tempfile.TemporaryDirectory(prefix="localmark-restore-test-") as tmp:
        restored_db = Path(tmp) / "localmark.sqlite3"
        shutil.copy2(db_file, restored_db)
        conn = sqlite3.connect(restored_db)
        try:
            integrity = conn.execute("PRAGMA integrity_check").fetchone()[0]
            if integrity != "ok":
                raise RuntimeError(f"Restored DB integrity_check failed: {integrity}")
            counts = {}
            for table in ("users", "pages", "taxonomies", "media_files", "shares"):
                counts[table] = int(conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0])
            return counts
        finally:
            conn.close()


def prune_old_backups(backup_root: Path, retain_days: int) -> list[str]:
    removed: list[str] = []
    if retain_days <= 0 or not backup_root.is_dir():
        return removed
    cutoff = datetime.date.today() - datetime.timedelta(days=retain_days)
    for child in sorted(backup_root.iterdir()):
        if not child.is_dir():
            continue
        try:
            day = datetime.date.fromisoformat(child.name)
        except ValueError:
            continue
        if day < cutoff:
            shutil.rmtree(child)
            removed.append(child.name)
    return removed


def run_backup(
    db_path: Path,
    media_dir: Path,
    backup_root: Path,
    retain_days: int,
    rsync_dest: str | None,
) -> Path:
    today = datetime.date.today().isoformat()
    day_dir = backup_root / today
    day_dir.mkdir(parents=True, exist_ok=True)

    dst_db = day_dir / "localmark.sqlite3"
    online_sqlite_backup(db_path, dst_db)

    dst_media = day_dir / "media"
    if media_dir.is_dir():
        if dst_media.exists():
            shutil.rmtree(dst_media)
        shutil.copytree(media_dir, dst_media)

    counts = verify_restore(day_dir)
    pruned = prune_old_backups(backup_root, retain_days)

    print(
        f"[backup] ok date={today} db={dst_db} counts={counts} pruned={pruned}",
        flush=True,
    )

    if rsync_dest:
        cmd = ["rsync", "-az", "--delete", f"{backup_root}/", rsync_dest]
        print(f"[backup] running rsync -> {rsync_dest}", flush=True)
        subprocess.run(cmd, check=True)
        print("[backup] rsync completed", flush=True)

    return day_dir


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="LocalMark SQLite + media backup tool")
    parser.add_argument(
        "--db-path",
        type=Path,
        default=Path(os.environ.get("LOCALMARK_DB_PATH", "/opt/apps/localmark-data/localmark.sqlite3")),
    )
    parser.add_argument(
        "--media-dir",
        type=Path,
        default=Path(os.environ.get("LOCALMARK_MEDIA_DIR", "/opt/apps/localmark-data/media")),
    )
    parser.add_argument(
        "--backup-root",
        type=Path,
        default=Path(os.environ.get("LOCALMARK_BACKUP_DIR", "/opt/apps/localmark-data/backups")),
    )
    parser.add_argument(
        "--retain-days",
        type=int,
        default=int(os.environ.get("LOCALMARK_BACKUP_RETAIN_DAYS", "14")),
    )
    parser.add_argument(
        "--rsync-dest",
        default=os.environ.get("LOCALMARK_BACKUP_RSYNC_DEST", "").strip() or None,
    )
    parser.add_argument(
        "--verify-restore",
        type=Path,
        default=None,
        help="Only run restore verification against an existing backup directory",
    )
    args = parser.parse_args(argv)

    if args.verify_restore is not None:
        counts = verify_restore(args.verify_restore)
        print(f"[restore-verify] ok dir={args.verify_restore} counts={counts}")
        return 0

    run_backup(args.db_path, args.media_dir, args.backup_root, args.retain_days, args.rsync_dest)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
