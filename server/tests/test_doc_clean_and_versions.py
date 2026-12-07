from __future__ import annotations

import json
import time

import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def authed_client(app, users) -> TestClient:
    c = TestClient(app)
    resp = c.post(
        "/api/auth/login",
        json={"email": "alice@example.com", "password": "alice-secret-123", "client_type": "web"},
    )
    assert resp.status_code == 200
    return c


def _wait_for_job(client: TestClient, job_id: str, timeout: float = 5.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        r = client.get(f"/api/v1/docs/clean-jobs/{job_id}")
        assert r.status_code == 200
        data = r.json()
        if data["status"] in {"done", "error"}:
            return data
        time.sleep(0.05)
    raise AssertionError(f"clean job {job_id} timed out")


def test_version_archive_and_clean_without_marks(authed_client: TestClient) -> None:
    client = authed_client

    raw_md = "# 测试播客\n\n> **说明**：未精校原始逐字稿\n\n嗯那个今天我们聊一下原型的定义，就是说原型到底是什么。"
    up = client.put(
        "/api/v1/docs/markdown",
        json={
            "source_path": "podcasts/gcores/test1.md",
            "title": "原型是什么",
            "markdown_body": raw_md,
            "source_type": "podcast_transcript",
            "doc_origin": "gcores",
        },
    )
    assert up.status_code == 200
    page_id = up.json()["pageId"]

    calls: list[dict] = []

    def fake_caller(**kwargs: object) -> str:
        calls.append(dict(kwargs))
        return "## 01. 什么是原型（00:00）\n\n今天我们讨论原型的定义，以及原型在游戏设计中的核心作用。"

    client.app.state.doc_clean_service._caller = fake_caller  # noqa: SLF001

    vers0 = client.get(f"/api/v1/docs/{page_id}/versions")
    assert vers0.status_code == 200
    assert len(vers0.json()["versions"]) == 1
    v1_id = vers0.json()["versions"][0]["id"]
    assert vers0.json()["versions"][0]["stage"] == "raw_text"

    start = client.post(
        f"/api/v1/docs/{page_id}/clean",
        json={"instruction": "去掉口水话并只保留章节时间戳"},
    )
    assert start.status_code == 202
    job = _wait_for_job(client, start.json()["jobId"])
    assert job["status"] == "done"
    assert job["marksTotal"] == 0
    assert job["retryCount"] == 0
    # Only 1 LLM call (no mark alignment call when there are no marks)
    assert len(calls) == 1
    assert "去掉口水话并只保留章节时间戳" in calls[0]["user_prompt"]

    vers1 = client.get(f"/api/v1/docs/{page_id}/versions").json()
    assert len(vers1["versions"]) == 2
    v2 = vers1["versions"][1]
    assert v2["parentVersionId"] == v1_id
    assert v2["stage"] == "cleaned"
    assert v2["instruction"] == "去掉口水话并只保留章节时间戳"
    assert v2["isCurrent"] is True


def test_clean_with_marks_verifies_and_retries_and_version_switch(authed_client: TestClient) -> None:
    client = authed_client

    raw_md = (
        "# 极乐迪斯科\n\n"
        "第一段：嗯那个极乐迪斯科的美术风格深受油画笔触影响，带来了非常独特的颓废美学。\n\n"
        "第二段：就是说技能系统把主角的内心声音变成了二十四个会互相争吵的人格。"
    )
    up = client.put(
        "/api/v1/docs/markdown",
        json={
            "source_path": "podcasts/gcores/disco.md",
            "title": "探寻极乐迪斯科",
            "markdown_body": raw_md,
            "source_type": "podcast_transcript",
            "doc_origin": "gcores",
        },
    )
    assert up.status_code == 200
    page_id = up.json()["pageId"]

    t1 = client.post(
        "/api/v1/threads",
        json={
            "pageId": page_id,
            "quoteText": "极乐迪斯科的美术风格深受油画笔触影响，带来了非常独特的颓废美学",
            "question": "这个美术风格具体参考了谁？",
            "needAi": True,
        },
    ).json()
    t2 = client.post(
        "/api/v1/threads",
        json={
            "pageId": page_id,
            "quoteText": "技能系统把主角的内心声音变成了二十四个会互相争吵的人格",
            "question": "二十四个技能分哪几类？",
            "needAi": True,
        },
    ).json()

    cleaned_md = (
        "## 01. 美术与叙事\n\n"
        "《极乐迪斯科》的美术风格深受油画笔触启发，营造出极具辨识度的颓废美学氛围。\n\n"
        "其技能系统将主角的内心独白拆解为二十四个彼此争论的人格声音。"
    )

    align_attempt = {"count": 0}

    def fake_caller(**kwargs: object) -> str:
        sys_prompt = str(kwargs.get("system_prompt") or "")
        if "文本对齐助手" in sys_prompt:
            align_attempt["count"] += 1
            if align_attempt["count"] == 1:
                # First attempt intentionally fails: returns a non-existent quote for t2
                return json.dumps(
                    {
                        "mappings": [
                            {
                                "id": t1["id"],
                                "new_quote": "《极乐迪斯科》的美术风格深受油画笔触启发，营造出极具辨识度的颓废美学氛围",
                            },
                            {
                                "id": t2["id"],
                                "new_quote": "这段文字根本不在清洗后的正文中",
                            },
                        ]
                    },
                    ensure_ascii=False,
                )
            # Second attempt succeeds with exact substring from cleaned_md
            return json.dumps(
                {
                    "mappings": [
                        {
                            "id": t2["id"],
                            "new_quote": "技能系统将主角的内心独白拆解为二十四个彼此争论的人格声音",
                        }
                    ]
                },
                ensure_ascii=False,
            )
        return cleaned_md

    client.app.state.doc_clean_service._caller = fake_caller  # noqa: SLF001

    start = client.post(
        f"/api/v1/docs/{page_id}/clean",
        json={"instruction": "整理为正式文章"},
    )
    assert start.status_code == 202
    job = _wait_for_job(client, start.json()["jobId"])
    assert job["status"] == "done"
    assert job["marksTotal"] == 2
    assert job["marksMatched"] == 2
    assert job["retryCount"] == 1
    assert align_attempt["count"] == 2

    # Verify threads were updated to new quotes
    threads_after = client.get(f"/api/v1/threads?page_id={page_id}").json()["threads"]
    by_id = {t["id"]: t["quoteText"] for t in threads_after}
    assert by_id[t1["id"]] == "《极乐迪斯科》的美术风格深受油画笔触启发，营造出极具辨识度的颓废美学氛围"
    assert by_id[t2["id"]] == "技能系统将主角的内心独白拆解为二十四个彼此争论的人格声音"

    # Verify switching back to v1 restores v1 markdown
    versions = client.get(f"/api/v1/docs/{page_id}/versions").json()["versions"]
    assert len(versions) == 2
    v1_id = versions[0]["id"]
    v1_detail = client.get(f"/api/v1/docs/{page_id}/versions/{v1_id}").json()
    assert "嗯那个极乐迪斯科" in v1_detail["markdownBody"]

    act = client.post(f"/api/v1/docs/{page_id}/versions/{v1_id}/activate")
    assert act.status_code == 200
    assert act.json()["currentVersionId"] == v1_id
    content_now = client.get(f"/api/v1/docs/{page_id}/content").json()
    assert "嗯那个极乐迪斯科" in content_now["markdownBody"]


def test_long_podcast_blueprint_pipeline_and_postprocess(authed_client: TestClient) -> None:
    from app.services.doc_clean import (
        DEFAULT_CLEAN_MAX_TOKENS,
        DOC_BLUEPRINT_SYSTEM_PROMPT,
        DOC_CLEAN_SYSTEM_PROMPT,
        SHORT_DOC_MAX_CHARS,
    )

    client = authed_client

    # Build a long podcast transcript (> SHORT_DOC_MAX_CHARS) with official timeline + raw transcript
    timeline = (
        "## 官方时间轴导览\n\n"
        "- **[00:10] 开场朗诵** — 朗诵 R.S. 托马斯的诗歌《反思》。\n"
        "- **[12:30] 爱沙尼亚背景** — 介绍塔林与 ZA/UM 工作室的起源。\n"
        "- **[28:00] 文学与科幻** — 探讨时代错置与柴纳·米耶维《城与城》。\n"
    )
    seg1 = "\n\n".join(
        f"**[00:{i:02d}]** 第一段开场朗诵内容，探讨极乐迪斯科的诞生背景与诗歌意象。" * 4
        for i in range(10, 45)
    )
    seg2 = "\n\n".join(
        f"**[12:{i:02d}]** 第二段爱沙尼亚文化背景，聊到艺术社团与地缘认同矛盾。" * 4
        for i in range(10, 45)
    )
    seg3 = "\n\n".join(
        f"**[28:{i:02d}]** 第三段文学与科幻启发，讨论时代错置和《城与城》的影响。" * 4
        for i in range(10, 45)
    )
    raw_md = (
        "# 探寻《极乐迪斯科》的创作源流\n\n"
        "> **播客节目**：机核 · GADIO\n"
        "> **说明**：未精校原始逐字稿\n\n"
        f"{timeline}\n\n"
        "## 原始逐字稿（未精校）\n\n"
        f"{seg1}\n\n{seg2}\n\n{seg3}\n"
    )
    assert len(raw_md) > SHORT_DOC_MAX_CHARS

    up = client.put(
        "/api/v1/docs/markdown",
        json={
            "source_path": "podcasts/gcores/disco-long.md",
            "title": "探寻《极乐迪斯科》的创作源流",
            "markdown_body": raw_md,
            "source_type": "podcast_transcript",
            "doc_origin": "gcores",
        },
    )
    assert up.status_code == 200
    page_id = up.json()["pageId"]

    calls: list[dict] = []

    def fake_caller(**kwargs: object) -> str:
        calls.append(dict(kwargs))
        sys_prompt = str(kwargs.get("system_prompt") or "")
        user_prompt = str(kwargs.get("user_prompt") or "")
        if sys_prompt == DOC_BLUEPRINT_SYSTEM_PROMPT:
            # Blueprint call must see BOTH the official timeline and numbered blocks
            assert "官方时间轴导览" in user_prompt
            assert "[B001]" in user_prompt
            return json.dumps(
                {
                    "include_timestamps": False,
                    "style_rules": ["全篇不保留时间戳", "以官方时间轴条目作为二级小节"],
                    "terminology": [{"wrong": "za", "correct": "ZA/UM"}],
                    "chapters": [
                        {
                            "title": "开场与诗歌缘起",
                            "start_block": 1,
                            "end_block": 8,
                            "subsections": ["开场朗诵"],
                            "reference_notes": "融入 R.S. 托马斯诗歌背景",
                        },
                        {
                            "title": "爱沙尼亚与 ZA/UM",
                            "start_block": 9,
                            "end_block": 16,
                            "subsections": ["爱沙尼亚背景"],
                            "reference_notes": "介绍塔林起源",
                        },
                        {
                            "title": "文学与科幻源流",
                            "start_block": 17,
                            "end_block": 999,
                            "subsections": ["文学与科幻"],
                            "reference_notes": "突出时代错置",
                        },
                    ],
                },
                ensure_ascii=False,
            )
        assert sys_prompt == DOC_CLEAN_SYSTEM_PROMPT
        assert kwargs.get("max_tokens") == DEFAULT_CLEAN_MAX_TOKENS
        assert "全篇统一蓝图" in user_prompt
        if "《开场与诗歌缘起》" in user_prompt:
            assert "开场朗诵" in user_prompt
            # Intentionally include a stray timestamp + duplicate heading to test postprocess
            return (
                "## 开场与诗歌缘起（00:10）\n\n"
                "### 开场朗诵\n\n"
                "### 开场朗诵\n\n"
                "**[00:10]** " + ("开场朗诵了托马斯的诗歌《反思》，引出极乐迪斯科的创作源流。" * 40)
            )
        if "《爱沙尼亚与 ZA/UM》" in user_prompt:
            assert "爱沙尼亚背景" in user_prompt
            return "## 爱沙尼亚与 ZA/UM\n\n### 爱沙尼亚背景\n\n" + (
                "ZA/UM 起源于爱沙尼亚塔林，更像一个艺术社团而非传统游戏公司。" * 40
            )
        return "## 文学与科幻源流\n\n### 文学与科幻\n\n" + (
            "时代错置与《城与城》为极乐迪斯科提供了独特叙事张力。" * 40
        )

    client.app.state.doc_clean_service._caller = fake_caller  # noqa: SLF001

    start = client.post(
        f"/api/v1/docs/{page_id}/clean",
        json={"instruction": "不要时间戳，以官方时间轴做小节标题"},
    )
    assert start.status_code == 202
    job = _wait_for_job(client, start.json()["jobId"])
    assert job["status"] == "done"
    # 1 blueprint call + >=3 chapter calls
    assert len(calls) >= 4
    assert calls[0]["system_prompt"] == DOC_BLUEPRINT_SYSTEM_PROMPT

    content = client.get(f"/api/v1/docs/{page_id}/content").json()["markdownBody"]
    assert "# 探寻《极乐迪斯科》的创作源流" in content
    assert "未精校" not in content
    assert "（00:10）" not in content
    assert "**[00:10]**" not in content
    assert content.count("### 开场朗诵") == 1
    assert "## 爱沙尼亚与 ZA/UM" in content
    assert "## 文学与科幻源流" in content


def test_video_clean_chapter_chunking_and_short_fast_path() -> None:
    from app.services.video_clean import PREPASS_MAX_CHARS, chunk_cues_by_chapters

    assert PREPASS_MAX_CHARS >= 60000

    # Short video without chapters stays single-shot (1 chunk) even when > 240s
    short_cues = [
        {"start": float(i * 30), "end": float(i * 30 + 28), "text": f"短视频第 {i} 句内容"}
        for i in range(20)  # 10 minutes total
    ]
    assert len(chunk_cues_by_chapters(short_cues, [])) == 1

    # Long video with blueprint chapters splits along exact chapter timestamps (not fixed 240s)
    long_cues = [
        {"start": float(i * 60), "end": float(i * 60 + 55), "text": f"长视频第 {i} 分钟内容" * 10}
        for i in range(30)  # 30 minutes
    ]
    chapters = [
        {"time": "0:00", "title": "第一章"},
        {"time": "10:00", "title": "第二章"},
        {"time": "22:00", "title": "第三章"},
    ]
    chunks = chunk_cues_by_chapters(long_cues, chapters)
    assert len(chunks) == 3
    assert chunks[0][0]["start"] == 0.0
    assert chunks[1][0]["start"] == 600.0
    assert chunks[2][0]["start"] == 1320.0
