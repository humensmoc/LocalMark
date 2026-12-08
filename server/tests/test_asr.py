from __future__ import annotations

import time
from fastapi.testclient import TestClient

from app.services.asr import AsrService
from tests.conftest import auth_headers, login_extension


def test_asr_job_lifecycle_and_user_isolation(client: TestClient, users):
    token = login_extension(client, "alice@example.com", "alice-secret-123")
    headers = auth_headers(token)

    def fake_runner(url: str, on_stage):
        on_stage("正在模拟下载音频…")
        on_stage("正在模拟 SenseVoice 识别…")
        return (
            [
                {"start": 0.0, "end": 4.5, "text": "第一句识别字幕"},
                {"start": 4.5, "end": 9.2, "text": "第二句识别字幕"},
            ],
            9.2,
        )

    client.app.state.asr_service = AsrService(client.app.state.settings, runner=fake_runner)

    # Reject localhost SSRF
    bad = client.post(
        "/api/asr/jobs",
        json={"url": "http://127.0.0.1:8000/secret", "videoKey": "test:1"},
        headers=headers,
    )
    assert bad.status_code == 400

    # Submit valid job
    created = client.post(
        "/api/asr/jobs",
        json={"url": "https://www.bilibili.com/video/BV1BJyDzqEdX/", "videoKey": "bilibili:BV1BJyDzqEdX:1"},
        headers=headers,
    )
    assert created.status_code == 202
    job_id = created.json()["jobId"]

    # Poll until done
    final = None
    for _ in range(30):
        resp = client.get(f"/api/asr/jobs/{job_id}", headers=headers)
        assert resp.status_code == 200
        data = resp.json()
        if data["status"] == "done":
            final = data
            break
        time.sleep(0.05)

    assert final is not None
    assert len(final["cues"]) == 2
    assert final["cues"][0]["text"] == "第一句识别字幕"
    assert final["durationSec"] == 9.2

    # Unauthenticated access is rejected
    unauth = client.get(f"/api/asr/jobs/{job_id}")
    assert unauth.status_code == 401

    # Another user cannot read Alice's ASR job
    bob_token = login_extension(client, "bob@example.com", "bob-secret-456")
    other = client.get(f"/api/asr/jobs/{job_id}", headers=auth_headers(bob_token))
    assert other.status_code == 404


def test_clean_job_lifecycle_and_surrogate_sanitization(client: TestClient, users):
    from app.services.video_clean import (
        CHUNK_SYSTEM_PROMPT,
        PREPASS_SYSTEM_PROMPT,
        SUMMARY_SYSTEM_PROMPT,
        VideoCleanService,
        sanitize_text,
    )

    token = login_extension(client, "alice@example.com", "alice-secret-123")
    headers = auth_headers(token)

    assert sanitize_text("abc\ud83ddef") == "abcdef"

    captured_calls: list[tuple[str, str]] = []

    def fake_caller(
        base_url: str,
        api_key: str,
        model: str,
        user_prompt: str,
        system_prompt: str = "",
    ) -> str:
        captured_calls.append((system_prompt, user_prompt))
        if system_prompt == PREPASS_SYSTEM_PROMPT:
            return (
                '{"speakers":["主讲人"],'
                '"pronoun_style":"统一使用「你」，正式口述文章语体",'
                '"terminology":[{"wrong":"A证架构","correct":"Agent 架构"}],'
                '"chapters":[{"time":"0:00","title":"开场"},{"time":"4:10","title":"第二部分"}]}'
            )
        if system_prompt == SUMMARY_SYSTEM_PROMPT:
            return (
                "## 摘要\n\n全篇摘要测试。\n\n"
                "## 关键词\n\nAgent 架构、Claude Code\n\n"
                "## 章节目录\n\n- 0:00  01. 开场\n- 4:10  02. 第二部分\n\n"
                "## 核心观点\n\n- **核心结论**：展开说明。\n\n"
                "## 整理说明\n\n已修正 A证架构 → Agent 架构。"
            )
        if "第 1 / 2" in user_prompt:
            return "### 01. 开场（0:00）\n\n[00:00] 第一段整理完成。\n\n[00:24] 第二段结尾内容。"
        return "### 02. 第二部分（4:10）\n\n[04:10] 第三段整理完成。"

    client.app.state.video_clean_service = VideoCleanService(caller=fake_caller)

    created = client.post(
        "/api/asr/clean-jobs",
        json={
            "videoKey": "bilibili:BV1Py1uzPECY:1",
            "title": "Orca Bot",
            "author": "云八云",
            "description": "简介测试",
            "cues": [
                {"start": 0.0, "end": 10.0, "text": "第一句 A证架构"},
                {"start": 24.0, "end": 35.0, "text": "第二句"},
                {"start": 250.0, "end": 265.0, "text": "第三句"},
            ],
            "deepseekApiKey": "sk-test-1234",
            "deepseekModel": "deepseek-chat",
        },
        headers=headers,
    )
    assert created.status_code == 202
    job_id = created.json()["jobId"]

    final = None
    for _ in range(30):
        resp = client.get(f"/api/asr/clean-jobs/{job_id}", headers=headers)
        assert resp.status_code == 200
        data = resp.json()
        if data["status"] == "done":
            final = data
            break
        time.sleep(0.05)

    assert final is not None
    assert "## 摘要" in final["markdown"]
    assert "## 核心观点" in final["markdown"]
    assert "## 正文" in final["markdown"]
    assert "### 01. 开场（0:00）" in final["markdown"]
    assert "[0:00] 第一段整理完成。" in final["markdown"]
    assert "[4:10] 第三段整理完成。" in final["markdown"]
    assert final["wordCount"] > 0
    # 1 prepass + 2 chunks + 1 summary = 4 calls
    assert len(captured_calls) == 4
    assert captured_calls[0][0] == PREPASS_SYSTEM_PROMPT
    assert captured_calls[1][0] == CHUNK_SYSTEM_PROMPT
    assert "A证架构 → Agent 架构" in captured_calls[1][1]
    assert captured_calls[2][0] == CHUNK_SYSTEM_PROMPT
    assert "第二段结尾内容。" in captured_calls[2][1]
    assert captured_calls[3][0] == SUMMARY_SYSTEM_PROMPT


