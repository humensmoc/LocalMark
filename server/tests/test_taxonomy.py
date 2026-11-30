from __future__ import annotations

from fastapi.testclient import TestClient

from tests.conftest import auth_headers, login_extension


def test_taxonomy_sync_revision_conflict_and_isolation(client: TestClient, users):
    alice_token = login_extension(client, "alice@example.com", "alice-secret-123")
    bob_token = login_extension(client, "bob@example.com", "bob-secret-456")

    # Initial taxonomy is revision 0
    r0 = client.get("/api/taxonomy", headers=auth_headers(alice_token))
    assert r0.status_code == 200
    assert r0.json()["revision"] == 0
    assert r0.json()["data"] is None

    tax_v1 = {
        "version": 1,
        "revision": "rev-1",
        "categories": [{"id": "cat-1", "name": "游戏设计"}],
        "tags": [{"id": "tag-1", "name": "核心循环"}],
    }

    # First write with wrong If-Match fails with 409
    r_bad = client.put(
        "/api/taxonomy",
        json={"data": tax_v1},
        headers=auth_headers(alice_token, {"If-Match": "1"}),
    )
    assert r_bad.status_code == 409

    # First write with If-Match: 0 succeeds -> revision 1
    r1 = client.put(
        "/api/taxonomy",
        json={"data": tax_v1},
        headers=auth_headers(alice_token, {"If-Match": "0"}),
    )
    assert r1.status_code == 200
    assert r1.json()["revision"] == 1

    # Sync changes reports updated taxonomyRevision
    r_sync = client.get("/api/sync/changes", params={"since_seq": 0}, headers=auth_headers(alice_token))
    assert r_sync.status_code == 200
    assert r_sync.json()["taxonomyRevision"] == 1

    # Update with If-Match: 1 succeeds -> revision 2
    tax_v2 = {**tax_v1, "tags": [*tax_v1["tags"], {"id": "tag-2", "name": "交互"}]}
    r2 = client.put(
        "/api/taxonomy",
        json={"data": tax_v2},
        headers=auth_headers(alice_token, {"If-Match": "1"}),
    )
    assert r2.status_code == 200
    assert r2.json()["revision"] == 2

    # Stale update with If-Match: 1 returns 409 with serverData
    r_conflict = client.put(
        "/api/taxonomy",
        json={"data": tax_v1},
        headers=auth_headers(alice_token, {"If-Match": "1"}),
    )
    assert r_conflict.status_code == 409
    assert r_conflict.json()["serverRevision"] == 2
    assert len(r_conflict.json()["serverData"]["tags"]) == 2

    # Bob's taxonomy is isolated and still revision 0
    r_bob = client.get("/api/taxonomy", headers=auth_headers(bob_token))
    assert r_bob.status_code == 200
    assert r_bob.json()["revision"] == 0
    assert r_bob.json()["data"] is None
