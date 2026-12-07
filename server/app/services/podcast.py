from __future__ import annotations

import html as html_lib
import json
import re
import threading
import time
import urllib.error
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any, Callable
from urllib.parse import parse_qs, urlparse
import xml.etree.ElementTree as ET

from app.config import Settings
from app.db import connect_sqlite
from app.services.asr import AsrService
from app.services.auth import ServiceError
from app.services.docs_v1 import DocsV1Service, deterministic_markdown_page_id
from app.services.video_clean import VideoCleanService


def _format_timestamp(seconds: float) -> str:
    total = max(0, int(seconds))
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    return f"{h:02d}:{m:02d}:{s:02d}" if h > 0 else f"{m:02d}:{s:02d}"

META_TAG_RE = re.compile(r"<meta\s+[^>]*>", re.IGNORECASE)
ATTR_RE = re.compile(r'([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|\'([^\']*)\')')
NEXT_DATA_RE = re.compile(
    r'<script[^>]*id=["\']__NEXT_DATA__["\'][^>]*>(.*?)</script>',
    re.IGNORECASE | re.DOTALL,
)
XIAOYUZHOU_EID_RE = re.compile(r"/episode/([A-Za-z0-9_-]+)")
GCORES_RADIO_RE = re.compile(r"/radios/(\d+)")
APPLE_SHOW_ID_RE = re.compile(r"/id(\d+)")
APPLE_COUNTRY_RE = re.compile(r"^/([a-z]{2})/podcast/", re.IGNORECASE)

# Hermes podcast-capture + transcript-cleanup formatting specification
HERMES_PODCAST_CLEAN_RULES = """【播客整理成稿规范（严格执行）】
1. 使用 `## 一、章节名（MM:SS–MM:SS）` 做大章（2 小时内 8–12 章），章节名自己提炼。
2. 每章第一行写 `> **本节简介**：` 2–4 句重写导语，说清这节聊了什么与结论是什么（不用列表，不复述原话）。
3. 章内用 `**粗体小标题**` 分段；正文每段以 `**[MM:SS]**` 开头，时间取对应逐字稿块的真实原始时间码且单调递增。
4. 若参考材料中有官方时间轴的名词/作品/人物解释，用 `> **注释｜标题**：内容` 引用块插到对应位置；话题推进类条目融进正文。
5. 正文是忠实整理而非摘要：保留说话人与观点，删口癖与重复，合并碎片句，改正同音错字，英文专名保留拉丁原文，不扩写凑字数。"""

# 播客导入默认复用文档清洗链路（doc_clean），而不是视频整理链路（video_clean）。
# 目标：新导入的播客稿与手动「AI 重新清洗」结果一致——正文不带时间码，章节标题保留起点时间，
# 官方时间轴条目作为章节/参考注释融入正文。
PODCAST_IMPORT_CLEAN_INSTRUCTION = (
    "不要出现正文段落时间序号，只保留章节标题的时间戳；合并零碎段落，不要把一句话拆断。"
    "章节标题统一写成 `## 章节名（MM:SS）`，时间取该章开头对应的真实时间码，章节按时间递增排列，数量控制在 10–14 个。"
    "章内用 `###` 话题小标题分段；官方时间轴中的名词、作品、人物解释统一放进本章末尾的 `> **参考注释**` 引用块，不要为注释单独建标题。"
    "必须忠实保留全部信息与细节，不得压缩或摘要；链接不要展开成长地址，给超链接命名。"
)


@dataclass(frozen=True)
class PodcastTimelineEntry:
    at: float
    title: str
    content: str
    quote_href: str = ""


@dataclass(frozen=True)
class XiaoyuzhouEpisode:
    eid: str
    url: str
    title: str
    podcast_name: str
    description: str
    audio_url: str
    duration_sec: float = 0.0
    published: str = ""
    platform: str = "xiaoyuzhou"  # xiaoyuzhou | gcores
    timelines: tuple[PodcastTimelineEntry, ...] = ()


@dataclass
class PodcastJob:
    job_id: str
    user_id: int
    url: str
    status: str = "queued"  # queued | running | done | error
    phase: str = "queued"   # queued | fetching | asr | cleaning | saving | done | error
    stage: str = "播客任务已排队，等待处理…"
    provider: str = ""
    episode: XiaoyuzhouEpisode | None = None
    asr_cues_count: int = 0
    clean_done_chunks: int = 0
    clean_total_chunks: int = 0
    clean_used: bool = False
    already_exists: bool = False
    page_id: str = ""
    error: str = ""
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "jobId": self.job_id,
            "url": self.url,
            "status": self.status,
            "phase": self.phase,
            "stage": self.stage,
            "provider": self.provider,
            "asrCuesCount": self.asr_cues_count,
            "cleanDoneChunks": self.clean_done_chunks,
            "cleanTotalChunks": self.clean_total_chunks,
            "cleanUsed": self.clean_used,
            "alreadyExists": self.already_exists,
            "createdAt": int(self.created_at),
            "updatedAt": int(self.updated_at),
        }
        if self.episode is not None:
            payload["episode"] = {
                "eid": self.episode.eid,
                "url": self.episode.url,
                "title": self.episode.title,
                "podcastName": self.episode.podcast_name,
                "platform": self.episode.platform,
                "audioUrl": self.episode.audio_url,
                "durationSec": self.episode.duration_sec,
                "published": self.episode.published,
                "timelineCount": len(self.episode.timelines),
            }
        if self.page_id:
            payload["pageId"] = self.page_id
        if self.status == "error" and self.error:
            payload["error"] = self.error
        return payload


def _podcast_source_identity(url: str) -> tuple[str, str, str]:
    """Derive deterministic (platform, eid, source_path) from a validated podcast URL."""
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if host == "gcores.com" or host.endswith(".gcores.com"):
        m = GCORES_RADIO_RE.search(parsed.path)
        radio_id = m.group(1) if m else ""
        eid = f"gcores-{radio_id}"
        return "gcores", eid, f"podcasts/gcores/{eid}.md"
    if host == "podcasts.apple.com":
        ep_id = (parse_qs(parsed.query).get("i") or [""])[0].strip()
        show_m = APPLE_SHOW_ID_RE.search(parsed.path)
        show_id = show_m.group(1) if show_m else ""
        eid = f"apple-{ep_id or show_id}"
        return "apple", eid, f"podcasts/apple/{eid}.md"
    m = XIAOYUZHOU_EID_RE.search(parsed.path)
    eid = m.group(1) if m else ""
    return "xiaoyuzhou", eid, f"podcasts/xiaoyuzhou/{eid}.md"


