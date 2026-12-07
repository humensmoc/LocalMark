from __future__ import annotations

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

from app.services.auth import ServiceError

PREPASS_SYSTEM_PROMPT = """你是一位资深的中文视频文字稿主编。
你将收到一份视频原始字幕（可能来自自动语音识别或外文字幕）。在正式分段整理正文之前，请先做一次全局通读，输出全篇统一规范，确保后续分块整理时专有名词、说话人、人称与语体前后完全一致。

请严格输出如下 JSON（不要包含代码块围栏或额外说明）：
{
  "speakers": ["如为单人主讲写 [\"主讲人\"]；如为多人访谈，列出所有说话人及角色，例如 \"主持人（小俊）\"、\"嘉宾（邓煜）\""],
  "pronoun_style": "全篇统一的人称与语体规范，例如：统一使用自然克制的「你」，正式口述文章语体，避免机翻腔与过度书面化",
  "terminology": [
    {"wrong": "原始字幕中的常见误识别或外文词（如 A证架构、cloud code）", "correct": "全篇统一写法（如 Agent 架构、Claude Code）"}
  ],
  "chapters": [
    {"time": "MM:SS（必须取自字幕真实时间戳）", "title": "简短中文话题章节名（不含编号）"}
  ]
}

要求：
1. terminology 列出 5–25 个全篇最关键的专有名词、产品名、人名、技术术语及纠偏对照；英文专业术语保留通用英文原文（如 Agent、API、Prompt、Claude Code），其余非中文概念给出全篇统一的中文译法。
2. chapters 按话题切换规划 3–15 个章节（短视频可 2–5 个），时间戳必须严格来自输入字幕。
3. 只输出合法 JSON。"""

CHUNK_SYSTEM_PROMPT = """你是一位专业的中文视频文字稿编辑，负责将原始口播/访谈字幕整理为自然、流畅、可直接精读的「正式中文文字稿」。

必须严格遵守以下规则：
1. **统一输出纯简体中文**：无论原始字幕是中文、英文、日文还是中英混杂，整理后一律输出自然流畅的简体中文（仅保留业内通用的专业英文术语/产品名原文，如 Agent、API、Prompt、Claude Code、Steam 等，不输出双语对照段落）。
2. **彻底去除口语赘词与单个词重复**：
   - 删除无实质语义的口头禅、填充词和连接词，包括但不限于：「嗯、啊、呃、哦、那个、这个、就是、就是说、然后、其实、怎么说呢、对吧、你知道、等于说、可以说是、you know、like、um、uh、kind of、sort of」；
   - 合并口吃与单个词/短语的连续重复（如「我我我觉得」「那个那个」「对对对」「I I think」）；
   - 保留有真实限定、态度、转折或不确定性的表达（如「我不完全确定」「这只是我的推测」「某种程度上」），不擅自篡改原意。
3. **彻底消除「机翻腔 / 翻译腔」**：
   - 不要逐词直译或照搬英文长从句骨架；先抓清句子主干（谁、做什么、为什么、有什么限制），把过长句拆分为 2–3 句自然中文；
   - 将英语后置定语、插入语提前或拆成独立句，省略中文里多余的重复主语和代词；
   - 避免「检查很多方框」「内容创建者」「保留率」等直译腔，用中文母语者自然且准确的表达重写；
   - 成品读起来应像**真人编辑过的正式口述文章或采访稿**，而不是字幕拼接。
4. **忠实保留全部信息与细节**：这是完整文字版，不是摘要！保留所有观点、案例、数字、因果与转折，不要压缩或跳段。
5. **严格遵守全篇一致性规范**：严格套用用户消息中给出的「术语纠偏表」「说话人清单」「人称与语体规范」和「章节大纲」，确保与前文承接自然、译名和称呼完全一致。
6. **格式与时间戳**：
   - 按自然段（每段约 20–35 秒口播、约 100–240 字）组织正文；
   - **每个自然段段首必须以 `[MM:SS]` 开头**，且时间戳必须**严格从本段输入字幕实际出现的时间戳里选取**（取该段第一句起始时间），保持单调递增，严禁编造时间；段落内部不再插时间戳；
   - 如本段跨越章节大纲中的话题起点，在该段落前加一行 `### 01. 章节标题（MM:SS）`（按大纲编号顺延，绝不把标题插在半句话中间）；
   - 若为多人访谈，仅在说话人切换时单独一行标注 `**姓名（角色）**`，单人主讲无需标注说话人；
   - 如提供了「上一段结尾衔接参考」，仅用于保持语境和代词连贯，**绝对不要重复输出上一段内容**。
7. 只输出整理后的 Markdown 正文，不要输出开场白、解释或代码块围栏。"""

