from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


@pytest.fixture()
def settings(tmp_path: Path) -> Settings:
    return Settings(
        db_path=tmp_path / "test.sqlite3",
        media_dir=tmp_path / "media",
        static_dir=tmp_path / "static",
        allow_public_register=False,
        session_days=30,
        cookie_secure=False,
        max_media_bytes=1024 * 64,
        login_rate_limit_max=5,
        login_rate_limit_window_sec=60,
    )


@pytest.fixture()
def app(settings: Settings):
    return create_app(settings)


@pytest.fixture()
def client(app) -> TestClient:
    return TestClient(app)


@pytest.fixture()
def users(app):
    auth = app.state.auth_service
    alice = auth.create_user_direct("alice@example.com", "alice-secret-123", "Alice")
    bob = auth.create_user_direct("bob@example.com", "bob-secret-456", "Bob")
    return {"alice": alice, "bob": bob}


def login_extension(client: TestClient, email: str, password: str) -> str:
    resp = client.post(
        "/api/auth/login",
        json={"email": email, "password": password, "client_type": "extension", "device_desc": "Chrome"},
    )
    assert resp.status_code == 200, resp.text
    token = resp.json()["token"]
    assert token
    return token


def auth_headers(token: str, extra: dict[str, str] | None = None) -> dict[str, str]:
    headers = {"Authorization": f"Bearer {token}"}
    if extra:
        headers.update(extra)
    return headers