def validate_xiaoyuzhou_url(url: str) -> str:
    cleaned = url.strip()
    parsed = urlparse(cleaned)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ServiceError(400, "请输入有效的播客单集链接")
    host = (parsed.hostname or "").lower()
    if host == "xiaoyuzhoufm.com" or host.endswith(".xiaoyuzhoufm.com"):
        if not XIAOYUZHOU_EID_RE.search(parsed.path):
            raise ServiceError(400, "未在链接中识别到小宇宙单集 ID（/episode/...）")
        return cleaned
    if host == "gcores.com" or host.endswith(".gcores.com"):
        if not GCORES_RADIO_RE.search(parsed.path):
            raise ServiceError(400, "未在链接中识别到机核播客 ID（/radios/...）")
        return cleaned
    if host == "podcasts.apple.com":
        if not APPLE_SHOW_ID_RE.search(parsed.path):
            raise ServiceError(400, "未在链接中识别到 Apple Podcasts 节目 ID（/id...）")
        ep_id = (parse_qs(parsed.query).get("i") or [""])[0].strip()
        if not ep_id:
            raise ServiceError(400, "请粘贴 Apple Podcasts 的单集链接（需包含 ?i=单集ID 参数）")
        return cleaned
    raise ServiceError(
        400,
        "目前支持小宇宙（xiaoyuzhoufm.com/episode/...）、机核（gcores.com/radios/...）与 Apple Podcasts（podcasts.apple.com/.../id...?i=...）单集链接",
    )


def _extract_meta_map(html_text: str) -> dict[str, str]:
    meta: dict[str, str] = {}
    for match in META_TAG_RE.finditer(html_text):
        attrs: dict[str, str] = {}
        for am in ATTR_RE.finditer(match.group(0)):
            key = am.group(1).lower()
            val = am.group(2) if am.group(2) is not None else (am.group(3) or "")
            attrs[key] = html_lib.unescape(val).strip()
        prop = attrs.get("property") or attrs.get("name") or ""
        content = attrs.get("content") or ""
        if prop and content:
            meta[prop.lower()] = content
    return meta


def parse_xiaoyuzhou_html(html_text: str, page_url: str) -> XiaoyuzhouEpisode:
    eid_match = XIAOYUZHOU_EID_RE.search(page_url)
    eid = eid_match.group(1) if eid_match else uuid.uuid4().hex[:16]
    meta = _extract_meta_map(html_text)

    title = meta.get("og:title") or ""
    description = meta.get("og:description") or meta.get("description") or ""
    audio_url = meta.get("og:audio") or ""
    podcast_name = ""
    duration_sec = 0.0
    published = ""

    next_match = NEXT_DATA_RE.search(html_text)
    if next_match:
        try:
            next_data = json.loads(next_match.group(1))
            ep = (
                next_data.get("props", {})
                .get("pageProps", {})
                .get("episode", {})
            )
            if isinstance(ep, dict):
                if isinstance(ep.get("eid"), str) and ep["eid"]:
                    eid = ep["eid"]
                if isinstance(ep.get("title"), str) and ep["title"].strip():
                    title = ep["title"].strip()
                if isinstance(ep.get("description"), str) and ep["description"].strip():
                    description = ep["description"].strip()
                if isinstance(ep.get("duration"), (int, float)):
                    duration_sec = float(ep["duration"])
                if isinstance(ep.get("pubDate"), str) and ep["pubDate"].strip():
                    published = ep["pubDate"].strip()[:32]
                podcast = ep.get("podcast")
                if isinstance(podcast, dict) and isinstance(podcast.get("title"), str):
                    podcast_name = podcast["title"].strip()
                media = ep.get("media")
                if not audio_url and isinstance(media, dict):
                    src = media.get("source")
                    if isinstance(src, dict) and isinstance(src.get("url"), str):
                        audio_url = src["url"].strip()
                if not audio_url and isinstance(ep.get("enclosure"), dict):
                    enc_url = ep["enclosure"].get("url")
                    if isinstance(enc_url, str):
                        audio_url = enc_url.strip()
        except (ValueError, TypeError, AttributeError):
            pass

    if not audio_url or not audio_url.startswith(("http://", "https://")):
        raise ServiceError(422, "未能从小宇宙单集页面提取到有效音频直链（og:audio / __NEXT_DATA__）")

    return XiaoyuzhouEpisode(
        eid=eid,
        url=page_url,
        title=title or f"小宇宙播客 {eid}",
        podcast_name=podcast_name or "小宇宙播客",
        description=description[:4000],
        audio_url=audio_url,
        duration_sec=duration_sec,
        published=published,
    )