def test_asr_chunked_upload_and_isolation(client: TestClient, users):
    from pathlib import Path

    token = login_extension(client, "alice@example.com", "alice-secret-123")
    headers = auth_headers(token)
    bob_token = login_extension(client, "bob@example.com", "bob-secret-456")
    bob_headers = auth_headers(bob_token)

    seen_bytes: list[bytes] = []

    def fake_runner(url: str, on_stage):
        assert url.startswith("upload://")
        audio_path = Path(url[len("upload://") :])
        seen_bytes.append(audio_path.read_bytes())
        on_stage("正在识别已上传音频…")
        return ([{"start": 0.0, "end": 5.0, "text": "完整充电视频字幕"}], 7936.0)

    client.app.state.asr_service = AsrService(client.app.state.settings, runner=fake_runner)

    # 1. Create upload session for 2 chunks
    init = client.post(
        "/api/asr/uploads",
        json={"videoKey": "bilibili:BV1RDazzYEP9:1", "totalChunks": 2, "filename": "audio.m4s"},
        headers=headers,
    )
    assert init.status_code == 201
    upload_id = init.json()["uploadId"]

    # 2. Bob cannot upload to Alice's session
    other = client.put(
        f"/api/asr/uploads/{upload_id}/chunks/0",
        content=b"forbidden",
        headers={**bob_headers, "Content-Type": "application/octet-stream"},
    )
    assert other.status_code == 404

    # 3. Upload chunk 0, commit early should fail with 400
    c0 = client.put(
        f"/api/asr/uploads/{upload_id}/chunks/0",
        content=b"HELLO-",
        headers={**headers, "Content-Type": "application/octet-stream"},
    )
    assert c0.status_code == 200
    assert c0.json()["receivedCount"] == 1

    early = client.post(f"/api/asr/uploads/{upload_id}/commit", headers=headers)
    assert early.status_code == 400

    # 4. Upload chunk 1 and commit
    c1 = client.put(
        f"/api/asr/uploads/{upload_id}/chunks/1",
        content=b"AUDIO!",
        headers={**headers, "Content-Type": "application/octet-stream"},
    )
    assert c1.status_code == 200
    assert c1.json()["receivedCount"] == 2

    committed = client.post(f"/api/asr/uploads/{upload_id}/commit", headers=headers)
    assert committed.status_code == 202
    job_id = committed.json()["jobId"]

    final = None
    for _ in range(30):
        resp = client.get(f"/api/asr/jobs/{job_id}", headers=headers)
        assert resp.status_code == 200
        data = resp.json()
        if data["status"] == "done":
            final = data
            break
        time.sleep(0.05)

    assert final is not None
    assert final["cues"][0]["text"] == "完整充电视频字幕"
    assert final["durationSec"] == 7936.0
    assert seen_bytes == [b"HELLO-AUDIO!"]
