from __future__ import annotations

import time
import pytest
from fastapi.testclient import TestClient

from app.services.podcast import (
    PODCAST_IMPORT_CLEAN_INSTRUCTION,
    PodcastService,
    XiaoyuzhouEpisode,
    _podcast_source_identity,
    parse_xiaoyuzhou_html,
    validate_xiaoyuzhou_url,
)


@pytest.fixture()
def authed_client(app, users) -> TestClient:
    c = TestClient(app)
    resp = c.post(
        "/api/auth/login",
        json={"email": "alice@example.com", "password": "alice-secret-123", "client_type": "web"},
    )
    assert resp.status_code == 200
    return c


def test_api_token_auth_and_revocation(authed_client: TestClient, client: TestClient) -> None:
    create_resp = authed_client.post("/api/me/tokens", json={"name": "Vault Sync"})
    assert create_resp.status_code == 201
    token_data = create_resp.json()
    raw_token = token_data["token"]
    token_id = token_data["id"]
    assert raw_token.startswith("lm_pat_")

    # Access protected endpoint using Bearer PAT on an unauthenticated client
    headers = {"Authorization": f"Bearer {raw_token}"}
    me_resp = client.get("/api/me", headers=headers)
    assert me_resp.status_code == 200
    assert me_resp.json()["email"] == "alice@example.com"

    # List tokens
    list_resp = authed_client.get("/api/me/tokens")
    assert list_resp.status_code == 200
    assert any(t["id"] == token_id for t in list_resp.json()["tokens"])

    # Revoke token -> 401
    revoke_resp = authed_client.delete(f"/api/me/tokens/{token_id}")
    assert revoke_resp.status_code == 200
    assert client.get("/api/me", headers=headers).status_code == 401


def test_markdown_sync_idempotent_preserves_annotations_and_threads(
    authed_client: TestClient,
) -> None:
    # 1. Initial upload
    r1 = authed_client.put(
        "/api/v1/docs/markdown",
        json={
            "source_path": "_AI生成/AI/DeepSeek架构分析.md",
            "title": "DeepSeek 架构分析",
            "markdown_body": "# DeepSeek 架构分析\n\n## MLA 机制\n\n多头潜在注意力可以显著降低 KV Cache 显存占用。",
            "tags": ["AI", "LLM"],
            "category": "AI",
            "doc_origin": "ai_generated",
        },
    )
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["status"] == "created"
    page_id = d1["pageId"]
    sha1 = d1["contentSha256"]

    # 2. Batch-check: unchanged vs new
    chk = authed_client.post(
        "/api/v1/docs/markdown/batch-check",
        json={
            "items": [
                {"source_path": "_AI生成/AI/DeepSeek架构分析.md", "content_sha256": sha1},
                {"source_path": "Games/关卡设计笔记.md", "content_sha256": "deadbeef"},
            ]
        },
    )
    assert chk.status_code == 200
    chk_body = chk.json()
    assert chk_body["unchangedCount"] == 1
    assert chk_body["needUploadCount"] == 1
    assert chk_body["needUpload"][0]["source_path"] == "Games/关卡设计笔记.md"

    # 3. Re-uploading identical content is skipped
    r2 = authed_client.put(
        "/api/v1/docs/markdown",
        json={
            "source_path": "_AI生成/AI/DeepSeek架构分析.md",
            "title": "DeepSeek 架构分析",
            "markdown_body": "# DeepSeek 架构分析\n\n## MLA 机制\n\n多头潜在注意力可以显著降低 KV Cache 显存占用。",
            "tags": ["AI", "LLM"],
            "category": "AI",
            "doc_origin": "ai_generated",
            "content_sha256": sha1,
        },
    )
    assert r2.status_code == 200
    assert r2.json()["status"] == "unchanged"

    # 4. Create an AI thread on this doc
    tr = authed_client.post(
        "/api/v1/threads",
        json={
            "pageId": page_id,
            "quoteText": "多头潜在注意力可以显著降低 KV Cache 显存占用。",
            "headingContext": "MLA 机制",
            "color": "yellow",
            "question": "MLA 和 GQA 的本质区别是什么？",
            "needAi": True,
        },
    )
    assert tr.status_code == 201
    thread_id = tr.json()["id"]
    assert tr.json()["status"] == "open"

    # 5. Modify markdown body -> updated, thread preserved, FTS updated
    r3 = authed_client.put(
        "/api/v1/docs/markdown",
        json={
            "source_path": "_AI生成/AI/DeepSeek架构分析.md",
            "title": "DeepSeek 架构分析",
            "markdown_body": "# DeepSeek 架构分析\n\n## MLA 与 MoE\n\n新增关于辅助无损负载均衡的讨论。",
            "tags": ["AI", "LLM"],
            "category": "AI",
            "doc_origin": "ai_generated",
        },
    )
    assert r3.status_code == 200
    assert r3.json()["status"] == "updated"

    # Content endpoint reflects updated markdown
    content_resp = authed_client.get(f"/api/v1/docs/{page_id}/content")
    assert content_resp.status_code == 200
    assert "辅助无损负载均衡" in content_resp.json()["markdownBody"]

    # FTS search finds the new body
    fts_resp = authed_client.get("/api/pages", params={"q": "负载均衡"})
    assert fts_resp.status_code == 200
    assert fts_resp.json()["total"] == 1
    assert fts_resp.json()["pages"][0]["pageId"] == page_id

    # Thread still exists
    t_get = authed_client.get(f"/api/v1/threads/{thread_id}")
    assert t_get.status_code == 200
    assert t_get.json()["question"] == "MLA 和 GQA 的本质区别是什么？"


