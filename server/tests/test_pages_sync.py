from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient

from tests.conftest import auth_headers, login_extension


def _sample_page(page_id: str, title: str, *, category_id: str = "cat-1", tag_ids=None, note: str = "批注内容"):
    return {
        "schemaVersion": 5,
        "id": page_id,
        "url": f"https://example.com/{page_id}",
        "originalUrl": f"https://example.com/{page_id}",
        "title": title,
        "favicon": "",
        "folderName": f"{title}--{page_id}",
        "createdAt": "2026-11-30T10:00:00.000Z",
        "updatedAt": "2026-11-30T10:00:00.000Z",
        "categoryId": category_id,
        "tagIds": tag_ids or ["tag-1"],
        "annotations": [
            {
                "id": "11111111-1111-1111-1111-111111111111",
                "text": "核心机制设计分析",
                "note": note,
                "tags": [],
                "color": "yellow",
            }
        ],
    }


def test_pages_crud_fts_and_filters(client: TestClient, users):
    token = login_extension(client, "alice@example.com", "alice-secret-123")
    headers = auth_headers(token)

    p1 = _sample_page("a1b2c3d4e5f60001", "游戏设计复盘", category_id="cat-design", tag_ids=["tag-ui", "tag-core"], note="关卡节奏非常关键")
    p2 = _sample_page("a1b2c3d4e5f60002", "FastAPI Architecture Notes", category_id="cat-tech", tag_ids=["tag-backend"], note="SQLite WAL mode")

    r1 = client.post("/api/pages", json={"pageId": p1["id"], "data": p1}, headers=headers)
    assert r1.status_code == 201
    assert r1.json()["revision"] == 1
    assert r1.json()["syncSeq"] == 1

    r2 = client.post("/api/pages", json={"pageId": p2["id"], "data": p2}, headers=headers)
    assert r2.status_code == 201
    assert r2.json()["syncSeq"] == 2

    # Chinese FTS5 search matches annotation note
    r_q_cn = client.get("/api/pages", params={"q": "关卡节奏"}, headers=headers)
    assert r_q_cn.status_code == 200
    assert r_q_cn.json()["total"] == 1
    assert r_q_cn.json()["pages"][0]["pageId"] == p1["id"]

    # English FTS5 search
    r_q_en = client.get("/api/pages", params={"q": "SQLite WAL"}, headers=headers)
    assert r_q_en.status_code == 200
    assert r_q_en.json()["total"] == 1
    assert r_q_en.json()["pages"][0]["pageId"] == p2["id"]

    # Category & tag filters
    r_cat = client.get("/api/pages", params={"category_id": "cat-design"}, headers=headers)
    assert r_cat.json()["total"] == 1
    r_tag = client.get("/api/pages", params={"tag_id": "tag-ui"}, headers=headers)
    assert r_tag.json()["total"] == 1


def test_concurrent_update_strict_if_match_409(app, users):
    token = login_extension(TestClient(app), "alice@example.com", "alice-secret-123")
    page_id = "deadbeef00001111"
    base = _sample_page(page_id, "Original Title")

    c0 = TestClient(app)
    assert c0.post("/api/pages", json={"pageId": page_id, "data": base}, headers=auth_headers(token)).status_code == 201

    # Missing If-Match returns 428
    assert (
        c0.put(f"/api/pages/{page_id}", json={"data": base}, headers=auth_headers(token)).status_code
        == 428
    )

    # Fire 6 concurrent PUTs all claiming If-Match: 1; exactly 1 must win, 5 must get 409
    def attempt(i: int) -> int:
        c = TestClient(app)
        updated = _sample_page(page_id, f"Concurrent Title {i}")
        resp = c.put(
            f"/api/pages/{page_id}",
            json={"data": updated},
            headers=auth_headers(token, {"If-Match": "1"}),
        )
        return resp.status_code

    with ThreadPoolExecutor(max_workers=6) as pool:
        statuses = list(pool.map(attempt, range(6)))

    assert statuses.count(200) == 1
    assert statuses.count(409) == 5

    # Stale update gets full conflict payload
    r_stale = c0.put(
        f"/api/pages/{page_id}",
        json={"data": _sample_page(page_id, "Stale")},
        headers=auth_headers(token, {"If-Match": "1"}),
    )
    assert r_stale.status_code == 409
    body = r_stale.json()
    assert body["serverRevision"] == 2
    assert body["clientRevision"] == 1
    assert body["deleted"] is False
    assert body["serverData"]["title"].startswith("Concurrent Title")


