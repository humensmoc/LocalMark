from __future__ import annotations

from fastapi.testclient import TestClient

from tests.conftest import auth_headers, login_extension

# Minimal valid 1x1 PNG header + payload
PNG_BYTES = (
    b"\x89PNG\r\n\x1a\n"
    b"\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde"
    b"\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0"
    b"\x00\x00\x00\x00IEND\xaeB`\x82"
)


def test_media_upload_download_auth_etag_and_isolation(app, users):
    alice_client = TestClient(app)
    bob_client = TestClient(app)
    anon_client = TestClient(app)

    alice_token = login_extension(alice_client, "alice@example.com", "alice-secret-123")
    bob_token = login_extension(bob_client, "bob@example.com", "bob-secret-456")

    page_id = "0123456789abcdef"
    image_id = "550e8400-e29b-41d4-a716-446655440000.png"
    url = f"/api/media/{page_id}/{image_id}"

    # Unauthenticated upload & download rejected
    assert anon_client.put(url, content=PNG_BYTES, headers={"Content-Type": "image/png"}).status_code == 401
    assert anon_client.get(url).status_code == 401

    # Invalid file content rejected with 415
    r_bad_magic = alice_client.put(
        url,
        content=b"not-a-real-image",
        headers=auth_headers(alice_token, {"Content-Type": "image/png"}),
    )
    assert r_bad_magic.status_code == 415

    # Oversized payload rejected with 413 (test settings cap at 64 KiB)
    r_too_big = alice_client.put(
        url,
        content=PNG_BYTES + b"0" * (70 * 1024),
        headers=auth_headers(alice_token, {"Content-Type": "image/png"}),
    )
    assert r_too_big.status_code == 413

    # Valid upload succeeds and is idempotent
    r_up1 = alice_client.put(
        url,
        content=PNG_BYTES,
        headers=auth_headers(alice_token, {"Content-Type": "image/png"}),
    )
    assert r_up1.status_code == 200
    assert r_up1.json()["path"] == f"media/{page_id}/{image_id}"
    etag = r_up1.json()["etag"]

    r_up2 = alice_client.put(
        url,
        content=PNG_BYTES,
        headers=auth_headers(alice_token, {"Content-Type": "image/png"}),
    )
    assert r_up2.status_code == 200
    assert r_up2.json()["sha256"] == r_up1.json()["sha256"]

    # Download with Bearer token + ETag / 304
    r_get = alice_client.get(url, headers=auth_headers(alice_token))
    assert r_get.status_code == 200
    assert r_get.content == PNG_BYTES
    assert r_get.headers["ETag"] == etag
    assert r_get.headers["Content-Type"] == "image/png"

    r_304 = alice_client.get(url, headers=auth_headers(alice_token, {"If-None-Match": etag}))
    assert r_304.status_code == 304

    # Download with Web HttpOnly Cookie also works
    web_client = TestClient(app)
    assert (
        web_client.post(
            "/api/auth/login",
            json={"email": "alice@example.com", "password": "alice-secret-123", "client_type": "web"},
        ).status_code
        == 200
    )
    r_cookie_get = web_client.get(url)
    assert r_cookie_get.status_code == 200
    assert r_cookie_get.content == PNG_BYTES

    # Cross-user isolation: Bob cannot read Alice's image
    assert bob_client.get(url, headers=auth_headers(bob_token)).status_code == 404

    # Path traversal rejected
    assert (
        alice_client.get(
            f"/api/media/{page_id}/..evil.png",
            headers=auth_headers(alice_token),
        ).status_code
        == 400
    )
