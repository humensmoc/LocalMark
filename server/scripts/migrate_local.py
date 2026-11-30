#!/usr/bin/env python3
"""Migrate existing local _WebCollection (pages JSON, taxonomy JSON, media/) to LocalMark API."""

from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

MEDIA_PATH_RE = re.compile(r"^media/([A-Za-z0-9_-]+)/([A-Za-z0-9._-]+)$")


def api_request(
    base_url: str,
    method: str,
    path: str,
    *,
    token: str | None = None,
    json_body: dict[str, Any] | None = None,
    raw_body: bytes | None = None,
    content_type: str | None = None,
    extra_headers: dict[str, str] | None = None,
    timeout: int = 30,
) -> tuple[int, dict[str, Any]]:
    url = base_url.rstrip("/") + path
    headers: dict[str, str] = {}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if extra_headers:
        headers.update(extra_headers)
    data: bytes | None = None
    if json_body is not None:
        data = json.dumps(json_body, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json; charset=utf-8"
    elif raw_body is not None:
        data = raw_body
        headers["Content-Type"] = content_type or "application/octet-stream"

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8")
            return resp.status, json.loads(body) if body else {}
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(body) if body else {}
        except json.JSONDecodeError:
            parsed = {"raw": body}
        return exc.code, parsed


def login(base_url: str, email: str, password: str) -> str:
    status, data = api_request(
        base_url,
        "POST",
        "/api/auth/login",
        json_body={
            "email": email,
            "password": password,
            "client_type": "extension",
            "device_desc": "migrate-local-script",
        },
    )
    if status != 200 or not data.get("token"):
        raise RuntimeError(f"Login failed ({status}): {data}")
    return str(data["token"])


def collect_referenced_images(page_data: dict[str, Any]) -> dict[str, list[str]]:
    """Map 'media/<pageId>/<imageId>' -> list of fallback resource URLs."""
    refs: dict[str, list[str]] = {}
    for ann in page_data.get("annotations") or []:
        if not isinstance(ann, dict):
            continue
        img_path = ann.get("imagePath")
        if isinstance(img_path, str) and MEDIA_PATH_RE.fullmatch(img_path):
            urls: list[str] = []
            anchor = ann.get("anchor")
            if isinstance(anchor, dict):
                for res in anchor.get("resources") or []:
                    if isinstance(res, dict) and isinstance(res.get("src"), str):
                        urls.append(res["src"])
                    elif isinstance(res, str):
                        urls.append(res)
                if isinstance(anchor.get("src"), str):
                    urls.append(anchor["src"])
            refs.setdefault(img_path, []).extend(urls)

    for vm in page_data.get("videoMarks") or []:
        if not isinstance(vm, dict):
            continue
        img_path = vm.get("imagePath")
        if isinstance(img_path, str) and MEDIA_PATH_RE.fullmatch(img_path):
            refs.setdefault(img_path, [])
    return refs


def fetch_fallback_image(url: str, timeout: int = 15) -> bytes | None:
    if not url.startswith(("http://", "https://")):
        return None
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "Mozilla/5.0 (compatible; LocalMark-Migrator/1.0)"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status == 200:
                return resp.read()
    except Exception:
        return None
    return None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Migrate local _WebCollection to LocalMark API")
    parser.add_argument("--source", type=Path, required=True, help="Path to _WebCollection directory")
    parser.add_argument("--api-url", required=True, help="Base API URL, e.g. http://127.0.0.1:8000")
    parser.add_argument("--email", required=True)
    parser.add_argument("--password", required=True)
    parser.add_argument(
        "--fetch-missing-media",
        action="store_true",
        help="Attempt to download missing referenced images from anchor.resources URLs",
    )
    args = parser.parse_args(argv)

    source: Path = args.source
    if not source.is_dir():
        print(f"Source directory not found: {source}", file=sys.stderr)
        return 1

    token = login(args.api_url, args.email, args.password)
    print(f"[migrate] logged in as {args.email}")

    # 1. Taxonomy
    tax_file = source / "分类标签.json"
    tax_status = "missing"
    if tax_file.is_file():
        tax_data = json.loads(tax_file.read_text(encoding="utf-8"))
        st_get, cur = api_request(args.api_url, "GET", "/api/taxonomy", token=token)
        if st_get != 200:
            raise RuntimeError(f"GET /api/taxonomy failed ({st_get}): {cur}")
        rev = int(cur.get("revision", 0))
        st_put, res = api_request(
            args.api_url,
            "PUT",
            "/api/taxonomy",
            token=token,
            json_body={"data": tax_data},
            extra_headers={"If-Match": str(rev)},
        )
        if st_put != 200:
            raise RuntimeError(f"PUT /api/taxonomy failed ({st_put}): {res}")
        tax_status = f"uploaded(revision={res['revision']})"
    print(f"[migrate] taxonomy: {tax_status}")

    # 2. Scan all pages & referenced images
    data_dir = source / "data"
    json_files = sorted(data_dir.rglob("*.json")) if data_dir.is_dir() else []
    pages_by_id: dict[str, dict[str, Any]] = {}
    all_referenced_images: dict[str, list[str]] = {}
    parse_errors: list[str] = []

    for jf in json_files:
        try:
            page_data = json.loads(jf.read_text(encoding="utf-8"))
            pid = str(page_data.get("id") or "").strip()
            if not pid:
                parse_errors.append(f"{jf}: missing id")
                continue
            pages_by_id[pid] = page_data
            for img_path, urls in collect_referenced_images(page_data).items():
                all_referenced_images.setdefault(img_path, []).extend(urls)
        except Exception as exc:
            parse_errors.append(f"{jf}: {exc}")

    # 3. Upload local media first (two-phase order: media before pages)
    media_dir = source / "media"
    uploaded_media: set[str] = set()
    media_errors: list[str] = []
    if media_dir.is_dir():
        for mf in sorted(media_dir.rglob("*")):
            if not mf.is_file():
                continue
            rel = mf.relative_to(media_dir).as_posix()
            parts = rel.split("/")
            if len(parts) != 2:
                continue
            pid, img_id = parts
            payload = mf.read_bytes()
            st, res = api_request(
                args.api_url,
                "PUT",
                f"/api/media/{pid}/{img_id}",
                token=token,
                raw_body=payload,
                content_type="application/octet-stream",
            )
            if st == 200:
                uploaded_media.add(f"media/{pid}/{img_id}")
            else:
                media_errors.append(f"media/{pid}/{img_id}: {st} {res}")

    # 4. Fallback download for missing referenced images
    fallback_uploaded: list[str] = []
    still_missing: list[str] = []
    for img_path, urls in sorted(all_referenced_images.items()):
        if img_path in uploaded_media:
            continue
        recovered = False
        if args.fetch_missing_media and urls:
            m = MEDIA_PATH_RE.fullmatch(img_path)
            if m:
                pid, img_id = m.group(1), m.group(2)
                for u in urls:
                    blob = fetch_fallback_image(u)
                    if not blob:
                        continue
                    st, _ = api_request(
                        args.api_url,
                        "PUT",
                        f"/api/media/{pid}/{img_id}",
                        token=token,
                        raw_body=blob,
                        content_type="application/octet-stream",
                    )
                    if st == 200:
                        uploaded_media.add(img_path)
                        fallback_uploaded.append(img_path)
                        recovered = True
                        break
        if not recovered:
            still_missing.append(img_path)

    # 5. Upload pages (idempotent: POST, if 409 already exists skip)
    created_pages = 0
    existing_pages = 0
    page_errors: list[str] = []
    for pid, page_data in pages_by_id.items():
        st, res = api_request(
            args.api_url,
            "POST",
            "/api/pages",
            token=token,
            json_body={"pageId": pid, "data": page_data},
        )
        if st == 201:
            created_pages += 1
        elif st == 409:
            existing_pages += 1
        else:
            page_errors.append(f"{pid}: {st} {res}")

    summary = {
        "taxonomy": tax_status,
        "jsonFilesFound": len(json_files),
        "uniquePages": len(pages_by_id),
        "pagesCreated": created_pages,
        "pagesAlreadyExisting": existing_pages,
        "pageErrors": page_errors,
        "parseErrors": parse_errors,
        "referencedImages": len(all_referenced_images),
        "mediaUploadedTotal": len(uploaded_media),
        "mediaFallbackRecovered": len(fallback_uploaded),
        "mediaStillMissing": still_missing,
        "mediaErrors": media_errors,
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0 if not page_errors and not parse_errors and not media_errors else 2


if __name__ == "__main__":
    raise SystemExit(main())