def fetch_gcores_episode(page_url: str, timeout: float = 20.0) -> XiaoyuzhouEpisode:
    m = GCORES_RADIO_RE.search(urlparse(page_url).path)
    if not m:
        raise ServiceError(400, "无法从链接解析机核电台 ID")
    radio_id = m.group(1)
    headers = {
        "User-Agent": "LocalMark-Podcast/1.0",
        "Accept": "application/vnd.api+json",
    }
    try:
        _, _, radio_json = _http_json(
            f"https://www.gcores.com/gapi/v1/radios/{radio_id}?include=media,category",
            headers=headers,
            timeout=timeout,
        )
    except Exception as exc:
        raise ServiceError(502, f"拉取机核单集接口失败：{exc}") from exc

    data = radio_json.get("data") or {}
    attrs = data.get("attributes") or {}
    title = str(attrs.get("title") or f"机核电台 {radio_id}").strip()
    description = str(attrs.get("desc") or attrs.get("excerpt") or "").strip()
    duration_sec = float(attrs.get("duration") or 0)
    published = str(attrs.get("published-at") or "")[:10]

    audio_file = ""
    podcast_name = "机核电台"
    for inc in radio_json.get("included") or []:
        if not isinstance(inc, dict):
            continue
        inc_type = inc.get("type")
        inc_attrs = inc.get("attributes") or {}
        if inc_type == "medias" and isinstance(inc_attrs.get("audio"), str) and inc_attrs["audio"]:
            audio_file = inc_attrs["audio"].strip()
        elif inc_type == "categories" and isinstance(inc_attrs.get("name"), str) and inc_attrs["name"]:
            podcast_name = f"机核 · {inc_attrs['name'].strip()}"

    if not audio_file:
        media_id = (
            (data.get("relationships") or {})
            .get("media", {})
            .get("data", {})
            .get("id")
        )
        if media_id:
            try:
                _, _, media_json = _http_json(
                    f"https://www.gcores.com/gapi/v1/medias/{media_id}",
                    headers=headers,
                    timeout=timeout,
                )
                audio_file = str((media_json.get("data") or {}).get("attributes", {}).get("audio") or "").strip()
            except Exception:
                pass

    if not audio_file:
        raise ServiceError(422, "未能从机核接口获取到音频文件地址")

    audio_url = (
        audio_file
        if audio_file.startswith(("http://", "https://"))
        else f"https://alioss.gcores.com/uploads/audio/{audio_file.lstrip('/')}"
    )

    # Best-effort fetch official timelines (Hermes podcast-capture rule)
    timelines: list[PodcastTimelineEntry] = []
    try:
        _, _, tl_json = _http_json(
            f"https://www.gcores.com/gapi/v1/originals/{radio_id}/media?include=timelines",
            headers=headers,
            timeout=timeout,
        )
        for inc in tl_json.get("included") or []:
            if not isinstance(inc, dict) or inc.get("type") != "timelines":
                continue
            ta = inc.get("attributes") or {}
            t_title = str(ta.get("title") or "").strip()
            t_content = str(ta.get("content") or "").strip()
            if not (t_title or t_content):
                continue
            timelines.append(
                PodcastTimelineEntry(
                    at=float(ta.get("at") or 0),
                    title=t_title,
                    content=t_content,
                    quote_href=str(ta.get("quote-href") or "").strip(),
                )
            )
        timelines.sort(key=lambda x: x.at)
    except Exception:
        pass

    return XiaoyuzhouEpisode(
        eid=f"gcores-{radio_id}",
        url=page_url,
        title=title,
        podcast_name=podcast_name,
        description=description[:4000],
        audio_url=audio_url,
        duration_sec=duration_sec,
        published=published,
        platform="gcores",
        timelines=tuple(timelines),
    )