SUMMARY_SYSTEM_PROMPT = """你是一位资深的中文视频文字稿主编。
下面是一篇已经整理完成的视频完整中文文字稿正文，以及整理过程中使用的术语纠偏信息。
请你基于全篇内容，生成与文章完全匹配的标准头部结构，严格按以下五个二级标题依次输出（不要输出正文，不要输出代码块围栏或开场白）：

## 摘要

（1 段 180–350 字的全篇全景概括，覆盖背景、核心脉络、关键案例与结论，语言凝练自然。）

## 关键词

（8–16 个核心专名、人物、产品或概念，用中文顿号「、」分隔，单行输出。）

## 章节目录

（严格依据正文中实际出现的 `### 编号. 标题（MM:SS）` 章节逐条列出，每行格式为 `- MM:SS  01. 章节标题`；若正文无显式章节，则根据正文 `[MM:SS]` 提炼 3–8 个主要话题节点。）

## 核心观点

（3–7 条高信息密度要点，每条格式为 `- **加粗核心结论**：1–2 句具体展开。`）

## 整理说明

（1 段简洁说明：注明底稿来源、是否由外文译中、已去除口语赘词与重复并校对专有名词，列举 3–8 个本次实际修正的关键专名对照如「原错词 → 正确写法」，并说明章节与导览由整理流程生成。）"""


def sanitize_text(value: str) -> str:
    """Strip lone UTF-16 surrogates and NUL/control characters that break JSON parsers."""
    cleaned = re.sub(r"[\ud800-\udfff\x00-\x08\x0b\x0c\x0e-\x1f]", "", value or "")
    return cleaned.encode("utf-8", errors="ignore").decode("utf-8", errors="ignore")


