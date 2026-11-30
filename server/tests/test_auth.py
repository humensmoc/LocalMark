from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.cli import main as cli_main
from app.config import Settings
from app.main import create_app
from tests.conftest import auth_headers, login_extension


def test_public_register_disabled_by_default(client: TestClient):
    resp = client.post(
        "/api/auth/register",
        json={"email": "new@example.com", "password": "password123"},
    )
    assert resp.status_code == 403


def test_cli_create_user_and_reset_password(tmp_path: Path):
    db_path = tmp_path / "cli.sqlite3"
    rc = cli_main(
        [
            "--db-path",
            str(db_path),
            "create-user",
            "--email",
            "owner@example.com",
            "--password",
            "initial-pass-123",
            "--display-name",
            "Owner",
        ]
    )
    assert rc == 0

    app = create_app(Settings(db_path=db_path, media_dir=tmp_path / "media", cookie_secure=False))
    c = TestClient(app)
    r1 = c.post(
        "/api/auth/login",
        json={"email": "owner@example.com", "password": "initial-pass-123", "client_type": "extension"},
    )
    assert r1.status_code == 200
    assert r1.json()["user"]["displayName"] == "Owner"

    rc2 = cli_main(
        [
            "--db-path",
            str(db_path),
            "reset-password",
            "--email",
            "owner@example.com",
            "--password",
            "new-strong-pass-456",
        ]
    )
    assert rc2 == 0

    r_old = c.post(
        "/api/auth/login",
        json={"email": "owner@example.com", "password": "initial-pass-123", "client_type": "extension"},
    )
    assert r_old.status_code == 401

    r_new = c.post(
        "/api/auth/login",
        json={"email": "owner@example.com", "password": "new-strong-pass-456", "client_type": "extension"},
    )
    assert r_new.status_code == 200


def test_cookie_and_bearer_dual_auth_and_session_management(app, users):
    web_client = TestClient(app)
    ext_client = TestClient(app)

    # Web login sets HttpOnly cookie and does not return token in JSON
    r_web = web_client.post(
        "/api/auth/login",
        json={"email": "alice@example.com", "password": "alice-secret-123", "client_type": "web"},
    )
    assert r_web.status_code == 200
    assert "token" not in r_web.json()
    assert "lm_session" in web_client.cookies

    r_me_web = web_client.get("/api/me")
    assert r_me_web.status_code == 200
    assert r_me_web.json()["email"] == "alice@example.com"

    # Extension login returns Bearer token
    ext_token = login_extension(ext_client, "alice@example.com", "alice-secret-123")
    r_me_ext = ext_client.get("/api/me", headers=auth_headers(ext_token))
    assert r_me_ext.status_code == 200
    assert r_me_ext.json()["email"] == "alice@example.com"

    # Bearer takes precedence over Cookie when both are present
    bob_token = login_extension(ext_client, "bob@example.com", "bob-secret-456")
    r_precedence = web_client.get("/api/me", headers=auth_headers(bob_token))
    assert r_precedence.status_code == 200
    assert r_precedence.json()["email"] == "bob@example.com"

    # Alice lists both sessions and revokes the extension session
    r_sessions = web_client.get("/api/me/sessions")
    assert r_sessions.status_code == 200
    sessions = r_sessions.json()["sessions"]
    assert len(sessions) == 2
    ext_session = next(s for s in sessions if not s["current"])

    # Bob cannot revoke Alice's session
    r_bob_revoke = ext_client.delete(
        f"/api/me/sessions/{ext_session['id']}", headers=auth_headers(bob_token)
    )
    assert r_bob_revoke.status_code == 404

    # Alice revokes her own extension session
    r_revoke = web_client.delete(f"/api/me/sessions/{ext_session['id']}")
    assert r_revoke.status_code == 200
    assert ext_client.get("/api/me", headers=auth_headers(ext_token)).status_code == 401

    # Web logout clears session
    assert web_client.post("/api/auth/logout").status_code == 200
    assert web_client.get("/api/me").status_code == 401


def test_login_rate_limit(client: TestClient, users):
    for _ in range(5):
        r = client.post(
            "/api/auth/login",
            json={"email": "alice@example.com", "password": "wrong-password-999"},
        )
        assert r.status_code == 401

    r_limited = client.post(
        "/api/auth/login",
        json={"email": "alice@example.com", "password": "alice-secret-123"},
    )
    assert r_limited.status_code == 429
    assert "Retry-After" in r_limited.headers
