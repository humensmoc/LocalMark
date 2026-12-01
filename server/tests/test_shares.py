from __future__ import annotations

from fastapi.testclient import TestClient

from tests.conftest import auth_headers, login_extension
from tests.test_media import PNG_BYTES


def test_share_snapshot_privacy_media_allowlist_and_revocation(app, users):
    alice_client = TestClient(app)
    bob_client = TestClient(app)
    anon_client = TestClient(app)

    alice_token = login_extension(alice_client, "alice@example.com", "alice-secret-123")
    bob_token = login_extension(bob_client, "bob@example.com", "bob-secret-456")

    page_id = "abcd1234ef567890"
    img_selected = "11111111-1111-1111-1111-111111111111.png"
    img_unselected = "22222222-2222-2222-2222-222222222222.png"

    # Upload both images
    assert alice_client.put(
        f"/api/media/{page_id}/{img_selected}",
        content=PNG_BYTES,
        headers=auth_headers(alice_token, {"Content-Type": "image/png"}),
    ).status_code == 200
    assert alice_client.put(
        f"/api/media/{page_id}/{img_unselected}",
        content=PNG_BYTES,
        headers=auth_headers(alice_token, {"Content-Type": "image/png"}),
    ).status_code == 200

    # Create page with 2 annotations (only 1 will be selected for share) + private tags & comment
    page_data = {
        "schemaVersion": 5,
        "id": page_id,
        "url": "https://example.com/article",
        "originalUrl": "https://example.com/article",
        "title": "游戏设计分享测试",
        "favicon": "",
        "folderName": f"test--{page_id}",
        "createdAt": "2026-11-30T10:00:00.000Z",
        "updatedAt": "2026-11-30T10:00:00.000Z",
        "categoryId": "cat-private",
        "tagIds": ["tag-secret"],
        "tags": ["私人标签"],
        "comment": "私密网页总评",
        "annotations": [
            {
                "id": "ann-1",
                "text": "公开分享的高亮内容",
                "note": "公开批注",
                "color": "yellow",
                "anchor": {
                    "kind": "text",
                    "exact": "公开分享的高亮内容",
                    "prefix": "前文",
                    "suffix": "后文",
                    "start": 10,
                    "end": 19,
                },
                "imagePath": f"media/{page_id}/{img_selected}",
            },
            {
                "id": "ann-2",
                "text": "未选中的私密高亮",
                "note": "私密批注",
                "color": "pink",
                "imagePath": f"media/{page_id}/{img_unselected}",
            },
        ],
        "videoMarks": [
            {
                "id": "vm-1",
                "kind": "subtitle",
                "videoKey": "bilibili:BV1test",
                "time": 42.5,
                "trackId": "zh-CN",
                "from": {"index": 3, "start": 42.5, "end": 45.0, "text": "关键台词"},
                "to": {"index": 3, "start": 42.5, "end": 45.0, "text": "关键台词"},
                "text": "关键台词",
                "note": "这里节奏很好",
                "color": "green",
            }
        ],
    }
    assert alice_client.post(
        "/api/pages",
        json={"pageId": page_id, "data": page_data},
        headers=auth_headers(alice_token),
    ).status_code == 201

    # Create share with only ann-1 and includeComment=False
    r_create = alice_client.post(
        "/api/shares",
        json={
            "pageId": page_id,
            "annotationIds": ["ann-1"],
            "includeComment": False,
        },
        headers=auth_headers(alice_token),
    )
    assert r_create.status_code == 201, r_create.text
    created = r_create.json()
    share_id = created["id"]
    token = created["token"]
    assert created["annotationCount"] == 1
    assert created["mediaCount"] == 1

    # Anonymous user fetches public snapshot
    r_pub = anon_client.get(f"/api/shares/{token}")
    assert r_pub.status_code == 200
    pub = r_pub.json()
    raw_text = r_pub.text
    assert pub["ownerName"] == "Alice"
    assert pub["title"] == "游戏设计分享测试"
    assert len(pub["annotations"]) == 1
    assert pub["annotations"][0]["text"] == "公开分享的高亮内容"
    assert pub["annotations"][0]["anchor"]["exact"] == "公开分享的高亮内容"
    assert pub["annotations"][0]["anchor"]["start"] == 10
    assert pub["annotations"][0]["imageUrl"] == f"/api/shares/{token}/media/{img_selected}"
    assert len(pub["videoMarks"]) == 1
    assert pub["videoMarks"][0]["videoKey"] == "bilibili:BV1test"
    assert pub["videoMarks"][0]["trackId"] == "zh-CN"
    assert pub["videoMarks"][0]["from"]["start"] == 42.5
    # Privacy stripping assertions
    assert "alice@example.com" not in raw_text
    assert "未选中的私密高亮" not in raw_text
    assert "私人标签" not in raw_text
    assert "私密网页总评" not in raw_text
    assert "/api/media/" not in raw_text

    # Public media allowlist: selected image readable without login, unselected rejected
    r_img_ok = anon_client.get(f"/api/shares/{token}/media/{img_selected}")
    assert r_img_ok.status_code == 200
    assert r_img_ok.content == PNG_BYTES

    r_img_blocked = anon_client.get(f"/api/shares/{token}/media/{img_unselected}")
    assert r_img_blocked.status_code == 404

    # List shares & cross-user revoke isolation
    r_list = alice_client.get("/api/me/shares", headers=auth_headers(alice_token))
    assert r_list.status_code == 200
    assert len(r_list.json()["shares"]) == 1
    assert r_list.json()["shares"][0]["status"] == "active"

    assert bob_client.delete(
        f"/api/shares/{share_id}", headers=auth_headers(bob_token)
    ).status_code == 404

    # Revoke share -> both snapshot and whitelisted media immediately return 404
    assert alice_client.delete(
        f"/api/shares/{share_id}", headers=auth_headers(alice_token)
    ).status_code == 200

    assert anon_client.get(f"/api/shares/{token}").status_code == 404
    assert anon_client.get(f"/api/shares/{token}/media/{img_selected}").status_code == 404