def format_ts(seconds: float) -> str:
    t = max(0, int(seconds))
    h, rem = divmod(t, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def parse_ts_tag(tag: str) -> int | None:
    m = re.match(r"^(\d{1,2}):(\d{2})(?::(\d{2}))?$", tag.strip())
    if not m:
        return None
    if m.group(3) is not None:
        return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + int(m.group(3))
    return int(m.group(1)) * 60 + int(m.group(2))


PREPASS_MAX_CHARS = 70000
SUMMARY_MAX_CHARS = 70000
SHORT_VIDEO_MAX_CHARS = 6500
SHORT_VIDEO_MAX_SECONDS = 900
CHAPTER_CHUNK_MAX_CHARS = 6500
DEFAULT_BODY_MAX_TOKENS = 8192
DESCRIPTION_MAX_CHARS = 12000


def chunk_cues(cues: list[dict[str, Any]], chunk_seconds: int = 240) -> list[list[dict[str, Any]]]:
    if not cues:
        return []
    chunks: list[list[dict[str, Any]]] = []
    current: list[dict[str, Any]] = []
    chunk_start = float(cues[0]["start"])
    for cue in cues:
        start = float(cue["start"])
        if current and start - chunk_start >= chunk_seconds:
            chunks.append(current)
            current = []
            chunk_start = start
        current.append(cue)
    if current:
        chunks.append(current)
    return chunks


def _cues_char_len(cues: list[dict[str, Any]]) -> int:
    return sum(len(str(c.get("text") or "")) + 10 for c in cues)


def chunk_cues_by_chapters(
    cues: list[dict[str, Any]],
    chapters: list[dict[str, Any]] | None,
    *,
    max_chunk_chars: int = CHAPTER_CHUNK_MAX_CHARS,
    fallback_seconds: int = 360,
) -> list[list[dict[str, Any]]]:
    """Split cues along blueprint chapter boundaries; keep short videos single-shot and subdivide huge chapters."""
    if not cues:
        return []

    chapter_starts: list[int] = []
    if isinstance(chapters, list):
        for ch in chapters:
            if not isinstance(ch, dict):
                continue
            ts = parse_ts_tag(str(ch.get("time") or ""))
            if ts is not None:
                chapter_starts.append(ts)
    chapter_starts = sorted(set(chapter_starts))

    if len(chapter_starts) < 2:
        total_chars = _cues_char_len(cues)
        duration = max(0.0, float(cues[-1].get("end", cues[-1]["start"])) - float(cues[0]["start"]))
        if total_chars <= SHORT_VIDEO_MAX_CHARS and duration <= SHORT_VIDEO_MAX_SECONDS:
            return [cues]
        return chunk_cues(cues, fallback_seconds)

    # Group cues into chapter buckets
    buckets: list[list[dict[str, Any]]] = [[] for _ in chapter_starts]
    ch_idx = 0
    for cue in cues:
        start = float(cue["start"])
        while ch_idx + 1 < len(chapter_starts) and start >= chapter_starts[ch_idx + 1] - 1.0:
            ch_idx += 1
        buckets[ch_idx].append(cue)
    buckets = [b for b in buckets if b]
    if not buckets:
        return [cues]

    # Merge tiny adjacent chapters only when there are many chapters (avoids fragmenting long podcasts/videos)
    if len(buckets) >= 4:
        merged: list[list[dict[str, Any]]] = []
        for b in buckets:
            if merged and _cues_char_len(merged[-1]) + _cues_char_len(b) <= 3800:
                merged[-1].extend(b)
            else:
                merged.append(list(b))
        buckets = merged

    # Subdivide any oversized chapter bucket at cue boundaries
    final_chunks: list[list[dict[str, Any]]] = []
    for b in buckets:
        if _cues_char_len(b) <= max_chunk_chars:
            final_chunks.append(b)
            continue
        cur: list[dict[str, Any]] = []
        cur_len = 0
        for cue in b:
            clen = len(str(cue.get("text") or "")) + 10
            if cur and cur_len + clen > max_chunk_chars:
                final_chunks.append(cur)
                cur = []
                cur_len = 0
            cur.append(cue)
            cur_len += clen
        if cur:
            final_chunks.append(cur)
    return final_chunks


def normalize_chunk_timestamps(
    raw_markdown: str, chunk: list[dict[str, Any]], prev_max: int = 0
) -> tuple[str, int]:
    valid_times = [max(0, int(float(c["start"]))) for c in chunk]
    last_time = prev_max
    blocks = [b.strip() for b in re.split(r"\n{2,}", raw_markdown.replace("\r\n", "\n")) if b.strip()]
    out: list[str] = []
    for block in blocks:
        m = re.match(r"^(#{1,3}\s+)?\[(\d{1,2}:\d{2}(?::\d{2})?)\](?:\([^)]*\))?\s*([\s\S]*)$", block)
        if not m:
            out.append(block)
            continue
        prefix = m.group(1) or ""
        parsed = parse_ts_tag(m.group(2))
        rest = (m.group(3) or "").strip()
        if parsed is None:
            out.append(block)
            continue
        best: int | None = None
        best_dist = 10**9
        for t in valid_times:
            if t < last_time - 1:
                continue
            d = abs(t - parsed)
            if d < best_dist:
                best_dist = d
                best = t
        if best is not None and best_dist <= 45:
            last_time = max(last_time, best)
            out.append(f"{prefix}[{format_ts(best)}] {rest}".strip())
        else:
            out.append(f"{prefix}{rest}".strip())
    return "\n\n".join(out), last_time


def _build_prepass_transcript_sample(cues: list[dict[str, Any]], max_chars: int = PREPASS_MAX_CHARS) -> str:
    """Build a compact transcript representation for global prepass within token budget."""
    lines = [f"[{format_ts(c['start'])}] {c['text']}" for c in cues]
    full = "\n".join(lines)
    if len(full) <= max_chars:
        return full
    # Uniformly stride cues while always preserving opening and closing lines
    step = max(2, (len(full) + max_chars - 1) // max_chars)
    sampled: list[str] = []
    for idx, line in enumerate(lines):
        if idx < 15 or idx >= len(lines) - 10 or idx % step == 0:
            sampled.append(line)
    result = "\n".join(sampled)
    return result[:max_chars]


def _parse_prepass_json(raw: str) -> dict[str, Any]:
    text = (raw or "").strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", text)
    if fence:
        text = fence.group(1).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start >= 0 and end > start:
        text = text[start : end + 1]
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except Exception:
        pass
    return {}


def _format_style_guide_block(plan: dict[str, Any]) -> str:
    parts: list[str] = []
    speakers = plan.get("speakers")
    if isinstance(speakers, list) and speakers:
        clean_speakers = [str(s).strip() for s in speakers if str(s).strip()]
        if clean_speakers:
            parts.append("说话人清单：" + "、".join(clean_speakers))
    pronoun_style = str(plan.get("pronoun_style") or "").strip()
    if pronoun_style:
        parts.append(f"语体与人称规范：{pronoun_style}")
    terminology = plan.get("terminology")
    if isinstance(terminology, list) and terminology:
        rows: list[str] = []
        for item in terminology[:30]:
            if isinstance(item, dict):
                w = str(item.get("wrong") or "").strip()
                c = str(item.get("correct") or "").strip()
                if c:
                    rows.append(f"  - {w} → {c}" if w else f"  - {c}")
            elif isinstance(item, str) and item.strip():
                rows.append(f"  - {item.strip()}")
        if rows:
            parts.append("全篇统一术语与纠偏表：\n" + "\n".join(rows))
    chapters = plan.get("chapters")
    if isinstance(chapters, list) and chapters:
        ch_rows: list[str] = []
        for idx, ch in enumerate(chapters[:25], start=1):
            if isinstance(ch, dict):
                t = str(ch.get("time") or "").strip()
                title = str(ch.get("title") or "").strip()
                if title:
                    ch_rows.append(f"  - {idx:02d}. {title}（{t}）" if t else f"  - {idx:02d}. {title}")
        if ch_rows:
            parts.append("全篇章节大纲（按话题边界使用对应编号）：\n" + "\n".join(ch_rows))
    return "\n".join(parts)


def _extract_tail_context(markdown: str, max_chars: int = 260) -> str:
    blocks = [b.strip() for b in re.split(r"\n{2,}", markdown.strip()) if b.strip()]
    for block in reversed(blocks):
        if block.startswith("#") or (block.startswith("**") and block.endswith("**")):
            continue
        plain = re.sub(r"^\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*", "", block).strip()
        if plain:
            return plain[-max_chars:] if len(plain) > max_chars else plain
    return ""


def _build_summary_body_sample(body_md: str, max_chars: int = SUMMARY_MAX_CHARS) -> str:
    if len(body_md) <= max_chars:
        return body_md
    blocks = [b.strip() for b in re.split(r"\n{2,}", body_md) if b.strip()]
    kept: list[str] = []
    budget = max_chars
    # Keep all headings plus sampled paragraphs across the whole timeline
    for idx, b in enumerate(blocks):
        if b.startswith("#"):
            kept.append(b)
            budget -= len(b) + 2
    step = max(2, len(blocks) // 60)
    out: list[str] = []
    used = 0
    for idx, b in enumerate(blocks):
        if b.startswith("#") or idx < 5 or idx >= len(blocks) - 5 or idx % step == 0:
            if used + len(b) + 2 > max_chars:
                continue
            out.append(b)
            used += len(b) + 2
    return "\n\n".join(out)


@dataclass
class CleanJob:
    job_id: str
    user_id: str
    video_key: str
    status: str = "queued"  # queued | running | done | error
    stage: str = "任务已排队，等待 DeepSeek 整理…"
    markdown: str = ""
    word_count: int = 0
    error: str = ""
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "jobId": self.job_id,
            "videoKey": self.video_key,
            "status": self.status,
            "stage": self.stage,
        }
        if self.status == "done":
            payload["markdown"] = self.markdown
            payload["wordCount"] = self.word_count
        if self.status == "error" and self.error:
            payload["error"] = self.error
        return payload


class VideoCleanService:
    """Async server-side 3-stage DeepSeek transcript cleanup (prepass -> chunked edit -> global summary)."""

    def __init__(
        self,
        caller: Callable[..., str] | None = None,
    ) -> None:
        self._caller = caller
        self._lock = threading.Lock()
        self._jobs: dict[str, CleanJob] = {}
        self._executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="localmark-clean")

    def submit_job(
        self,
        *,
        user_id: str,
        video_key: str,
        cues: list[dict[str, Any]],
        title: str,
        author: str,
        description: str,
        api_key: str,
        model: str = "deepseek-chat",
        base_url: str = "https://api.deepseek.com",
        force: bool = False,
    ) -> dict[str, Any]:
        if not cues:
            raise ServiceError(400, "缺少可供整理的字幕数据")
        clean_key = api_key.strip()
        if not clean_key:
            raise ServiceError(400, "请先在 LocalMark 设置页填写 DeepSeek API Key")
        clean_base = (base_url.strip() or "https://api.deepseek.com").rstrip("/")
        if not clean_base.startswith(("http://", "https://")):
            raise ServiceError(400, "DeepSeek API 地址无效")
        clean_model = model.strip() or "deepseek-chat"
        vkey = video_key.strip()

        with self._lock:
            self._prune_locked()
            if vkey and not force:
                for existing in self._jobs.values():
                    if (
                        existing.user_id == user_id
                        and existing.video_key == vkey
                        and existing.status in {"queued", "running"}
                    ):
                        return existing.to_dict()
            job_id = uuid.uuid4().hex[:16]
            job = CleanJob(job_id=job_id, user_id=user_id, video_key=vkey)
            self._jobs[job_id] = job

        self._executor.submit(
            self._run_job,
            job_id,
            cues,
            sanitize_text(title),
            sanitize_text(author),
            sanitize_text(description)[:DESCRIPTION_MAX_CHARS],
            clean_key,
            clean_model,
            clean_base,
        )
        return job.to_dict()

    def get_job(self, user_id: str, job_id: str) -> dict[str, Any]:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job or job.user_id != user_id:
                raise ServiceError(404, "未找到该 DeepSeek 整理任务")
            return job.to_dict()

    def _prune_locked(self) -> None:
        cutoff = time.time() - 3600
        stale = [jid for jid, j in self._jobs.items() if j.status in {"done", "error"} and j.updated_at < cutoff]
        for jid in stale:
            self._jobs.pop(jid, None)

    def _set_stage(self, job_id: str, stage: str, status: str | None = None) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return
            job.stage = stage
            if status:
                job.status = status
            job.updated_at = time.time()

    def _call_deepseek(
        self,
        base_url: str,
        api_key: str,
        model: str,
        user_prompt: str,
        *,
        system_prompt: str = CHUNK_SYSTEM_PROMPT,
        max_tokens: int = 4096,
    ) -> str:
        if self._caller is not None:
            try:
                return self._caller(base_url, api_key, model, user_prompt, system_prompt)
            except TypeError:
                return self._caller(base_url, api_key, model, user_prompt)
        payload = json.dumps(
            {
                "model": model,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": sanitize_text(user_prompt)},
                ],
                "temperature": 0.2,
                "max_tokens": max_tokens,
            },
            ensure_ascii=False,
        ).encode("utf-8")
        req = urllib.request.Request(
            f"{base_url}/chat/completions",
            data=payload,
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=180) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="ignore")[:200]
            raise RuntimeError(f"DeepSeek 请求失败（HTTP {exc.code}）：{detail}") from exc
        content = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
        return sanitize_text(content).strip()

    def _run_job(
        self,
        job_id: str,
        cues: list[dict[str, Any]],
        title: str,
        author: str,
        description: str,
        api_key: str,
        model: str,
        base_url: str,
    ) -> None:
        self._set_stage(job_id, "第 1 步：正在全局预扫描术语、说话人与章节…", status="running")
        try:
            sanitized_cues = [
                {
                    "start": float(c["start"]),
                    "end": float(c.get("end", float(c["start"]) + 3)),
                    "text": sanitize_text(str(c.get("text", ""))).strip(),
                }
                for c in cues
                if sanitize_text(str(c.get("text", ""))).strip()
            ]
            if not sanitized_cues:
                raise RuntimeError("有效字幕内容为空")

            # Stage 1: Global prepass for terminology, speakers, style guide & chapter outline
            prepass_plan: dict[str, Any] = {}
            style_guide_block = ""
            try:
                prepass_sample = _build_prepass_transcript_sample(sanitized_cues)
                prepass_prompt = "\n".join(
                    p
                    for p in [
                        f"视频标题：{title or '（未知标题）'}",
                        f"作者 / UP 主：{author}" if author else "",
                        f"视频简介：{description}" if description else "",
                        f"视频总时长约：{format_ts(sanitized_cues[-1]['end'])}，共 {len(sanitized_cues)} 条字幕。",
                        "",
                        "原始字幕内容：",
                        prepass_sample,
                    ]
                    if p != ""
                )
                prepass_raw = self._call_deepseek(
                    base_url,
                    api_key,
                    model,
                    prepass_prompt,
                    system_prompt=PREPASS_SYSTEM_PROMPT,
                    max_tokens=4096,
                )
                prepass_plan = _parse_prepass_json(prepass_raw)
                style_guide_block = _format_style_guide_block(prepass_plan)
            except Exception:
                # Non-fatal: continue chunked editing even if prepass fails
                prepass_plan = {}
                style_guide_block = ""

            # Stage 2: Chapter-boundary cleanup with global consistency constraints + previous tail overlap
            chunks = chunk_cues_by_chapters(sanitized_cues, prepass_plan.get("chapters"))
            cleaned_parts: list[str] = []
            last_time = 0
            prev_tail = ""
            for idx, chunk in enumerate(chunks):
                self._set_stage(
                    job_id,
                    f"第 2 步：正在用 DeepSeek 整理正文第 {idx + 1} / {len(chunks)} 段…",
                )
                cue_lines = "\n".join(f"[{format_ts(c['start'])}] {c['text']}" for c in chunk)
                prompt_parts = [
                    f"视频标题：{title or '（未知标题）'}",
                    f"作者 / UP 主：{author}" if author else "",
                    f"视频简介：{description}" if description else "",
                ]
                if style_guide_block:
                    prompt_parts.extend(["", "【全篇统一规范（必须严格遵守）】", style_guide_block])
                if prev_tail:
                    prompt_parts.extend(
                        [
                            "",
                            "【上一段整理稿结尾（仅作上下文与语体衔接参考，严禁重复输出）】",
                            prev_tail,
                        ]
                    )
                prompt_parts.extend(
                    [
                        "",
                        f"当前为第 {idx + 1} / {len(chunks)} 个时间片段（{format_ts(chunk[0]['start'])} – {format_ts(chunk[-1]['end'])}），共 {len(chunk)} 条字幕：",
                        "",
                        cue_lines,
                    ]
                )
                user_prompt = "\n".join(p for p in prompt_parts if p is not None)
                raw_text = self._call_deepseek(
                    base_url,
                    api_key,
                    model,
                    user_prompt,
                    system_prompt=CHUNK_SYSTEM_PROMPT,
                    max_tokens=DEFAULT_BODY_MAX_TOKENS,
                )
                if not raw_text:
                    raise RuntimeError(f"DeepSeek 第 {idx + 1} 段返回内容为空")
                norm_md, last_time = normalize_chunk_timestamps(raw_text, chunk, last_time)
                cleaned_parts.append(norm_md)
                prev_tail = _extract_tail_context(norm_md)

            body_md = "\n\n".join(cleaned_parts).strip()

            # Stage 3: Final global summary request (摘要 / 关键词 / 章节目录 / 核心观点 / 整理说明)
            header_md = ""
            self._set_stage(job_id, "第 3 步：正在生成全篇摘要、章节目录与核心观点…")
            try:
                summary_sample = _build_summary_body_sample(body_md)
                summary_parts = [
                    f"视频标题：{title or '（未知标题）'}",
                    f"作者 / UP 主：{author}" if author else "",
                    f"视频总时长约：{format_ts(sanitized_cues[-1]['end'])}",
                ]
                if style_guide_block:
                    summary_parts.extend(["", "【整理阶段使用的专名与规范参考】", style_guide_block])
                summary_parts.extend(["", "【整理完成的正文内容】", summary_sample])
                summary_prompt = "\n".join(p for p in summary_parts if p is not None)
                summary_raw = self._call_deepseek(
                    base_url,
                    api_key,
                    model,
                    summary_prompt,
                    system_prompt=SUMMARY_SYSTEM_PROMPT,
                    max_tokens=2048,
                )
                if summary_raw and ("## 摘要" in summary_raw or "## 核心观点" in summary_raw):
                    header_md = summary_raw.strip()
            except Exception:
                # Non-fatal: still return full cleaned body
                header_md = ""

            if header_md:
                final_md = f"{header_md}\n\n---\n\n## 正文\n\n{body_md}".strip()
            else:
                final_md = body_md

            word_count = len(re.sub(r"\s+", "", final_md))
            with self._lock:
                job = self._jobs.get(job_id)
                if job:
                    job.status = "done"
                    job.stage = f"DeepSeek 整理完成（{word_count} 字）"
                    job.markdown = final_md
                    job.word_count = word_count
                    job.updated_at = time.time()
        except Exception as exc:
            with self._lock:
                job = self._jobs.get(job_id)
                if job:
                    job.status = "error"
                    job.stage = "DeepSeek 整理失败"
                    job.error = str(exc) or "未知错误"
                    job.updated_at = time.time()