def test_thread_lifecycle_and_page_filters(authed_client: TestClient) -> None:
    doc = authed_client.put(
        "/api/v1/docs/markdown",
        json={
            "source_path": "Games/战斗手感.md",
            "title": "战斗手感笔记",
            "markdown_body": "# 战斗手感\n\n顿帧与受击反馈决定了打击感。",
            "doc_origin": "handwritten",
        },
    ).json()
    page_id = doc["pageId"]

    # Create open thread
    t = authed_client.post(
        "/api/v1/threads",
        json={
            "pageId": page_id,
            "quoteText": "顿帧与受击反馈",
            "question": "常见动作游戏的顿帧帧数区间是多少？",
            "needAi": True,
        },
    ).json()
    tid = t["id"]
    assert t["status"] == "open"

    # Filter pages by source_type + doc_origin + thread_status=open
    p_open = authed_client.get(
        "/api/pages",
        params={"source_type": "markdown_doc", "doc_origin": "handwritten", "thread_status": "open"},
    ).json()
    assert p_open["total"] == 1
    assert p_open["pages"][0]["openThreadCount"] == 1
    assert p_open["facets"]["threadStatuses"]["open"] == 1

    # AI replies -> pending_review
    rep1 = authed_client.post(
        f"/api/v1/threads/{tid}/replies",
        json={
            "role": "assistant",
            "bodyMarkdown": "轻攻击一般 **2-4 帧**（60fps），重攻击 **5-9 帧**。",
            "modelName": "gemini-4-neon",
        },
    )
    assert rep1.status_code == 201
    assert rep1.json()["thread"]["status"] == "pending_review"
    assert len(rep1.json()["thread"]["replies"]) == 1

    # User accepts -> resolved
    patched = authed_client.patch(f"/api/v1/threads/{tid}", json={"status": "resolved"})
    assert patched.status_code == 200
    assert patched.json()["status"] == "resolved"

    # User follows up -> back to open
    rep2 = authed_client.post(
        f"/api/v1/threads/{tid}/replies",
        json={"role": "user", "bodyMarkdown": "那怪物猎人的肉质顿帧是怎么算的？"},
    )
    assert rep2.status_code == 201
    assert rep2.json()["thread"]["status"] == "open"
    assert len(rep2.json()["thread"]["replies"]) == 2