def test_soft_delete_tombstone_no_resurrection_and_incremental_sync(client: TestClient, users):
    token = login_extension(client, "alice@example.com", "alice-secret-123")
    headers = auth_headers(token)

    page_id = "1234567890abcdef"
    p = _sample_page(page_id, "待删除网页", note="独特搜索词XYZ")
    r_create = client.post("/api/pages", json={"pageId": page_id, "data": p}, headers=headers)
    assert r_create.status_code == 201
    seq_after_create = r_create.json()["syncSeq"]

    # Delete with wrong If-Match -> 409
    r_del_bad = client.delete(f"/api/pages/{page_id}", headers=auth_headers(token, {"If-Match": "99"}))
    assert r_del_bad.status_code == 409

    # Soft delete with matching If-Match -> 200
    r_del = client.delete(f"/api/pages/{page_id}", headers=auth_headers(token, {"If-Match": "1"}))
    assert r_del.status_code == 200
    del_body = r_del.json()
    assert del_body["revision"] == 2
    assert del_body["deletedAt"] is not None
    assert del_body["syncSeq"] > seq_after_create

    # Normal GET and FTS5 search must NOT return soft-deleted page
    assert client.get(f"/api/pages/{page_id}", headers=headers).status_code == 404
    assert client.get("/api/pages", headers=headers).json()["total"] == 0
    assert client.get("/api/pages", params={"q": "独特搜索词XYZ"}, headers=headers).json()["total"] == 0

    # Stale client PUT must NOT resurrect deleted page -> 409 with deleted=True
    r_stale_put = client.put(
        f"/api/pages/{page_id}",
        json={"data": _sample_page(page_id, "试图覆盖")},
        headers=auth_headers(token, {"If-Match": "1"}),
    )
    assert r_stale_put.status_code == 409
    assert r_stale_put.json()["deleted"] is True
    assert client.get(f"/api/pages/{page_id}", headers=headers).status_code == 404

    # Incremental sync since seq_after_create returns tombstone
    r_sync = client.get("/api/sync/changes", params={"since_seq": seq_after_create}, headers=headers)
    assert r_sync.status_code == 200
    sync_body = r_sync.json()
    assert len(sync_body["changes"]) == 1
    assert sync_body["changes"][0]["pageId"] == page_id
    assert sync_body["changes"][0]["deletedAt"] is not None
    assert sync_body["changes"][0]["data"] is None
    assert sync_body["nextSeq"] == del_body["syncSeq"]
    assert sync_body["hasMore"] is False

    # Explicit POST can intentionally recreate after user chooses rebuild
    r_recreate = client.post(
        "/api/pages",
        json={"pageId": page_id, "data": _sample_page(page_id, "重建后的网页")},
        headers=headers,
    )
    assert r_recreate.status_code == 201
    assert r_recreate.json()["revision"] == 3
    assert r_recreate.json()["deletedAt"] is None


def test_cross_user_page_isolation(client: TestClient, users):
    alice_token = login_extension(client, "alice@example.com", "alice-secret-123")
    bob_token = login_extension(client, "bob@example.com", "bob-secret-456")

    page_id = "aaaa1111bbbb2222"
    p = _sample_page(page_id, "Alice Private Page", note="绝密笔记")
    assert client.post("/api/pages", json={"pageId": page_id, "data": p}, headers=auth_headers(alice_token)).status_code == 201

    # Bob cannot see, search, update, delete, or sync Alice's page
    assert client.get(f"/api/pages/{page_id}", headers=auth_headers(bob_token)).status_code == 404
    assert client.get("/api/pages", headers=auth_headers(bob_token)).json()["total"] == 0
    assert client.get("/api/pages", params={"q": "绝密笔记"}, headers=auth_headers(bob_token)).json()["total"] == 0
    assert (
        client.put(
            f"/api/pages/{page_id}",
            json={"data": p},
            headers=auth_headers(bob_token, {"If-Match": "1"}),
        ).status_code
        == 404
    )
    assert client.delete(f"/api/pages/{page_id}", headers=auth_headers(bob_token)).status_code == 404
    assert client.get("/api/sync/changes", params={"since_seq": 0}, headers=auth_headers(bob_token)).json()["changes"] == []


def test_sync_pagination_health_wal_and_schema(app, client: TestClient, users):
    r_health = client.get("/api/health")
    assert r_health.status_code == 200
    assert r_health.json()["ok"] is True

    # Verify WAL mode and required tables
    from app.db import connect_sqlite

    conn = connect_sqlite(app.state.settings.db_path)
    try:
        mode = conn.execute("PRAGMA journal_mode").fetchone()[0]
        assert str(mode).lower() == "wal"
        tables = {
            row[0]
            for row in conn.execute("SELECT name FROM sqlite_master WHERE type IN ('table', 'view')").fetchall()
        }
        for required in ("users", "sessions", "pages", "pages_fts", "taxonomies", "media_files", "shares"):
            assert required in tables
    finally:
        conn.close()

    # Verify incremental sync pagination
    token = login_extension(client, "alice@example.com", "alice-secret-123")
    headers = auth_headers(token)
    for i in range(3):
        pid = f"page00000000000{i}"
        assert client.post("/api/pages", json={"pageId": pid, "data": _sample_page(pid, f"Page {i}")}, headers=headers).status_code == 201

    p1 = client.get("/api/sync/changes", params={"since_seq": 0, "limit": 2}, headers=headers).json()
    assert len(p1["changes"]) == 2
    assert p1["hasMore"] is True

    p2 = client.get("/api/sync/changes", params={"since_seq": p1["nextSeq"], "limit": 2}, headers=headers).json()
    assert len(p2["changes"]) == 1
    assert p2["hasMore"] is False
