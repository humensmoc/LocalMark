from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


def _make_client(tmp_path: Path) -> TestClient:
    cfg = Settings(
        db_path=tmp_path / "test.sqlite3",
        media_dir=tmp_path / "media",
        static_dir=tmp_path / "static",
        allow_public_register=True,
        cookie_secure=False,
    )
    app = create_app(cfg)
    client = TestClient(app)
    r = client.post(
        "/api/auth/register",
        json={"email": "u@example.com", "password": "password1234", "displayName": "Tester"},
    )
    assert r.status_code in (200, 201)
    r = client.post(
        "/api/auth/login",
        json={"email": "u@example.com", "password": "password1234", "client_type": "web"},
    )
    assert r.status_code == 200
    return client


def test_list_pages_multi_tag_rating_and_facets(tmp_path: Path) -> None:
    client = _make_client(tmp_path)

    pages = [
        (
            "page-1",
            {
                "id": "page-1",
                "title": "Alpha",
                "url": "https://example.com/1",
                "categoryId": "cat-a",
                "tagIds": ["t1", "t2"],
                "rating": 5,
                "comment": "Great",
                "favicon": "https://example.com/favicon.ico",
                "annotations": [{"id": "a1", "text": "hi", "note": "n1", "color": "yellow"}],
                "videoMarks": [],
                "article": {"markdown": "# Hello"},
            },
        ),
        (
            "page-2",
            {
                "id": "page-2",
                "title": "Beta",
                "url": "https://example.com/2",
                "categoryId": "cat-a",
                "tagIds": ["t1"],
                "rating": 3,
                "annotations": [],
                "videoMarks": [],
            },
        ),
        (
            "page-3",
            {
                "id": "page-3",
                "title": "Gamma",
                "url": "https://example.com/3",
                "categoryId": "cat-b",
                "tagIds": ["t2", "t3"],
                "annotations": [],
                "videoMarks": [],
            },
        ),
    ]

    for pid, data in pages:
        res = client.post("/api/pages", json={"pageId": pid, "data": data})
        assert res.status_code == 201

    # Multi-tag AND filter: t1 + t2 -> only page-1
    res = client.get("/api/pages", params={"tag_ids": "t1,t2"})
    assert res.status_code == 200
    body = res.json()
    assert body["total"] == 1
    assert [p["pageId"] for p in body["pages"]] == ["page-1"]
    p1 = body["pages"][0]
    assert p1["rating"] == 5
    assert p1["comment"] == "Great"
    assert p1["favicon"] == "https://example.com/favicon.ico"
    assert p1["annotationCount"] == 1
    assert p1["noteCount"] == 1
    assert p1["hasArticle"] is True
    assert body["facets"]["tags"]["t1"] == 1
    assert body["facets"]["tags"]["t2"] == 1
    assert "t3" not in body["facets"]["tags"]

    # Multi-rating OR filter: 5 + unrated -> page-1 & page-3
    res2 = client.get("/api/pages", params={"ratings": "5,unrated"})
    assert res2.status_code == 200
    body2 = res2.json()
    assert body2["total"] == 2
    assert {p["pageId"] for p in body2["pages"]} == {"page-1", "page-3"}
    assert body2["facets"]["ratings"]["5"] == 1
    assert body2["facets"]["ratings"]["3"] == 1
    assert body2["facets"]["ratings"]["unrated"] == 1