def test_xiaoyuzhou_html_parser_and_async_job(authed_client: TestClient) -> None:
    sample_html = """
    <html>
      <head>
        <meta property="og:title" content="EP42 游戏设计的本质" />
        <meta property="og:audio" content="https://media.xyzcdn.net/ep42.m4a" />
        <meta property="og:description" content="聊一聊游戏机制与叙事" />
      </head>
      <body>
        <script id="__NEXT_DATA__" type="application/json">
        {"props":{"pageProps":{"episode":{"eid":"ep42abc","title":"EP42 游戏设计的本质","duration":3600,"podcast":{"title":"游戏茶话会"}}}}}
        </script>
      </body>
    </html>
    """
    ep = parse_xiaoyuzhou_html(sample_html, "https://www.xiaoyuzhoufm.com/episode/ep42abc")
    assert ep.eid == "ep42abc"
    assert ep.audio_url == "https://media.xyzcdn.net/ep42.m4a"
    assert ep.podcast_name == "游戏茶话会"

    # Replace podcast_service with mocked fetcher & ASR runner
    app = authed_client.app
    app.state.podcast_service = PodcastService(
        app.state.settings,
        app.state.docs_v1_service,
        app.state.asr_service,
        app.state.video_clean_service,
        episode_fetcher=lambda _url: XiaoyuzhouEpisode(
            eid="ep42abc",
            url="https://www.xiaoyuzhoufm.com/episode/ep42abc",
            title="EP42 游戏设计的本质",
            podcast_name="游戏茶话会",
            description="聊一聊游戏机制",
            audio_url="https://media.xyzcdn.net/ep42.m4a",
            duration_sec=3600.0,
        ),
        asr_runner=lambda _provider, _audio_url, _stage: [
            {"start": 12.0, "end": 25.0, "text": "说话人1：今天聊聊机制和叙事的关系。"},
            {"start": 26.0, "end": 42.0, "text": "说话人2：核心循环是最重要的锚点。"},
        ],
    )

    submit = authed_client.post(
        "/api/v1/podcasts/xiaoyuzhou",
        json={"url": "https://www.xiaoyuzhoufm.com/episode/ep42abc", "skipClean": True},
    )
    assert submit.status_code == 202
    job_id = submit.json()["jobId"]

    final_state = None
    for _ in range(50):
        poll = authed_client.get(f"/api/v1/podcasts/jobs/{job_id}").json()
        if poll["status"] in {"done", "error"}:
            final_state = poll
            break
        time.sleep(0.05)

    assert final_state is not None
    assert final_state["status"] == "done"
    page_id = final_state["pageId"]

    content = authed_client.get(f"/api/v1/docs/{page_id}/content").json()
    assert content["sourceType"] == "podcast_transcript"
    assert content["docOrigin"] == "xiaoyuzhou"
    assert "核心循环是最重要的锚点" in content["markdownBody"]

    # Resubmitting the same URL returns alreadyExists=True without re-running ASR
    dup = authed_client.post(
        "/api/v1/podcasts/xiaoyuzhou",
        json={"url": "https://www.xiaoyuzhoufm.com/episode/ep42abc", "skipClean": True},
    )
    assert dup.status_code == 202
    dup_body = dup.json()
    assert dup_body["alreadyExists"] is True
    assert dup_body["status"] == "done"
    assert dup_body["pageId"] == page_id

    # Apple Podcasts URL validation & deterministic identity
    apple_url = "https://podcasts.apple.com/cn/podcast/gcores/id948357611?i=1000678901234"
    assert validate_xiaoyuzhou_url(apple_url) == apple_url
    assert _podcast_source_identity(apple_url) == (
        "apple",
        "apple-1000678901234",
        "podcasts/apple/apple-1000678901234.md",
    )


def test_thread_idempotent_by_annotation_id_and_stats_endpoint(authed_client):
    up = authed_client.put(
        "/api/v1/docs/markdown",
        json={
            "source_path": "_AI生成/测试/线程统计.md",
            "title": "线程统计测试",
            "markdown_body": "# 标题\n\n测试正文内容。",
        },
    )
    assert up.status_code == 200
    page_id = up.json()["pageId"]

    # Create thread with annotationId
    t1 = authed_client.post(
        "/api/v1/threads",
        json={
            "pageId": page_id,
            "annotationId": "ann-001",
            "quoteText": "测试正文",
            "question": "第一版问题",
            "needAi": True,
        },
    )
    assert t1.status_code == 201
    t1_id = t1.json()["id"]

    # Re-submitting with the same annotationId reuses and updates the existing thread
    t1_again = authed_client.post(
        "/api/v1/threads",
        json={
            "pageId": page_id,
            "annotationId": "ann-001",
            "quoteText": "测试正文",
            "question": "更新后的问题",
            "needAi": True,
        },
    )
    assert t1_again.status_code == 201
    assert t1_again.json()["id"] == t1_id
    assert t1_again.json()["question"] == "更新后的问题"

    # Add an assistant reply and create a second resolved thread
    rep = authed_client.post(
        f"/api/v1/threads/{t1_id}/replies",
        json={"role": "assistant", "bodyMarkdown": "这是 AI 回复", "modelName": "test-model"},
    )
    assert rep.status_code == 201

    t2 = authed_client.post(
        "/api/v1/threads",
        json={
            "pageId": page_id,
            "annotationId": "ann-002",
            "quoteText": "内容",
            "question": "第二个问题",
            "needAi": True,
        },
    )
    t2_id = t2.json()["id"]
    authed_client.patch(f"/api/v1/threads/{t2_id}", json={"status": "resolved"})

    stats_resp = authed_client.get("/api/v1/threads/stats")
    assert stats_resp.status_code == 200
    page_stats = stats_resp.json()["stats"][page_id]
    assert page_stats == {
        "open": 0,
        "pendingReview": 1,
        "resolved": 1,
        "totalReplies": 1,
        "webHighlights": 0,
        "webNotes": 0,
    }

    pages_resp = authed_client.get("/api/pages")
    assert pages_resp.status_code == 200
    found = next(p for p in pages_resp.json()["pages"] if p["pageId"] == page_id)
    assert found["pendingReviewThreadCount"] == 1
    assert found["resolvedThreadCount"] == 1
    assert found["totalThreadReplyCount"] == 1
    assert found["webHighlightCount"] == 0

    # A web-created highlight has no page annotation; cards count it as a highlight.
    t3 = authed_client.post(
        "/api/v1/threads",
        json={
            "pageId": page_id,
            "quoteText": "测试正文内容",
            "question": "",
            "needAi": False,
        },
    )
    assert t3.status_code == 201
    stats_resp = authed_client.get("/api/v1/threads/stats")
    page_stats = stats_resp.json()["stats"][page_id]
    assert page_stats["webHighlights"] == 1
    assert page_stats["open"] == 0
    pages_resp = authed_client.get("/api/pages")
    found = next(p for p in pages_resp.json()["pages"] if p["pageId"] == page_id)
    assert found["webHighlightCount"] == 1
    assert found["annotationCount"] == 0
    assert found["webNoteCount"] == 0

    # A web thread with a written note also counts as a 批注.
    t4 = authed_client.post(
        "/api/v1/threads",
        json={
            "pageId": page_id,
            "quoteText": "测试正文内容",
            "question": "这是网页端写的想法",
            "needAi": False,
        },
    )
    assert t4.status_code == 201
    stats_resp = authed_client.get("/api/v1/threads/stats")
    page_stats = stats_resp.json()["stats"][page_id]
    assert page_stats["webHighlights"] == 2
    assert page_stats["webNotes"] == 1
    pages_resp = authed_client.get("/api/pages")
    found = next(p for p in pages_resp.json()["pages"] if p["pageId"] == page_id)
    assert found["webHighlightCount"] == 2
    assert found["webNoteCount"] == 1