def fetch_apple_episode(page_url: str, timeout: float = 20.0) -> XiaoyuzhouEpisode:
    parsed = urlparse(page_url)
    show_m = APPLE_SHOW_ID_RE.search(parsed.path)
    ep_id = (parse_qs(parsed.query).get("i") or [""])[0].strip()
    if not show_m or not ep_id:
        raise ServiceError(400, "Apple Podcasts 单集链接格式无效（需要 /id<节目ID>?i=<单集ID>）")
    show_id = show_m.group(1)
    country_m = APPLE_COUNTRY_RE.search(parsed.path)
    country = country_m.group(1).lower() if country_m else "us"

    lookup_url = (
        f"https://itunes.apple.com/lookup?id={show_id}&country={country}&entity=podcastEpisode&limit=200"
    )
    try:
        _, _, lookup_json = _http_json(
            lookup_url,
            headers={"User-Agent": "LocalMark-Podcast/1.0"},
            timeout=timeout,
        )
    except Exception as exc:
        raise ServiceError(502, f"请求 Apple iTunes Lookup 接口失败：{exc}") from exc

    results = lookup_json.get("results") or []
    show_meta: dict[str, Any] = {}
    ep_meta: dict[str, Any] = {}
    for item in results:
        if not isinstance(item, dict):
            continue
        if item.get("wrapperType") == "track" and item.get("kind") == "podcast":
            show_meta = item
        elif str(item.get("trackId") or "") == ep_id:
            ep_meta = item

    podcast_name = str(
        ep_meta.get("collectionName") or show_meta.get("collectionName") or "Apple Podcasts"
    ).strip()
    title = str(ep_meta.get("trackName") or "").strip()
    description = str(ep_meta.get("description") or ep_meta.get("shortDescription") or "").strip()
    audio_url = str(ep_meta.get("episodeUrl") or "").strip()
    duration_sec = float(ep_meta.get("trackTimeMillis") or 0) / 1000.0
    published = str(ep_meta.get("releaseDate") or "")[:10]

    # Fallback: parse RSS feedUrl if episode wasn't in top 200 or lacked episodeUrl
    feed_url = str(show_meta.get("feedUrl") or ep_meta.get("feedUrl") or "").strip()
    if (not audio_url or not title) and feed_url.startswith(("http://", "https://")):
        try:
            req = urllib.request.Request(feed_url, headers={"User-Agent": "LocalMark-Podcast/1.0"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                rss_xml = resp.read()
            root = ET.fromstring(rss_xml)
            for item_el in root.findall(".//item"):
                item_title = (item_el.findtext("title") or "").strip()
                item_guid = (item_el.findtext("guid") or "").strip()
                enc = item_el.find("enclosure")
                enc_url = (enc.attrib.get("url") or "").strip() if enc is not None else ""
                if not enc_url:
                    continue
                if (title and item_title == title) or (ep_id in item_guid):
                    audio_url = audio_url or enc_url
                    title = title or item_title
                    if not description:
                        description = (item_el.findtext("description") or "").strip()
                    break
        except Exception:
            pass

    if not audio_url or not audio_url.startswith(("http://", "https://")):
        raise ServiceError(
            422,
            "未能从 Apple Podcasts 公开接口提取到音频直链（该单集可能为付费订阅专属，受 FairPlay DRM 保护，或不在最近 200 集内）",
        )

    return XiaoyuzhouEpisode(
        eid=f"apple-{ep_id}",
        url=page_url,
        title=title or f"Apple Podcasts {ep_id}",
        podcast_name=podcast_name,
        description=description[:4000],
        audio_url=audio_url,
        duration_sec=duration_sec,
        published=published,
        platform="apple",
    )


def fetch_xiaoyuzhou_episode(page_url: str, timeout: float = 20.0) -> XiaoyuzhouEpisode:
    host = (urlparse(page_url).hostname or "").lower()
    if host == "gcores.com" or host.endswith(".gcores.com"):
        return fetch_gcores_episode(page_url, timeout=timeout)
    if host == "podcasts.apple.com":
        return fetch_apple_episode(page_url, timeout=timeout)
    req = urllib.request.Request(
        page_url,
        headers={
            "User-Agent": (
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
            ),
            "Accept": "text/html,application/xhtml+xml",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
    except Exception as exc:
        raise ServiceError(502, f"拉取小宇宙单集页面失败：{exc}") from exc
    return parse_xiaoyuzhou_html(raw, page_url)


def _http_json(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    payload: dict[str, Any] | None = None,
    timeout: float = 30.0,
) -> tuple[int, dict[str, str], dict[str, Any]]:
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    req_headers = {"Accept": "application/json", **(headers or {})}
    if data is not None:
        req_headers.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body_text = resp.read().decode("utf-8", errors="replace")
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            parsed = json.loads(body_text) if body_text.strip() else {}
            return resp.status, resp_headers, parsed
    except urllib.error.HTTPError as exc:
        err_text = exc.read().decode("utf-8", errors="replace")[:500]
        raise RuntimeError(f"HTTP {exc.code}: {err_text}") from exc


def transcribe_volcengine_auc(
    audio_url: str,
    *,
    app_key: str,
    access_key: str,
    resource_id: str = "volc.bigasr.auc",
    on_stage: Callable[[str], None] | None = None,
    poll_interval: float = 3.0,
    max_wait_sec: float = 900.0,
) -> list[dict[str, Any]]:
    request_id = str(uuid.uuid4())
    base_headers = {
        "X-Api-App-Key": app_key,
        "X-Api-Access-Key": access_key,
        "X-Api-Resource-Id": resource_id,
        "X-Api-Request-Id": request_id,
        "X-Api-Sequence": "-1",
    }
    if on_stage:
        on_stage("正在向火山引擎豆包录音识别 API 提交音频直链…")
    submit_payload = {
        "user": {"uid": "localmark"},
        "audio": {"url": audio_url},
        "request": {
            "model_name": "bigmodel",
            "enable_itn": True,
            "enable_punc": True,
            "enable_speaker_info": True,
            "show_utterances": True,
        },
    }
    _, resp_headers, _ = _http_json(
        "https://openspeech.bytedance.com/api/v3/auc/bigmodel/submit",
        method="POST",
        headers=base_headers,
        payload=submit_payload,
    )
    status_code = resp_headers.get("x-api-status-code", "")
    if status_code and status_code not in {"20000000", "20000001", "20000002"}:
        raise RuntimeError(f"火山引擎 ASR 提交失败（code={status_code}）")

    deadline = time.time() + max_wait_sec
    while time.time() < deadline:
        if on_stage:
            on_stage("火山引擎豆包 ASR 正在转写（含说话人分离）…")
        _, q_headers, q_body = _http_json(
            "https://openspeech.bytedance.com/api/v3/auc/bigmodel/query",
            method="POST",
            headers=base_headers,
            payload={},
        )
        q_code = q_headers.get("x-api-status-code", "")
        if q_code == "20000000":
            utterances = q_body.get("result", {}).get("utterances") or []
            cues: list[dict[str, Any]] = []
            for utt in utterances:
                if not isinstance(utt, dict):
                    continue
                text = str(utt.get("text") or "").strip()
                if not text:
                    continue
                start_ms = float(utt.get("start_time") or 0)
                end_ms = float(utt.get("end_time") or start_ms)
                speaker_id = utt.get("additions", {}).get("speaker") if isinstance(utt.get("additions"), dict) else None
                speaker = f"说话人{speaker_id}" if speaker_id not in (None, "") else ""
                cues.append(
                    {
                        "start": round(start_ms / 1000.0, 2),
                        "end": round(end_ms / 1000.0, 2),
                        "text": f"{speaker}：{text}" if speaker else text,
                        "speaker": speaker,
                    }
                )
            if not cues and isinstance(q_body.get("result", {}).get("text"), str):
                cues.append({"start": 0.0, "end": 0.0, "text": q_body["result"]["text"].strip(), "speaker": ""})
            return cues
        if q_code in {"20000001", "20000002", ""}:
            time.sleep(poll_interval)
            continue
        raise RuntimeError(f"火山引擎 ASR 转写失败（code={q_code}）")
    raise RuntimeError("火山引擎 ASR 转写超时")


def transcribe_dashscope_asr(
    audio_url: str,
    *,
    api_key: str,
    model: str = "paraformer-v2",
    on_stage: Callable[[str], None] | None = None,
    poll_interval: float = 3.0,
    max_wait_sec: float = 900.0,
) -> list[dict[str, Any]]:
    headers = {
        "Authorization": f"Bearer {api_key}",
        "X-DashScope-Async": "enable",
    }
    if on_stage:
        on_stage(f"正在向阿里云百炼 {model} 提交音频直链…")
    _, _, submit_body = _http_json(
        "https://dashscope.aliyuncs.com/api/v1/services/audio/asr/transcription",
        method="POST",
        headers=headers,
        payload={
            "model": model,
            "input": {"file_urls": [audio_url]},
            "parameters": {
                "diarization_enabled": True,
                "language_hints": ["zh", "en"],
            },
        },
    )
    task_id = str(submit_body.get("output", {}).get("task_id") or "")
    if not task_id:
        raise RuntimeError(f"百炼 ASR 未返回 task_id：{submit_body}")

    deadline = time.time() + max_wait_sec
    while time.time() < deadline:
        if on_stage:
            on_stage(f"阿里云百炼 {model} 正在转写（含说话人分离）…")
        _, _, q_body = _http_json(
            f"https://dashscope.aliyuncs.com/api/v1/tasks/{task_id}",
            method="GET",
            headers={"Authorization": f"Bearer {api_key}"},
        )
        out = q_body.get("output", {})
        task_status = str(out.get("task_status") or "").upper()
        if task_status == "SUCCEEDED":
            results = out.get("results") or []
            if not results or not results[0].get("transcription_url"):
                raise RuntimeError("百炼 ASR 未返回 transcription_url")
            _, _, transcript_json = _http_json(str(results[0]["transcription_url"]), method="GET")
            cues: list[dict[str, Any]] = []
            for tr in transcript_json.get("transcripts") or []:
                for sent in tr.get("sentences") or []:
                    text = str(sent.get("text") or "").strip()
                    if not text:
                        continue
                    start_ms = float(sent.get("begin_time") or 0)
                    end_ms = float(sent.get("end_time") or start_ms)
                    spk = sent.get("speaker_id")
                    speaker = f"说话人{int(spk) + 1}" if isinstance(spk, int) else (f"说话人{spk}" if spk not in (None, "") else "")
                    cues.append(
                        {
                            "start": round(start_ms / 1000.0, 2),
                            "end": round(end_ms / 1000.0, 2),
                            "text": f"{speaker}：{text}" if speaker else text,
                            "speaker": speaker,
                        }
                    )
            return cues
        if task_status in {"PENDING", "RUNNING", ""}:
            time.sleep(poll_interval)
            continue
        raise RuntimeError(f"百炼 ASR 转写失败：{out.get('message') or task_status}")
    raise RuntimeError("百炼 ASR 转写超时")


def render_raw_podcast_markdown(
    episode: XiaoyuzhouEpisode, cues: list[dict[str, Any]], provider: str = ""
) -> str:
    duration_str = _format_timestamp(episode.duration_sec) if episode.duration_sec > 0 else "未知"
    lines: list[str] = [
        f"# {episode.title}",
        "",
        f"> **播客节目**：{episode.podcast_name}",
        f"> **原单集链接**：[{episode.url}]({episode.url})",
        f"> **音频直链**：{episode.audio_url}",
        f"> **时长 / 引擎**：{duration_str} · {provider or 'ASR'}（未精校原始逐字稿，存在同音错词请结合音频核对）",
    ]
    if episode.published:
        lines.append(f"> **发布时间**：{episode.published}")

    if episode.timelines:
        lines.extend(["", "## 官方时间轴导览", ""])
        for tl in episode.timelines:
            ts = _format_timestamp(tl.at)
            head = f"**[{ts}] {tl.title}**" if tl.title else f"**[{ts}]**"
            body = f" — {tl.content}" if tl.content else ""
            lines.append(f"- {head}{body}")
            if tl.quote_href and tl.quote_href.startswith(("http://", "https://")):
                lines.append(f"  - {tl.quote_href}")

    lines.extend(["", "## 原始逐字稿（未精校）", ""])
    for cue in cues:
        start = float(cue.get("start") or 0.0)
        ts = _format_timestamp(start)
        sec_int = max(0, int(start))
        text = str(cue.get("text") or "").strip()
        if not text:
            continue
        if episode.platform == "xiaoyuzhou":
            lines.append(f"**[{ts}]({episode.url}#ts={sec_int})** {text}")
        elif episode.platform == "apple":
            sep = "&" if "?" in episode.url else "?"
            lines.append(f"**[{ts}]({episode.url}{sep}t={sec_int})** {text}")
        else:
            lines.append(f"**[{ts}]** {text}")
        lines.append("")
    return "\n".join(lines).strip() + "\n"


class PodcastService:
    def __init__(
        self,
        settings: Settings,
        docs_service: DocsV1Service,
        asr_service: AsrService,
        video_clean_service: VideoCleanService,
        *,
        episode_fetcher: Callable[[str], XiaoyuzhouEpisode] | None = None,
        asr_runner: Callable[[str, str, Callable[[str], None]], list[dict[str, Any]]] | None = None,
        doc_clean_service: Any = None,
    ) -> None:
        self._settings = settings
        self._docs_service = docs_service
        self._asr_service = asr_service
        self._video_clean_service = video_clean_service
        self._doc_clean_service = doc_clean_service
        self._episode_fetcher = episode_fetcher or fetch_xiaoyuzhou_episode
        self._asr_runner = asr_runner
        self._lock = threading.Lock()
        self._jobs: dict[str, PodcastJob] = {}
        # Cap concurrency at 1 so batch podcast jobs don't OOM low-RAM servers
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="localmark-podcast")
        self._mark_interrupted_jobs()

    def _mark_interrupted_jobs(self) -> None:
        try:
            conn = connect_sqlite(self._settings.db_path)
            try:
                conn.execute(
                    """
                    UPDATE podcast_jobs
                    SET status = 'error',
                        phase = 'error',
                        stage = '服务重启导致任务中断',
                        error = '服务重启导致正在执行的任务中断，请点击「重新识别」重试',
                        updated_at = ?
                    WHERE status IN ('queued', 'running')
                    """,
                    (int(time.time()),),
                )
            finally:
                conn.close()
        except Exception:
            pass

    def _persist_job(self, job: PodcastJob) -> None:
        try:
            ep_dict: dict[str, Any] = {}
            if job.episode is not None:
                ep_dict = {
                    "eid": job.episode.eid,
                    "url": job.episode.url,
                    "title": job.episode.title,
                    "podcastName": job.episode.podcast_name,
                    "platform": job.episode.platform,
                    "audioUrl": job.episode.audio_url,
                    "durationSec": job.episode.duration_sec,
                    "published": job.episode.published,
                    "timelineCount": len(job.episode.timelines),
                }
            conn = connect_sqlite(self._settings.db_path)
            try:
                conn.execute(
                    """
                    INSERT INTO podcast_jobs(
                      job_id, user_id, url, status, phase, stage, provider, episode_json,
                      asr_cues_count, clean_done_chunks, clean_total_chunks, clean_used,
                      already_exists, page_id, error, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(job_id) DO UPDATE SET
                      status = excluded.status,
                      phase = excluded.phase,
                      stage = excluded.stage,
                      provider = excluded.provider,
                      episode_json = excluded.episode_json,
                      asr_cues_count = excluded.asr_cues_count,
                      clean_done_chunks = excluded.clean_done_chunks,
                      clean_total_chunks = excluded.clean_total_chunks,
                      clean_used = excluded.clean_used,
                      already_exists = excluded.already_exists,
                      page_id = excluded.page_id,
                      error = excluded.error,
                      updated_at = excluded.updated_at
                    """,
                    (
                        job.job_id,
                        job.user_id,
                        job.url,
                        job.status,
                        job.phase,
                        job.stage,
                        job.provider,
                        json.dumps(ep_dict, ensure_ascii=False),
                        job.asr_cues_count,
                        job.clean_done_chunks,
                        job.clean_total_chunks,
                        1 if job.clean_used else 0,
                        1 if job.already_exists else 0,
                        job.page_id,
                        job.error,
                        int(job.created_at),
                        int(job.updated_at),
                    ),
                )
            finally:
                conn.close()
        except Exception:
            pass

    def _row_to_job_dict(self, row: Any) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "jobId": str(row["job_id"]),
            "url": str(row["url"]),
            "status": str(row["status"]),
            "phase": str(row["phase"]),
            "stage": str(row["stage"]),
            "provider": str(row["provider"]),
            "asrCuesCount": int(row["asr_cues_count"]),
            "cleanDoneChunks": int(row["clean_done_chunks"]),
            "cleanTotalChunks": int(row["clean_total_chunks"]),
            "cleanUsed": bool(int(row["clean_used"])),
            "alreadyExists": bool(int(row["already_exists"])),
            "createdAt": int(row["created_at"]),
            "updatedAt": int(row["updated_at"]),
        }
        try:
            ep = json.loads(row["episode_json"] or "{}")
            if isinstance(ep, dict) and ep:
                payload["episode"] = ep
        except Exception:
            pass
        if row["page_id"]:
            payload["pageId"] = str(row["page_id"])
        if row["status"] == "error" and row["error"]:
            payload["error"] = str(row["error"])
        return payload

    def get_config_summary(self) -> dict[str, Any]:
        return {
            "hasDeepseekKey": bool(self._settings.deepseek_api_key),
            "asrProvider": self._resolve_provider(None),
        }

    def list_jobs(self, user_id: int, limit: int = 100) -> list[dict[str, Any]]:
        try:
            conn = connect_sqlite(self._settings.db_path)
            try:
                rows = conn.execute(
                    """
                    SELECT * FROM podcast_jobs
                    WHERE user_id = ?
                    ORDER BY created_at DESC, updated_at DESC
                    LIMIT ?
                    """,
                    (user_id, limit),
                ).fetchall()
                return [self._row_to_job_dict(r) for r in rows]
            finally:
                conn.close()
        except Exception:
            with self._lock:
                items = [j for j in self._jobs.values() if j.user_id == user_id]
                items.sort(key=lambda x: x.created_at, reverse=True)
                return [j.to_dict() for j in items[:limit]]

    def submit_batch_jobs(
        self,
        user_id: int,
        *,
        urls: list[str],
        category: str = "访谈",
        tags: list[str] | None = None,
        asr_provider: str | None = None,
        deepseek_api_key: str | None = None,
        skip_clean: bool = False,
        force: bool = False,
    ) -> dict[str, Any]:
        seen: set[str] = set()
        jobs: list[dict[str, Any]] = []
        errors: list[dict[str, str]] = []
        for raw in urls:
            cleaned = raw.strip()
            if not cleaned or cleaned in seen:
                continue
            seen.add(cleaned)
            try:
                job_dict = self.submit_xiaoyuzhou_job(
                    user_id,
                    url=cleaned,
                    category=category,
                    tags=tags,
                    asr_provider=asr_provider,
                    deepseek_api_key=deepseek_api_key,
                    skip_clean=skip_clean,
                    force=force,
                )
                jobs.append(job_dict)
            except ServiceError as exc:
                errors.append({"url": cleaned, "error": exc.message})
        return {"jobs": jobs, "errors": errors}

    def _resolve_provider(self, requested: str | None) -> str:
        pref = (requested or self._settings.podcast_asr_provider or "auto").strip().lower()
        if pref in {"volcengine", "dashscope", "local"}:
            return pref
        if self._settings.volcengine_asr_app_key and self._settings.volcengine_asr_access_key:
            return "volcengine"
        if self._settings.dashscope_api_key:
            return "dashscope"
        return "local"

    def submit_xiaoyuzhou_job(
        self,
        user_id: int,
        *,
        url: str,
        category: str = "访谈",
        tags: list[str] | None = None,
        asr_provider: str | None = None,
        deepseek_api_key: str | None = None,
        deepseek_model: str | None = None,
        deepseek_base_url: str | None = None,
        skip_clean: bool = False,
        force: bool = False,
    ) -> dict[str, Any]:
        clean_url = validate_xiaoyuzhou_url(url)
        platform, eid, source_path = _podcast_source_identity(clean_url)
        provider = self._resolve_provider(asr_provider)

        if not force and eid:
            # 1. Reuse active queued/running job for the same episode
            with self._lock:
                for existing_job in self._jobs.values():
                    if existing_job.user_id != user_id or existing_job.status not in {"queued", "running"}:
                        continue
                    ex_plat, ex_eid, _ = _podcast_source_identity(existing_job.url)
                    if ex_plat == platform and ex_eid == eid:
                        return existing_job.to_dict()

            # 2. Check persistent DB to notify user if already transcribed
            expected_page_id = deterministic_markdown_page_id(source_path)
            existing_page = self._docs_service.pages.get_page(user_id, expected_page_id)
            if existing_page is not None:
                job_id = uuid.uuid4().hex[:16]
                ep = XiaoyuzhouEpisode(
                    eid=eid,
                    url=existing_page.url or clean_url,
                    title=existing_page.title or clean_url,
                    podcast_name=(
                        "机核电台"
                        if platform == "gcores"
                        else "Apple Podcasts"
                        if platform == "apple"
                        else "小宇宙播客"
                    ),
                    description="",
                    audio_url=str(existing_page.data.get("audioUrl") or ""),
                    platform=platform,
                )
                dup_job = PodcastJob(
                    job_id=job_id,
                    user_id=user_id,
                    url=clean_url,
                    status="done",
                    phase="done",
                    stage="该播客已经转写并入库，无需重复识别（如需重跑可点「强制重新识别」）",
                    provider=provider,
                    episode=ep,
                    already_exists=True,
                    page_id=existing_page.page_id,
                )
                with self._lock:
                    self._jobs[job_id] = dup_job
                self._persist_job(dup_job)
                return dup_job.to_dict()

        job_id = uuid.uuid4().hex[:16]
        job = PodcastJob(
            job_id=job_id,
            user_id=user_id,
            url=clean_url,
            provider=provider,
        )
        with self._lock:
            self._jobs[job_id] = job
        self._persist_job(job)
        self._executor.submit(
            self._run_job,
            job,
            category=category,
            tags=tags or [],
            deepseek_api_key=(deepseek_api_key or self._settings.deepseek_api_key or "").strip(),
            deepseek_model=(deepseek_model or self._settings.deepseek_model or "deepseek-chat").strip(),
            deepseek_base_url=(
                deepseek_base_url or self._settings.deepseek_base_url or "https://api.deepseek.com"
            ).strip(),
            skip_clean=skip_clean,
        )
        return job.to_dict()

    def get_job(self, user_id: int, job_id: str) -> dict[str, Any]:
        with self._lock:
            job = self._jobs.get(job_id)
            if job is not None and job.user_id == user_id:
                return job.to_dict()
        conn = connect_sqlite(self._settings.db_path)
        try:
            row = conn.execute(
                "SELECT * FROM podcast_jobs WHERE job_id = ? AND user_id = ?",
                (job_id, user_id),
            ).fetchone()
            if row is None:
                raise ServiceError(404, "播客转写任务不存在")
            return self._row_to_job_dict(row)
        finally:
            conn.close()

    def _set_stage(self, job: PodcastJob, stage: str, *, phase: str | None = None) -> None:
        with self._lock:
            if phase is not None:
                job.phase = phase
            job.stage = stage
            job.updated_at = time.time()
        self._persist_job(job)

    def _run_asr(self, provider: str, audio_url: str, on_stage: Callable[[str], None]) -> list[dict[str, Any]]:
        if self._asr_runner is not None:
            return self._asr_runner(provider, audio_url, on_stage)
        if provider == "volcengine":
            if not (self._settings.volcengine_asr_app_key and self._settings.volcengine_asr_access_key):
                raise RuntimeError("未配置火山引擎 ASR 密钥（LOCALMARK_VOLCENGINE_ASR_APP_KEY / ACCESS_KEY）")
            return transcribe_volcengine_auc(
                audio_url,
                app_key=self._settings.volcengine_asr_app_key,
                access_key=self._settings.volcengine_asr_access_key,
                resource_id=self._settings.volcengine_asr_resource_id,
                on_stage=on_stage,
            )
        if provider == "dashscope":
            if not self._settings.dashscope_api_key:
                raise RuntimeError("未配置阿里云百炼密钥（LOCALMARK_DASHSCOPE_API_KEY）")
            return transcribe_dashscope_asr(
                audio_url,
                api_key=self._settings.dashscope_api_key,
                model=self._settings.dashscope_asr_model,
                on_stage=on_stage,
            )
        # Local SenseVoice fallback via existing AsrService
        cues, _ = self._asr_service.transcribe_url(audio_url, on_stage)
        return cues

    def _run_job(
        self,
        job: PodcastJob,
        *,
        category: str,
        tags: list[str],
        deepseek_api_key: str,
        deepseek_model: str,
        deepseek_base_url: str,
        skip_clean: bool,
    ) -> None:
        with self._lock:
            job.status = "running"
            job.phase = "fetching"
            job.stage = "正在解析播客单集页面与音频直链…"
            job.updated_at = time.time()
        try:
            episode = self._episode_fetcher(job.url)
            with self._lock:
                job.episode = episode
                job.phase = "asr"
                job.stage = f"已提取音频直链，正在语音识别（{job.provider}）…"
                job.updated_at = time.time()
            self._persist_job(job)

            cues = self._run_asr(job.provider, episode.audio_url, lambda s: self._set_stage(job, s, phase="asr"))
            if not cues:
                raise RuntimeError("语音转写未返回任何文本内容")

            with self._lock:
                job.asr_cues_count = len(cues)
                job.updated_at = time.time()

            platform_tag = (
                "机核"
                if episode.platform == "gcores"
                else "Apple Podcasts"
                if episode.platform == "apple"
                else "小宇宙"
            )
            raw_markdown = render_raw_podcast_markdown(episode, cues, provider=job.provider)
            markdown_body = ""
            clean_error = ""
            page_result: dict[str, Any] | None = None
            doc_clean = self._doc_clean_service
            use_doc_clean = bool(deepseek_api_key) and not skip_clean and doc_clean is not None

            if use_doc_clean and doc_clean is not None:
                self._set_stage(job, "正在写入原始逐字稿并启动 AI 清洗…", phase="saving")
                page_result = self._docs_service.upsert_markdown(
                    job.user_id,
                    source_path=f"podcasts/{episode.platform}/{episode.eid}.md",
                    title=episode.title,
                    markdown_body=raw_markdown,
                    tags=list(dict.fromkeys([*tags, "播客", platform_tag])),
                    category=category or "访谈",
                    doc_origin=episode.platform,
                    source_type="podcast_transcript",
                    url=episode.url,
                    author=episode.podcast_name,
                    published=episode.published,
                    site=platform_tag,
                    force=True,
                    record_version=False,
                )
                pid = str(page_result["pageId"])
                doc_clean.record_version(
                    job.user_id,
                    pid,
                    stage="raw_text",
                    step_label="语音识别原始逐字稿",
                    markdown_body=raw_markdown,
                )
                try:
                    clean_job = doc_clean.submit_clean_job(
                        job.user_id,
                        pid,
                        instruction=PODCAST_IMPORT_CLEAN_INSTRUCTION,
                        deepseek_api_key=deepseek_api_key,
                        deepseek_model=deepseek_model,
                        deepseek_base_url=deepseek_base_url,
                        step_label="AI 整理成稿",
                    )
                    clean_job_id = str(clean_job["jobId"])
                    chunk_progress_re = re.compile(r"(\d+)\s*/\s*(\d+)")
                    deadline = time.time() + 1800.0
                    while time.time() < deadline:
                        state = doc_clean.get_job(job.user_id, clean_job_id)
                        c_stage = str(state.get("stage") or "").strip()
                        if c_stage:
                            m_prog = chunk_progress_re.search(c_stage)
                            with self._lock:
                                job.phase = "cleaning"
                                job.stage = c_stage
                                if m_prog:
                                    job.clean_done_chunks = int(m_prog.group(1))
                                    job.clean_total_chunks = int(m_prog.group(2))
                                job.updated_at = time.time()
                            self._persist_job(job)
                        if state.get("status") == "done":
                            with self._lock:
                                job.clean_used = True
                                if job.clean_total_chunks > 0:
                                    job.clean_done_chunks = job.clean_total_chunks
                            break
                        if state.get("status") == "error":
                            clean_error = str(state.get("error") or c_stage or "AI 清洗失败")
                            break
                        time.sleep(1.5)
                    else:
                        clean_error = "AI 清洗超时"
                except Exception as exc:
                    clean_error = str(exc) or "AI 清洗失败"
            elif deepseek_api_key and not skip_clean:
                self._set_stage(job, f"语音识别完成（共 {len(cues)} 段），正在启动 DeepSeek 分段整理…", phase="cleaning")
                timeline_hint = ""
                if episode.timelines:
                    tl_lines = [
                        f"- [{_format_timestamp(tl.at)}] {tl.title}: {tl.content[:160]}"
                        for tl in episode.timelines[:80]
                    ]
                    timeline_hint = "\n\n【官方时间轴参考（名词/作品条目请用 > **注释｜标题**：内容 插入）】\n" + "\n".join(tl_lines)
                enriched_desc = f"{episode.description}\n\n{HERMES_PODCAST_CLEAN_RULES}{timeline_hint}".strip()[:8000]
                clean_job = self._video_clean_service.submit_job(
                    user_id=str(job.user_id),
                    video_key=f"{episode.platform}:{episode.eid}",
                    cues=[
                        {
                            "start": float(c.get("start") or 0.0),
                            "end": float(c.get("end") or float(c.get("start") or 0.0)),
                            "text": str(c.get("text") or ""),
                        }
                        for c in cues
                    ],
                    title=episode.title,
                    author=episode.podcast_name,
                    description=enriched_desc,
                    api_key=deepseek_api_key,
                    model=deepseek_model,
                    base_url=deepseek_base_url,
                    force=True,
                )
                clean_job_id = str(clean_job["jobId"])
                chunk_progress_re = re.compile(r"(\d+)\s*/\s*(\d+)")
                deadline = time.time() + 1200.0
                while time.time() < deadline:
                    state = self._video_clean_service.get_job(str(job.user_id), clean_job_id)
                    c_stage = str(state.get("stage") or "").strip()
                    if c_stage:
                        m_prog = chunk_progress_re.search(c_stage)
                        with self._lock:
                            job.phase = "cleaning"
                            job.stage = c_stage
                            if m_prog:
                                job.clean_done_chunks = int(m_prog.group(1))
                                job.clean_total_chunks = int(m_prog.group(2))
                            job.updated_at = time.time()
                        self._persist_job(job)
                    if state["status"] == "done":
                        cleaned_text = str(state.get("markdown") or state.get("cleanedText") or "").strip()
                        if cleaned_text:
                            header = (
                                f"# {episode.title}\n\n"
                                f"> **播客节目**：{episode.podcast_name}\n"
                                f"> **原单集链接**：[{episode.url}]({episode.url})\n"
                                f"> **音频直链**：{episode.audio_url}\n\n"
                            )
                            markdown_body = header + cleaned_text + "\n"
                            with self._lock:
                                job.clean_used = True
                                if job.clean_total_chunks > 0:
                                    job.clean_done_chunks = job.clean_total_chunks
                        break
                    if state["status"] == "error":
                        break
                    time.sleep(1.5)

            if not markdown_body:
                markdown_body = raw_markdown

            self._set_stage(job, "正在写入 LocalMark 统一文档库…", phase="saving")
            if page_result is None:
                result = self._docs_service.upsert_markdown(
                    job.user_id,
                    source_path=f"podcasts/{episode.platform}/{episode.eid}.md",
                    title=episode.title,
                    markdown_body=markdown_body,
                    tags=list(dict.fromkeys([*tags, "播客", platform_tag])),
                    category=category or "访谈",
                    doc_origin=episode.platform,
                    source_type="podcast_transcript",
                    url=episode.url,
                    author=episode.podcast_name,
                    published=episode.published,
                    site=platform_tag,
                    force=True,
                    record_version=False,
                )
                if self._doc_clean_service is not None:
                    pid = str(result["pageId"])
                    raw_ver = self._doc_clean_service.record_version(
                        job.user_id,
                        pid,
                        stage="raw_text",
                        step_label="语音识别原始逐字稿",
                        markdown_body=raw_markdown,
                    )
                    if job.clean_used:
                        self._doc_clean_service.record_version(
                            job.user_id,
                            pid,
                            stage="cleaned",
                            step_label="AI 整理成稿",
                            markdown_body=markdown_body,
                            parent_version_id=raw_ver["id"],
                        )
            else:
                result = page_result
            with self._lock:
                job.page_id = str(result["pageId"])
                job.status = "done"
                job.phase = "done"
                if job.clean_used:
                    job.stage = "AI 精整与入库完成"
                elif clean_error:
                    job.stage = f"语音转写完成，AI 整理失败：{clean_error[:120]}"
                else:
                    job.stage = "语音转写与入库完成（未精校逐字稿）"
                job.updated_at = time.time()
            self._persist_job(job)
        except Exception as exc:
            with self._lock:
                job.status = "error"
                job.phase = "error"
                job.error = str(exc)
                job.stage = "播客处理失败"
                job.updated_at = time.time()
            self._persist_job(job)