class _FakeDocCleanService:
    def __init__(self) -> None:
        self.instructions: list[str] = []
        self.versions: list[str] = []

    def record_version(self, user_id, page_id, *, stage, step_label, markdown_body, parent_version_id=""):
        self.versions.append(stage)
        return {"id": f"ver-{len(self.versions)}"}

    def submit_clean_job(self, user_id, page_id, **kwargs):
        self.instructions.append(kwargs.get("instruction", ""))
        return {"jobId": "clean-1"}

    def get_job(self, user_id, job_id):
        return {"status": "done", "stage": "AI 清洗完成（v2）", "error": ""}


def test_podcast_import_reuses_doc_clean_pipeline(authed_client: TestClient) -> None:
    app = authed_client.app  # type: ignore[attr-defined]
    fake = _FakeDocCleanService()
    app.state.podcast_service = PodcastService(
        app.state.settings,
        app.state.docs_v1_service,
        app.state.asr_service,
        app.state.video_clean_service,
        doc_clean_service=fake,
        episode_fetcher=lambda _url: XiaoyuzhouEpisode(
            eid="ep43doc",
            url="https://www.xiaoyuzhoufm.com/episode/ep43doc",
            title="EP43 文档清洗复用",
            podcast_name="测试播客",
            description="测试简介",
            audio_url="https://media.xyzcdn.net/ep43.m4a",
            duration_sec=1800.0,
        ),
        asr_runner=lambda _provider, _audio_url, _stage: [
            {"start": 10.0, "end": 20.0, "text": "第一段测试内容。"},
            {"start": 21.0, "end": 30.0, "text": "第二段测试内容。"},
        ],
    )

    submit = authed_client.post(
        "/api/v1/podcasts/xiaoyuzhou",
        json={
            "url": "https://www.xiaoyuzhoufm.com/episode/ep43doc",
            "deepseekApiKey": "sk-test",
        },
    )
    assert submit.status_code == 202
    job_id = submit.json()["jobId"]

    final_state = None
    for _ in range(50):
        poll = authed_client.get(f"/api/v1/podcasts/jobs/{job_id}").json()
        if poll["status"] in {"done", "error"}:
            final_state = poll
            break
        time.sleep(0.05)

    assert final_state is not None
    assert final_state["status"] == "done"
    assert final_state["cleanUsed"] is True
    assert fake.instructions == [PODCAST_IMPORT_CLEAN_INSTRUCTION]
    assert fake.versions == ["raw_text"]

    content = authed_client.get(f"/api/v1/docs/{final_state['pageId']}/content").json()
    assert "原始逐字稿（未精校）" in content["markdownBody"]

