from __future__ import annotations

import hashlib
import json
import re
import threading
import time
import urllib.error
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from app.config import Settings
from app.db import connect_sqlite
from app.repositories import PageRepository, ThreadRepository
from app.security import validate_page_id
from app.services.auth import ServiceError
from app.services.video_clean import sanitize_text

DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com"
DEFAULT_DEEPSEEK_MODEL = "deepseek-chat"
MAX_DOC_CLEAN_RETRIES = 2
MAX_MARK_ALIGN_RETRIES = 2
SHORT_DOC_MAX_CHARS = 8000
BLUEPRINT_INPUT_MAX_CHARS = 75000
CHAPTER_CHUNK_MAX_CHARS = 6500
DEFAULT_CLEAN_MAX_TOKENS = 8192

SHORTEN_INTENT_RE = re.compile(r"(精简|摘要|总结|压缩|缩短|删减|提炼|概要|只要要点|只保留要点)")
NO_TIMESTAMP_INTENT_RE = re.compile(r"(不要|去掉|去除|删除|无需|不用|不保留|移除|别带).{0,10}时间戳")

DOC_BLUEPRINT_SYSTEM_PROMPT = """你是一位资深的中文文档主编。在正式分章清洗一篇长文档之前，你需要先通读全文（含可能附带的官方时间轴/参考注释）以及用户的修改指令，输出一份**全篇统一的结构与格式蓝图（JSON）**，确保后续分章生成时章节层级、标题风格、专有名词与格式规范前后完全一致。

必须严格遵守以下规则：
1. **最高优先级服从用户修改指令**：
   - 若用户要求不要时间戳，必须设置 `"include_timestamps": false`，且所有章节和小节标题都不得带时间戳；
   - 若用户要求利用官方时间轴/注释做章节标题或划分两层标题结构，必须在 `chapters` 与 `subsections` 中直接规划好完整目录树；
   - 若用户对超链接命名、语气、排版有要求，必须明确写入 `style_rules`。
2. **输入正文已按 `[B001]`、`[B002]` ... 编号**：
   - `chapters` 数组中的每一项必须给出 `start_block` 和 `end_block`（整数编号，闭区间），从 `1` 到最大块号**严格连续覆盖，不留空洞、不重叠**。
   - 按语义主题规划 4–14 个一级大章（`##`），每章正文体量尽量均衡（约 3,000–6,000 字原文为宜），不要把一个完整话题硬拆在两章之间。
   - 若原文前半部分附带了「官方时间轴导览」等参考材料，**不要**把时间轴单独列成前半篇章节，而是把相关时间轴条目融入对应正文大章的 `subsections` 或 `reference_notes` 中。
3. **只输出合法 JSON**（不要代码块围栏或任何额外解释）：
{
  "include_timestamps": false,
  "style_rules": [
    "全篇统一规则 1",
    "全篇统一规则 2"
  ],
  "terminology": [
    {"wrong": "原文错词或不一致写法", "correct": "全篇统一写法"}
  ],
  "chapters": [
    {
      "title": "一级大章标题（不含 # 号）",
      "start_block": 1,
      "end_block": 12,
      "subsections": ["二级小节标题1", "二级小节标题2"],
      "reference_notes": "本章需要融入的官方注释要点或排版提示（无则留空字符串）"
    }
  ]
}"""

DOC_CLEAN_SYSTEM_PROMPT = """你是一位资深的中文文档编辑。你会收到一份现有的 Markdown 文档（可能是播客/视频逐字稿、网页摘录或已有笔记）、用户的修改指令，以及（针对长文档的）全篇统一蓝图。
你的任务是将输入 Markdown 清洗/重整为一份结构清晰、自然流畅、可直接精读的新 Markdown 文档。

必须严格遵守以下规则：
1. **忠实保留核心信息与细节**：除非用户修改指令明确要求删减、精简或摘要，否则不得随意截断、跳过段落或丢失观点、案例、数据与逻辑。
2. **最高优先级服从用户修改指令**：若用户提供了具体修改要求（如不要时间戳、调整章节结构、利用官方注释作为标题、命名超链接、调整语气、统一术语等），务必严格按指令执行；用户指令与下方默认规范冲突时，**一律以用户指令为准**。
3. **严格遵守全篇统一蓝图（若提供）**：
   - 严格按照当前章节分配的 `##` 大章标题与 `###` 小节层级输出，不擅自改变标题级别、不编造重名标题；
   - 若当前任务标注为“同一章的续段”，请直接承接正文和小节，不要重复输出 `##` 大章标题；
   - 若提供了本章对应的官方时间轴/参考注释，请按用户指令将其自然融入本章标题、注释块或正文，不要另起独立的“官方时间轴导览”列表。
4. **默认清洗规范（仅当用户未提出相反要求时适用）**：
   - 若输入是播客或视频逐字稿：去除口语赘词（嗯、啊、呃、就是说、那个等）与口吃重复，整理为自然流畅的书面口述段落，按主题划分为清晰的 `##` / `###` 章节；仅在章节标题中保留时间戳（如 `## 01. 章节名（12:34）`），正文段落中不再保留 `[MM:SS]` 时间戳。
   - 若输入是普通文章或 Markdown 文档：优化标题层级、段落断行、列表与引用排版，修正明显病句与乱码，保持原意不变。
5. **标注内容保护**：如果提示中列出了「本段内已有用户标注」，请务必在清洗后的文本中完整保留这些标注对应的核心语义，不要把用户重点标注的句子删掉。
6. **纯 Markdown 输出**：只输出清洗后的 Markdown 正文，不要输出开场白、解释说明或最外层 ```markdown 代码块围栏。"""

MARK_ALIGN_SYSTEM_PROMPT = """你是一位精确的文本对齐助手。
一篇 Markdown 文档刚刚经过 AI 清洗改写。文档上原有若干条用户划词标注（每条包含 id 和清洗前的 old_quote）。
请你根据清洗后的新 Markdown 全文，为每一条标注找出它在新文档中对应的精确连续原文片段 `new_quote`。

必须严格遵守：
1. 返回的 JSON 中必须包含**全部**输入的标注 id，一个都不能漏。
2. 每条 `new_quote` 必须是**直接从清洗后的新 Markdown 中逐字截取的连续片段**（不要自己重新改写或拼接，不要包含 Markdown 标题井号 `#` 跨行破坏匹配），确保能用子串匹配在新文档里找到。
3. `new_quote` 应完整覆盖原标注 `old_quote` 对应的语义范围，长度应与原标注大致相当（不要只截 1-2 个字，也不要把整章都粘进来）。
4. 严格只输出合法 JSON，不要包含代码块围栏或任何额外文字：
{
  "mappings": [
    {"id": "标注ID", "new_quote": "新文档中对应的连续原文片段"}
  ]
}"""


def _now_ts() -> int:
    return int(time.time())


def _sha256(text: str) -> str:
    return hashlib.sha256((text or "").encode("utf-8")).hexdigest()


def _strip_markdown_inline(text: str) -> str:
    s = (text or "").replace("\r\n", "\n")
    s = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", s)
    s = re.sub(r"(\*\*|__|\*|_|~~|`)", "", s)
    s = re.sub(r"^#{1,6}\s+", "", s, flags=re.MULTILINE)
    s = re.sub(r"^>\s?", "", s, flags=re.MULTILINE)
    return s


def _norm_for_match(text: str) -> str:
    stripped = _strip_markdown_inline(text)
    return re.sub(r"\s+", "", stripped).lower()


def _non_ws_len(text: str) -> int:
    return len(re.sub(r"\s+", "", text or ""))


def _quote_exists_in_markdown(quote: str, markdown: str) -> bool:
    q = (quote or "").strip()
    if not q or not markdown:
        return False
    if q in markdown:
        return True
    nq = _norm_for_match(q)
    if not nq:
        return False
    return nq in _norm_for_match(markdown)


def split_markdown_chunks(markdown: str, max_chars: int = CHAPTER_CHUNK_MAX_CHARS) -> list[str]:
    text = (markdown or "").replace("\r\n", "\n").strip()
    if not text:
        return []
    if len(text) <= max_chars:
        return [text]

    blocks = [b.strip() for b in re.split(r"\n{2,}", text) if b.strip()]
    chunks: list[str] = []
    buf: list[str] = []
    buf_len = 0

    for block in blocks:
        # If a single block is huge, split by lines
        if len(block) > int(max_chars * 1.4):
            if buf:
                chunks.append("\n\n".join(buf))
                buf = []
                buf_len = 0
            lines = block.splitlines()
            sub: list[str] = []
            sub_len = 0
            for line in lines:
                if sub and sub_len + len(line) + 1 > max_chars:
                    chunks.append("\n".join(sub))
                    sub = []
                    sub_len = 0
                sub.append(line)
                sub_len += len(line) + 1
            if sub:
                chunks.append("\n".join(sub))
            continue

        is_heading = bool(re.match(r"^#{1,6}\s+", block))
        # Prefer starting a new chunk on a heading when current buffer is already >= 50% full
        if buf and (buf_len + len(block) + 2 > max_chars or (is_heading and buf_len >= int(max_chars * 0.5))):
            chunks.append("\n\n".join(buf))
            buf = []
            buf_len = 0
        buf.append(block)
        buf_len += len(block) + 2

    if buf:
        chunks.append("\n\n".join(buf))
    return chunks


_TS_TOKEN_RE = re.compile(r"\[(\d{1,2}:\d{2}(?::\d{2})?)\]")
_HEADING_TS_SUFFIX_RE = re.compile(
    r"\s*[（(]\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*[–—\-~至]\s*\d{1,2}:\d{2}(?::\d{2})?)?\s*[）)]\s*$"
)
_PARA_LEADING_TS_RE = re.compile(r"^(?:\*\*)?\[\d{1,2}:\d{2}(?::\d{2})?\](?:\*\*)?\s*")


def _parse_ts_seconds(ts: str) -> int | None:
    m = re.match(r"^(\d{1,2}):(\d{2})(?::(\d{2}))?$", (ts or "").strip())
    if not m:
        return None
    if m.group(3) is not None:
        return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + int(m.group(3))
    return int(m.group(1)) * 60 + int(m.group(2))


def extract_reference_and_body(markdown: str) -> tuple[str, str, str]:
    """Separate optional header metadata and official timeline reference section from main transcript body.

    Returns (header_meta, reference_section, main_body).
    When no dedicated reference + transcript split is detected, returns ("", "", markdown).
    """
    text = (markdown or "").replace("\r\n", "\n").strip()
    if not text:
        return "", "", ""

    ref_match = re.search(r"(?m)^##\s+(官方时间轴导览|官方时间轴|时间轴导览)\s*$", text)
    body_match = re.search(r"(?m)^##\s+(原始逐字稿[^\n]*|正文|完整逐字稿[^\n]*)\s*$", text)
    if ref_match and body_match and ref_match.start() < body_match.start():
        header_meta = text[: ref_match.start()].strip()
        reference_section = text[ref_match.start() : body_match.start()].strip()
        main_body = text[body_match.start() :].strip()
        # Drop the "## 原始逐字稿（未精校）" heading line itself from main_body
        main_body = re.sub(r"^##\s+[^\n]+\n*", "", main_body, count=1).strip()
        return header_meta, reference_section, main_body

    return "", "", text


def _clean_header_meta(header_meta: str) -> str:
    if not header_meta:
        return ""
    kept: list[str] = []
    for line in header_meta.splitlines():
        if "未精校" in line or "原始逐字稿" in line:
            continue
        kept.append(line)
    return "\n".join(kept).strip()


def index_markdown_blocks(markdown: str, target_block_chars: int = 520) -> list[str]:
    """Group Markdown paragraphs into compact numbered blocks for global blueprint planning."""
    text = (markdown or "").replace("\r\n", "\n").strip()
    if not text:
        return []

    raw_units: list[str] = []
    for para in re.split(r"\n{2,}", text):
        p = para.strip()
        if not p:
            continue
        if len(p) > target_block_chars * 2:
            sub_lines: list[str] = []
            sub_len = 0
            for line in p.splitlines():
                if sub_lines and sub_len + len(line) + 1 > target_block_chars:
                    raw_units.append("\n".join(sub_lines))
                    sub_lines = []
                    sub_len = 0
                sub_lines.append(line)
                sub_len += len(line) + 1
            if sub_lines:
                raw_units.append("\n".join(sub_lines))
        else:
            raw_units.append(p)

    blocks: list[str] = []
    buf: list[str] = []
    buf_len = 0
    for unit in raw_units:
        is_heading = bool(re.match(r"^#{1,6}\s+", unit))
        if buf and (is_heading or buf_len + len(unit) + 2 > target_block_chars):
            blocks.append("\n\n".join(buf))
            buf = []
            buf_len = 0
        buf.append(unit)
        buf_len += len(unit) + 2
    if buf:
        blocks.append("\n\n".join(buf))
    return blocks


def build_blueprint_input(
    blocks: list[str],
    *,
    header_meta: str = "",
    reference_section: str = "",
    max_chars: int = BLUEPRINT_INPUT_MAX_CHARS,
) -> str:
    """Build full-document input for Stage 1 blueprint generation within context budget."""
    parts: list[str] = []
    used = 0
    if header_meta:
        hm = header_meta[:1200]
        parts.extend(["【文档头部元信息】", hm, ""])
        used += len(hm) + 20
    if reference_section:
        ref = reference_section[:20000]
        parts.extend(["【官方时间轴 / 参考注释（请将其融入对应正文大章的标题或注释，勿单独拆成前半篇）】", ref, ""])
        used += len(ref) + 50

    remaining = max(8000, max_chars - used)
    formatted_full = [f"[B{idx:03d}] {blk}" for idx, blk in enumerate(blocks, start=1)]
    full_text = "\n\n".join(formatted_full)
    if len(full_text) <= remaining:
        parts.append("【带块号的正文全文】")
        parts.append(full_text)
        return "\n".join(parts)

    # Very long document (> ~75k chars): preserve every block ID with proportional preview
    per_block_budget = max(120, (remaining // max(1, len(blocks))) - 12)
    compact_lines: list[str] = []
    for idx, blk in enumerate(blocks, start=1):
        snippet = blk if len(blk) <= per_block_budget else (blk[: per_block_budget - 1].rstrip() + "…")
        compact_lines.append(f"[B{idx:03d}] {snippet}")
    parts.append(f"【带块号的正文全篇索引（共 {len(blocks)} 块，长文已按块截断预览）】")
    parts.append("\n\n".join(compact_lines))
    return "\n".join(parts)


def _parse_blueprint_json(raw: str) -> dict[str, Any]:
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


def _format_blueprint_guide(blueprint: dict[str, Any]) -> str:
    lines: list[str] = []
    inc_ts = blueprint.get("include_timestamps")
    if isinstance(inc_ts, bool):
        lines.append(
            "时间戳规范：" + ("仅在章节标题保留时间戳，正文段落不保留" if inc_ts else "全篇（含所有章节标题与正文段落）一律不保留任何时间戳")
        )
    rules = blueprint.get("style_rules")
    if isinstance(rules, list):
        clean_rules = [str(r).strip() for r in rules if str(r).strip()]
        if clean_rules:
            lines.append("全篇统一格式规则：\n" + "\n".join(f"  - {r}" for r in clean_rules[:15]))
    terminology = blueprint.get("terminology")
    if isinstance(terminology, list):
        t_rows: list[str] = []
        for item in terminology[:30]:
            if isinstance(item, dict):
                w = str(item.get("wrong") or "").strip()
                c = str(item.get("correct") or "").strip()
                if c:
                    t_rows.append(f"  - {w} → {c}" if w else f"  - {c}")
            elif isinstance(item, str) and item.strip():
                t_rows.append(f"  - {item.strip()}")
        if t_rows:
            lines.append("全篇统一专有名词与纠偏表：\n" + "\n".join(t_rows))
    chapters = blueprint.get("chapters")
    if isinstance(chapters, list) and chapters:
        ch_lines: list[str] = []
        for idx, ch in enumerate(chapters, start=1):
            if not isinstance(ch, dict):
                continue
            ctitle = str(ch.get("title") or "").strip()
            if not ctitle:
                continue
            subs = [str(s).strip() for s in (ch.get("subsections") or []) if str(s).strip()]
            sub_str = f"（小节：{' / '.join(subs[:8])}）" if subs else ""
            ch_lines.append(f"  {idx:02d}. {ctitle}{sub_str}")
        if ch_lines:
            lines.append("全篇统一目录蓝图：\n" + "\n".join(ch_lines))
    return "\n".join(lines)


def _extract_reference_slice_for_text(reference_section: str, chapter_text: str) -> str:
    """Filter official timeline lines whose timestamps fall within chapter_text's time span (+/- 90s)."""
    if not reference_section:
        return ""
    chapter_times = [
        sec for m in _TS_TOKEN_RE.finditer(chapter_text) if (sec := _parse_ts_seconds(m.group(1))) is not None
    ]
    if not chapter_times:
        return ""
    lo = max(0, min(chapter_times) - 90)
    hi = max(chapter_times) + 90
    matched: list[str] = []
    for line in reference_section.splitlines():
        s = line.strip()
        if not s or s.startswith("#"):
            continue
        m = _TS_TOKEN_RE.search(s)
        if not m:
            continue
        sec = _parse_ts_seconds(m.group(1))
        if sec is not None and lo <= sec <= hi:
            matched.append(s)
    return "\n".join(matched)


def build_chapter_batches(
    blocks: list[str],
    blueprint: dict[str, Any],
    *,
    reference_section: str = "",
    max_chunk_chars: int = CHAPTER_CHUNK_MAX_CHARS,
) -> list[dict[str, Any]]:
    """Normalize blueprint chapter ranges to cover blocks 1..N contiguously and subdivide oversized chapters."""
    n = len(blocks)
    if n == 0:
        return []
    raw_chapters = blueprint.get("chapters")
    if not isinstance(raw_chapters, list) or not raw_chapters:
        return []

    parsed: list[dict[str, Any]] = []
    for item in raw_chapters:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip().lstrip("#").strip()
        try:
            sb = int(item.get("start_block"))
            eb = int(item.get("end_block"))
        except (TypeError, ValueError):
            continue
        if not title:
            continue
        sb = max(1, min(n, sb))
        eb = max(sb, min(n, eb))
        subs = [str(s).strip().lstrip("#").strip() for s in (item.get("subsections") or []) if str(s).strip()]
        notes = str(item.get("reference_notes") or "").strip()
        parsed.append(
            {
                "title": title,
                "start_block": sb,
                "end_block": eb,
                "subsections": subs,
                "reference_notes": notes,
            }
        )

    if not parsed:
        return []

    parsed.sort(key=lambda c: (c["start_block"], c["end_block"]))

    # Enforce strict contiguous coverage of [1..n] without gaps or overlaps
    normalized: list[dict[str, Any]] = []
    cursor = 1
    for ch in parsed:
        if cursor > n:
            break
        sb = cursor
        eb = max(sb, min(n, ch["end_block"]))
        if eb < sb:
            continue
        normalized.append({**ch, "start_block": sb, "end_block": eb})
        cursor = eb + 1
    if not normalized:
        return []
    if cursor <= n:
        normalized[-1]["end_block"] = n

    # Convert each normalized chapter into 1+ generation batches respecting max_chunk_chars
    batches: list[dict[str, Any]] = []
    for ch_idx, ch in enumerate(normalized, start=1):
        ch_blocks = blocks[ch["start_block"] - 1 : ch["end_block"]]
        # Split oversized chapters at block boundaries while preserving chapter metadata
        sub_groups: list[list[str]] = []
        cur: list[str] = []
        cur_len = 0
        for blk in ch_blocks:
            if cur and cur_len + len(blk) + 2 > max_chunk_chars:
                sub_groups.append(cur)
                cur = []
                cur_len = 0
            cur.append(blk)
            cur_len += len(blk) + 2
        if cur:
            sub_groups.append(cur)

        total_parts = len(sub_groups)
        for part_idx, grp in enumerate(sub_groups, start=1):
            chunk_text = "\n\n".join(grp)
            ref_slice = _extract_reference_slice_for_text(reference_section, chunk_text)
            batches.append(
                {
                    "chapter_index": ch_idx,
                    "chapter_total": len(normalized),
                    "part_index": part_idx,
                    "part_total": total_parts,
                    "title": ch["title"],
                    "subsections": ch["subsections"],
                    "reference_notes": ch["reference_notes"],
                    "reference_slice": ref_slice,
                    "text": chunk_text,
                }
            )
    return batches


def postprocess_cleaned_markdown(
    cleaned_md: str,
    *,
    strip_timestamps: bool = False,
    header_meta: str = "",
) -> str:
    """Lightweight deterministic consistency cleanup after LLM generation."""
    text = (cleaned_md or "").replace("\r\n", "\n").strip()
    if not text:
        return ""

    out_lines: list[str] = []
    last_heading_norm = ""
    for line in text.splitlines():
        cur = line
        if re.match(r"^#{1,6}\s+", cur):
            if strip_timestamps:
                cur = _HEADING_TS_SUFFIX_RE.sub("", cur).rstrip()
            norm = re.sub(r"\s+", "", cur).lower()
            if norm and norm == last_heading_norm:
                continue
            last_heading_norm = norm
            out_lines.append(cur)
            continue
        if cur.strip():
            last_heading_norm = ""
            if strip_timestamps:
                cur = _PARA_LEADING_TS_RE.sub("", cur)
        out_lines.append(cur)

    result = re.sub(r"\n{3,}", "\n\n", "\n".join(out_lines)).strip()
    clean_meta = _clean_header_meta(header_meta)
    if clean_meta and not result.startswith("# "):
        result = f"{clean_meta}\n\n{result}".strip()
    return result


def infer_initial_version_meta(source_type: str, markdown_body: str) -> tuple[str, str]:
    head = (markdown_body or "")[:600]
    if source_type in {"podcast_transcript", "video_transcript"}:
        if "未精校" in head or "原始逐字稿" in head:
            return "raw_text", "原始逐字稿"
        if "AI 整理" in head or "AI 精整" in head or "## 摘要" in head:
            return "cleaned", "AI 整理稿"
        return "markdown", "初始文稿"
    if source_type == "web":
        return "markdown", "网页提取稿"
    return "markdown", "初始 Markdown"


def verify_cleaned_document_and_marks(
    *,
    original_markdown: str,
    cleaned_markdown: str,
    old_marks: list[dict[str, Any]],
    mapped_quotes: dict[str, str],
    instruction: str = "",
) -> tuple[bool, list[str], dict[str, str]]:
    """Verify cleaned document completeness and mark inheritance.

    Returns (ok, errors, valid_mapped_quotes).
    """
    errors: list[str] = []
    valid_map: dict[str, str] = {}
    wants_shorten = bool(SHORTEN_INTENT_RE.search(instruction or ""))

    orig_len = _non_ws_len(original_markdown)
    new_len = _non_ws_len(cleaned_markdown)
    if new_len == 0:
        errors.append("清洗后文档正文为空")
    elif orig_len >= 200 and not wants_shorten and new_len < int(orig_len * 0.35):
        errors.append(
            f"清洗后正文长度异常缩短（原文 {orig_len} 字 -> 清洗后 {new_len} 字，低于 35% 阈值）"
        )

    if not old_marks:
        return (len(errors) == 0, errors, valid_map)

    for mark in old_marks:
        mid = str(mark["id"])
        old_q = str(mark.get("quote") or "").strip()
        new_q = str(mapped_quotes.get(mid) or "").strip()
        if not new_q:
            errors.append(f"标注 {mid} 缺失对应的新引文")
            continue
        if not _quote_exists_in_markdown(new_q, cleaned_markdown):
            errors.append(f"标注 {mid} 的新引文在清洗后正文中无法匹配定位")
            continue
        old_nlen = _non_ws_len(old_q)
        new_nlen = _non_ws_len(new_q)
        min_len = max(3, int(old_nlen * 0.3)) if old_nlen >= 10 else 1
        max_len = max(int(old_nlen * 3.5), 240) if old_nlen > 0 else 240
        if not wants_shorten and new_nlen < min_len:
            errors.append(f"标注 {mid} 的新引文过短（原 {old_nlen} 字 -> 新 {new_nlen} 字）")
            continue
        if new_nlen > max_len:
            errors.append(f"标注 {mid} 的新引文过长（原 {old_nlen} 字 -> 新 {new_nlen} 字）")
            continue
        valid_map[mid] = new_q

    if len(valid_map) != len(old_marks) and not any("缺失" in e or "无法匹配" in e or "过短" in e or "过长" in e for e in errors):
        errors.append(f"标注数量不一致（原有 {len(old_marks)} 条，校验通过 {len(valid_map)} 条）")

    return (len(errors) == 0, errors, valid_map)


@dataclass
class DocCleanJob:
    job_id: str
    user_id: int
    page_id: str
    source_version_id: str = ""
    target_version_id: str = ""
    status: str = "queued"
    phase: str = "queued"
    stage: str = "任务已排队，等待 AI 清洗…"
    instruction: str = ""
    done_chunks: int = 0
    total_chunks: int = 0
    marks_total: int = 0
    marks_matched: int = 0
    retry_count: int = 0
    warning: str = ""
    error: str = ""
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)

    def to_dict(self) -> dict[str, Any]:
        return {
            "jobId": self.job_id,
            "pageId": self.page_id,
            "sourceVersionId": self.source_version_id,
            "targetVersionId": self.target_version_id,
            "status": self.status,
            "phase": self.phase,
            "stage": self.stage,
            "instruction": self.instruction,
            "doneChunks": self.done_chunks,
            "totalChunks": self.total_chunks,
            "marksTotal": self.marks_total,
            "marksMatched": self.marks_matched,
            "retryCount": self.retry_count,
            "warning": self.warning,
            "error": self.error,
            "createdAt": int(self.created_at),
            "updatedAt": int(self.updated_at),
        }


class DocCleanService:
    """Universal Markdown version archive + async AI cleaning with annotation inheritance & verification."""

    def __init__(
        self,
        settings: Settings,
        pages: PageRepository,
        threads: ThreadRepository,
        caller: Callable[..., str] | None = None,
    ) -> None:
        self._settings = settings
        self._db_path: Path = settings.db_path
        self._pages = pages
        self._threads = threads
        self._caller = caller
        self._lock = threading.Lock()
        self._jobs: dict[str, DocCleanJob] = {}
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="localmark-doc-clean")
        self._mark_interrupted_jobs()

    # ── DB helpers ──────────────────────────────────────────────────────────

    def _mark_interrupted_jobs(self) -> None:
        try:
            conn = connect_sqlite(self._db_path)
            try:
                now = _now_ts()
                conn.execute(
                    """
                    UPDATE doc_clean_jobs
                    SET status = 'error',
                        phase = 'error',
                        stage = '服务重启导致任务中断',
                        error = '服务重启导致任务中断，请重新发起清洗',
                        updated_at = ?
                    WHERE status IN ('queued', 'running')
                    """,
                    (now,),
                )
            finally:
                conn.close()
        except Exception:
            pass

    def _persist_job(self, job: DocCleanJob) -> None:
        try:
            conn = connect_sqlite(self._db_path)
            try:
                conn.execute(
                    """
                    INSERT INTO doc_clean_jobs (
                        job_id, user_id, page_id, source_version_id, target_version_id,
                        status, phase, stage, instruction, done_chunks, total_chunks,
                        marks_total, marks_matched, retry_count, warning, error,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(job_id) DO UPDATE SET
                        source_version_id = excluded.source_version_id,
                        target_version_id = excluded.target_version_id,
                        status = excluded.status,
                        phase = excluded.phase,
                        stage = excluded.stage,
                        done_chunks = excluded.done_chunks,
                        total_chunks = excluded.total_chunks,
                        marks_total = excluded.marks_total,
                        marks_matched = excluded.marks_matched,
                        retry_count = excluded.retry_count,
                        warning = excluded.warning,
                        error = excluded.error,
                        updated_at = excluded.updated_at
                    """,
                    (
                        job.job_id,
                        job.user_id,
                        job.page_id,
                        job.source_version_id,
                        job.target_version_id,
                        job.status,
                        job.phase,
                        job.stage,
                        job.instruction,
                        job.done_chunks,
                        job.total_chunks,
                        job.marks_total,
                        job.marks_matched,
                        job.retry_count,
                        job.warning,
                        job.error,
                        int(job.created_at),
                        int(job.updated_at),
                    ),
                )
            finally:
                conn.close()
        except Exception:
            pass

    @staticmethod
    def _row_to_job_dict(row: Any) -> dict[str, Any]:
        return {
            "jobId": str(row["job_id"]),
            "pageId": str(row["page_id"]),
            "sourceVersionId": str(row["source_version_id"] or ""),
            "targetVersionId": str(row["target_version_id"] or ""),
            "status": str(row["status"]),
            "phase": str(row["phase"] or row["status"]),
            "stage": str(row["stage"] or ""),
            "instruction": str(row["instruction"] or ""),
            "doneChunks": int(row["done_chunks"] or 0),
            "totalChunks": int(row["total_chunks"] or 0),
            "marksTotal": int(row["marks_total"] or 0),
            "marksMatched": int(row["marks_matched"] or 0),
            "retryCount": int(row["retry_count"] or 0),
            "warning": str(row["warning"] or ""),
            "error": str(row["error"] or ""),
            "createdAt": int(row["created_at"] or 0),
            "updatedAt": int(row["updated_at"] or 0),
        }

    # ── Version archive ─────────────────────────────────────────────────────

    def _collect_page_marks(self, user_id: int, page_id: str) -> list[dict[str, Any]]:
        rows, _ = self._threads.list_threads(user_id, page_id=page_id, limit=200, offset=0)
        marks: list[dict[str, Any]] = []
        for t in rows:
            quote = (t.quote_text or "").strip()
            if not quote:
                continue
            marks.append(
                {
                    "id": t.id,
                    "kind": "thread",
                    "quote": quote,
                    "heading": t.heading_context or "",
                    "color": t.color or "yellow",
                    "status": t.status or "note",
                }
            )
        return marks

    def _get_page_markdown(self, rec: Any) -> str:
        if rec.markdown_body and rec.markdown_body.strip():
            return rec.markdown_body
        article = rec.data.get("article") if isinstance(rec.data, dict) else None
        if isinstance(article, dict) and isinstance(article.get("markdown"), str):
            return article["markdown"]
        return ""

    def ensure_initial_version(self, user_id: int, page_id: str) -> dict[str, Any] | None:
        rec = self._pages.get_page(user_id, page_id)
        if rec is None:
            raise ServiceError(404, "文档不存在")

        conn = connect_sqlite(self._db_path)
        try:
            existing = conn.execute(
                """
                SELECT * FROM document_versions
                WHERE user_id = ? AND page_id = ?
                ORDER BY version_no DESC
                LIMIT 1
                """,
                (user_id, page_id),
            ).fetchone()
            if existing is not None:
                return self._row_to_version_summary(existing)
        finally:
            conn.close()

        md = self._get_page_markdown(rec)
        if not md.strip():
            return None
        stage, label = infer_initial_version_meta(rec.source_type, md)
        marks = self._collect_page_marks(user_id, page_id)
        return self.record_version(
            user_id,
            page_id,
            stage=stage,
            step_label=label,
            markdown_body=md,
            instruction="",
            parent_version_id="",
            annotations_snapshot=marks,
        )

    def record_version(
        self,
        user_id: int,
        page_id: str,
        *,
        stage: str,
        step_label: str,
        markdown_body: str,
        instruction: str = "",
        parent_version_id: str = "",
        annotations_snapshot: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        sha = _sha256(markdown_body)
        now = _now_ts()
        vid = uuid.uuid4().hex
        snap_json = json.dumps(annotations_snapshot or [], ensure_ascii=False)

        conn = connect_sqlite(self._db_path)
        try:
            conn.execute("BEGIN IMMEDIATE")
            last = conn.execute(
                """
                SELECT id, version_no, content_sha256 FROM document_versions
                WHERE user_id = ? AND page_id = ?
                ORDER BY version_no DESC
                LIMIT 1
                """,
                (user_id, page_id),
            ).fetchone()
            next_no = int(last["version_no"]) + 1 if last is not None else 1
            parent_id = parent_version_id or (str(last["id"]) if last is not None else "")
            conn.execute(
                """
                INSERT INTO document_versions (
                    id, user_id, page_id, version_no, parent_version_id,
                    stage, step_label, instruction, markdown_body, content_sha256,
                    annotations_snapshot_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    vid,
                    user_id,
                    page_id,
                    next_no,
                    parent_id,
                    stage,
                    step_label,
                    instruction,
                    markdown_body,
                    sha,
                    snap_json,
                    now,
                ),
            )
            conn.execute("COMMIT")
        except Exception:
            conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

        return {
            "id": vid,
            "pageId": page_id,
            "versionNo": next_no,
            "parentVersionId": parent_id,
            "stage": stage,
            "stepLabel": step_label,
            "instruction": instruction,
            "contentSha256": sha,
            "charCount": _non_ws_len(markdown_body),
            "annotationsCount": len(annotations_snapshot or []),
            "createdAt": now,
        }

    @staticmethod
    def _row_to_version_summary(row: Any, current_sha: str = "") -> dict[str, Any]:
        try:
            snap = json.loads(row["annotations_snapshot_json"] or "[]")
        except Exception:
            snap = []
        sha = str(row["content_sha256"] or "")
        return {
            "id": str(row["id"]),
            "pageId": str(row["page_id"]),
            "versionNo": int(row["version_no"]),
            "parentVersionId": str(row["parent_version_id"] or ""),
            "stage": str(row["stage"] or "markdown"),
            "stepLabel": str(row["step_label"] or ""),
            "instruction": str(row["instruction"] or ""),
            "contentSha256": sha,
            "charCount": _non_ws_len(str(row["markdown_body"] or "")),
            "annotationsCount": len(snap) if isinstance(snap, list) else 0,
            "createdAt": int(row["created_at"] or 0),
            "isCurrent": bool(current_sha and sha == current_sha),
        }

    def list_versions(self, user_id: int, raw_page_id: str) -> dict[str, Any]:
        try:
            page_id = validate_page_id(raw_page_id)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc

        rec = self._pages.get_page(user_id, page_id)
        if rec is None:
            raise ServiceError(404, "文档不存在")

        self.ensure_initial_version(user_id, page_id)
        current_md = self._get_page_markdown(rec)
        current_sha = _sha256(current_md) if current_md else ""

        conn = connect_sqlite(self._db_path)
        try:
            rows = conn.execute(
                """
                SELECT * FROM document_versions
                WHERE user_id = ? AND page_id = ?
                ORDER BY version_no ASC
                """,
                (user_id, page_id),
            ).fetchall()
        finally:
            conn.close()

        versions = [self._row_to_version_summary(r, current_sha) for r in rows]
        current_version_id = ""
        # Pick the latest version matching current_sha, or fallback to latest version
        for v in reversed(versions):
            if v["isCurrent"]:
                current_version_id = v["id"]
                break
        if not current_version_id and versions:
            current_version_id = versions[-1]["id"]
            versions[-1]["isCurrent"] = True
        else:
            for v in versions:
                v["isCurrent"] = v["id"] == current_version_id

        return {
            "pageId": page_id,
            "currentVersionId": current_version_id,
            "versions": versions,
        }

    def get_version(self, user_id: int, raw_page_id: str, version_id: str) -> dict[str, Any]:
        try:
            page_id = validate_page_id(raw_page_id)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc

        rec = self._pages.get_page(user_id, page_id)
        if rec is None:
            raise ServiceError(404, "文档不存在")

        conn = connect_sqlite(self._db_path)
        try:
            row = conn.execute(
                """
                SELECT * FROM document_versions
                WHERE user_id = ? AND page_id = ? AND id = ?
                """,
                (user_id, page_id, version_id),
            ).fetchone()
        finally:
            conn.close()

        if row is None:
            raise ServiceError(404, "指定版本不存在")

        current_sha = _sha256(self._get_page_markdown(rec))
        summary = self._row_to_version_summary(row, current_sha)
        try:
            snap = json.loads(row["annotations_snapshot_json"] or "[]")
        except Exception:
            snap = []
        summary["markdownBody"] = str(row["markdown_body"] or "")
        summary["annotationsSnapshot"] = snap if isinstance(snap, list) else []
        return summary

    def _apply_markdown_to_page(
        self,
        user_id: int,
        page_id: str,
        markdown_body: str,
        quote_updates: dict[str, str] | None = None,
    ) -> None:
        rec = self._pages.get_page(user_id, page_id)
        if rec is None:
            raise ServiceError(404, "文档不存在")

        data = dict(rec.data) if isinstance(rec.data, dict) else {}
        article = data.get("article")
        if isinstance(article, dict):
            article = dict(article)
            article["markdown"] = markdown_body
            data["article"] = article

        sha = _sha256(markdown_body)
        now = _now_ts()
        conn = connect_sqlite(self._db_path)
        try:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute(
                """
                UPDATE pages
                SET markdown_body = ?,
                    content_sha256 = ?,
                    data_json = ?,
                    revision = revision + 1,
                    updated_at = ?
                WHERE user_id = ? AND page_id = ?
                """,
                (
                    markdown_body,
                    sha,
                    json.dumps(data, ensure_ascii=False),
                    now,
                    user_id,
                    page_id,
                ),
            )
            # Refresh FTS entry
            conn.execute(
                "DELETE FROM pages_fts WHERE user_id = ? AND page_id = ?",
                (user_id, page_id),
            )
            conn.execute(
                "INSERT INTO pages_fts (user_id, page_id, title, url, body) VALUES (?, ?, ?, ?, ?)",
                (user_id, page_id, rec.title, rec.url, markdown_body),
            )
            if quote_updates:
                for thread_id, new_quote in quote_updates.items():
                    conn.execute(
                        """
                        UPDATE annotation_threads
                        SET quote_text = ?, updated_at = ?
                        WHERE id = ? AND user_id = ? AND page_id = ?
                        """,
                        (new_quote, now, thread_id, user_id, page_id),
                    )
            conn.execute("COMMIT")
        except Exception:
            conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    def activate_version(self, user_id: int, raw_page_id: str, version_id: str) -> dict[str, Any]:
        ver = self.get_version(user_id, raw_page_id, version_id)
        page_id = ver["pageId"]
        quote_updates: dict[str, str] = {}
        for item in ver.get("annotationsSnapshot") or []:
            if isinstance(item, dict) and item.get("id") and item.get("quote"):
                quote_updates[str(item["id"])] = str(item["quote"])
        self._apply_markdown_to_page(
            user_id,
            page_id,
            ver["markdownBody"],
            quote_updates=quote_updates or None,
        )
        return self.list_versions(user_id, page_id)

    # ── Async AI Clean Job ──────────────────────────────────────────────────

    def submit_clean_job(
        self,
        user_id: int,
        raw_page_id: str,
        *,
        instruction: str = "",
        base_version_id: str = "",
        deepseek_api_key: str | None = None,
        deepseek_model: str | None = None,
        deepseek_base_url: str | None = None,
        step_label: str = "",
    ) -> dict[str, Any]:
        try:
            page_id = validate_page_id(raw_page_id)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc

        rec = self._pages.get_page(user_id, page_id)
        if rec is None:
            raise ServiceError(404, "文档不存在")

        api_key = (deepseek_api_key or self._settings.deepseek_api_key or "").strip()
        if not api_key and self._caller is None:
            raise ServiceError(400, "服务端未配置 DeepSeek API Key，无法启动 AI 清洗")
        model = (deepseek_model or self._settings.deepseek_model or DEFAULT_DEEPSEEK_MODEL).strip()
        base_url = (deepseek_base_url or self._settings.deepseek_base_url or DEFAULT_DEEPSEEK_BASE_URL).strip()

        # Ensure initial archive exists before cleaning
        self.ensure_initial_version(user_id, page_id)

        if base_version_id:
            source_ver = self.get_version(user_id, page_id, base_version_id)
            source_md = source_ver["markdownBody"]
            resolved_source_vid = source_ver["id"]
        else:
            versions_info = self.list_versions(user_id, page_id)
            resolved_source_vid = versions_info["currentVersionId"]
            source_md = self._get_page_markdown(rec)

        if not source_md.strip():
            raise ServiceError(400, "该文档暂无可清洗的 Markdown 正文")

        # Prevent duplicate running clean job on same document
        with self._lock:
            for existing in self._jobs.values():
                if existing.user_id == user_id and existing.page_id == page_id and existing.status in {"queued", "running"}:
                    return existing.to_dict()

        marks = self._collect_page_marks(user_id, page_id)
        job = DocCleanJob(
            job_id=uuid.uuid4().hex,
            user_id=user_id,
            page_id=page_id,
            source_version_id=resolved_source_vid,
            instruction=instruction.strip(),
            marks_total=len(marks),
        )
        with self._lock:
            self._jobs[job.job_id] = job
        self._persist_job(job)

        self._executor.submit(
            self._run_job,
            job,
            rec.title,
            rec.source_type,
            source_md,
            marks,
            api_key,
            model,
            base_url,
            step_label.strip(),
        )
        return job.to_dict()

    def get_job(self, user_id: int, job_id: str) -> dict[str, Any]:
        with self._lock:
            job = self._jobs.get(job_id)
            if job is not None:
                if job.user_id != user_id:
                    raise ServiceError(404, "清洗任务不存在")
                return job.to_dict()
        conn = connect_sqlite(self._db_path)
        try:
            row = conn.execute(
                "SELECT * FROM doc_clean_jobs WHERE job_id = ? AND user_id = ?",
                (job_id, user_id),
            ).fetchone()
        finally:
            conn.close()
        if row is None:
            raise ServiceError(404, "清洗任务不存在")
        return self._row_to_job_dict(row)

    def list_jobs(self, user_id: int, raw_page_id: str, limit: int = 20) -> list[dict[str, Any]]:
        try:
            page_id = validate_page_id(raw_page_id)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc

        conn = connect_sqlite(self._db_path)
        try:
            rows = conn.execute(
                """
                SELECT * FROM doc_clean_jobs
                WHERE user_id = ? AND page_id = ?
                ORDER BY created_at DESC
                LIMIT ?
                """,
                (user_id, page_id, max(1, min(limit, 50))),
            ).fetchall()
        finally:
            conn.close()

        merged: dict[str, dict[str, Any]] = {str(r["job_id"]): self._row_to_job_dict(r) for r in rows}
        with self._lock:
            for job in self._jobs.values():
                if job.user_id == user_id and job.page_id == page_id:
                    merged[job.job_id] = job.to_dict()
        return sorted(merged.values(), key=lambda x: x["createdAt"], reverse=True)[:limit]

    # ── LLM invocation & worker ─────────────────────────────────────────────

    def _call_llm(
        self,
        *,
        base_url: str,
        api_key: str,
        model: str,
        system_prompt: str,
        user_prompt: str,
        max_tokens: int = DEFAULT_CLEAN_MAX_TOKENS,
    ) -> str:
        if self._caller is not None:
            return self._caller(
                base_url=base_url,
                api_key=api_key,
                model=model,
                system_prompt=system_prompt,
                user_prompt=user_prompt,
                max_tokens=max_tokens,
            )
        endpoint = base_url.rstrip("/") + "/v1/chat/completions"
        payload = json.dumps(
            {
                "model": model,
                "messages": [
                    {"role": "system", "content": sanitize_text(system_prompt)},
                    {"role": "user", "content": sanitize_text(user_prompt)},
                ],
                "temperature": 0.2,
                "max_tokens": max_tokens,
            },
            ensure_ascii=False,
        ).encode("utf-8")
        req = urllib.request.Request(
            endpoint,
            data=payload,
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=240) as resp:
                data = json.loads(resp.read().decode("utf-8", errors="replace"))
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")[:300]
            raise RuntimeError(f"DeepSeek HTTP {exc.code}: {detail}") from exc
        choices = data.get("choices") or []
        if not choices:
            raise RuntimeError("DeepSeek 返回空结果")
        content = ((choices[0].get("message") or {}).get("content") or "").strip()
        # Strip accidental outer markdown fences
        if content.startswith("```"):
            content = re.sub(r"^```[a-zA-Z0-9_-]*\n?", "", content)
            content = re.sub(r"\n?```$", "", content).strip()
        return content

    def _set_job_state(
        self,
        job: DocCleanJob,
        *,
        status: str | None = None,
        phase: str | None = None,
        stage: str | None = None,
        done_chunks: int | None = None,
        total_chunks: int | None = None,
        marks_matched: int | None = None,
        retry_count: int | None = None,
        warning: str | None = None,
    ) -> None:
        with self._lock:
            if status is not None:
                job.status = status
            if phase is not None:
                job.phase = phase
            if stage is not None:
                job.stage = stage
            if done_chunks is not None:
                job.done_chunks = done_chunks
            if total_chunks is not None:
                job.total_chunks = total_chunks
            if marks_matched is not None:
                job.marks_matched = marks_matched
            if retry_count is not None:
                job.retry_count = retry_count
            if warning is not None:
                job.warning = warning
            job.updated_at = time.time()
        self._persist_job(job)

    def _clean_markdown_pass(
        self,
        job: DocCleanJob,
        *,
        title: str,
        source_type: str,
        source_md: str,
        marks: list[dict[str, Any]],
        api_key: str,
        model: str,
        base_url: str,
        retry_feedback: str = "",
    ) -> str:
        strip_ts_by_user = bool(NO_TIMESTAMP_INTENT_RE.search(job.instruction or ""))

        # Fast path for short documents: single-shot full clean without extra blueprint call
        if len(source_md) <= SHORT_DOC_MAX_CHARS:
            self._set_job_state(
                job,
                status="running",
                phase="cleaning",
                total_chunks=1,
                done_chunks=0,
                stage="正在全量 AI 清洗（1/1）…",
            )
            prompt_parts = [
                f"文档标题：{title or '（未命名）'}",
                f"文档来源类型：{source_type}",
            ]
            if job.instruction:
                prompt_parts.extend(["", "【用户修改指令（最高优先级）】", job.instruction])
            if retry_feedback:
                prompt_parts.extend(["", "【上一次清洗校验未通过，请务必修正以下问题】", retry_feedback])
            if marks:
                marks_lines = "\n".join(f"- [{m['id']}] {m['quote']}" for m in marks)
                prompt_parts.extend(
                    ["", "【本文内已有用户标注（请务必保留这些语义内容，不要删漏）】", marks_lines]
                )
            prompt_parts.extend(["", "【待清洗 Markdown 原文】", source_md])

            out = self._call_llm(
                base_url=base_url,
                api_key=api_key,
                model=model,
                system_prompt=DOC_CLEAN_SYSTEM_PROMPT,
                user_prompt="\n".join(prompt_parts),
                max_tokens=DEFAULT_CLEAN_MAX_TOKENS,
            )
            if not out:
                raise RuntimeError("AI 清洗返回为空")
            self._set_job_state(job, done_chunks=1, stage="正在全量 AI 清洗（1/1）…")
            return postprocess_cleaned_markdown(out.strip(), strip_timestamps=strip_ts_by_user)

        # Long document path: Stage 1 full-doc blueprint planning -> Stage 2 chapter-boundary generation
        header_meta, reference_section, main_body = extract_reference_and_body(source_md)
        blocks = index_markdown_blocks(main_body)

        self._set_job_state(
            job,
            status="running",
            phase="planning",
            total_chunks=0,
            done_chunks=0,
            stage="第 1 步：正在通读全文并规划统一章节蓝图…",
        )

        blueprint: dict[str, Any] = {}
        blueprint_guide = ""
        try:
            bp_input = build_blueprint_input(
                blocks,
                header_meta=header_meta,
                reference_section=reference_section,
                max_chars=BLUEPRINT_INPUT_MAX_CHARS,
            )
            bp_parts = [
                f"文档标题：{title or '（未命名）'}",
                f"文档来源类型：{source_type}",
                f"正文共切分为 {len(blocks)} 个编号块（[B001] 至 [B{len(blocks):03d}]）。",
            ]
            if job.instruction:
                bp_parts.extend(["", "【用户修改指令（最高优先级）】", job.instruction])
            if retry_feedback:
                bp_parts.extend(["", "【上一次清洗校验未通过，规划时请避免以下问题】", retry_feedback])
            bp_parts.extend(["", bp_input])

            bp_raw = self._call_llm(
                base_url=base_url,
                api_key=api_key,
                model=model,
                system_prompt=DOC_BLUEPRINT_SYSTEM_PROMPT,
                user_prompt="\n".join(bp_parts),
                max_tokens=4096,
            )
            blueprint = _parse_blueprint_json(bp_raw)
            blueprint_guide = _format_blueprint_guide(blueprint)
        except Exception:
            blueprint = {}
            blueprint_guide = ""

        strip_timestamps = strip_ts_by_user or (blueprint.get("include_timestamps") is False)
        batches = build_chapter_batches(
            blocks,
            blueprint,
            reference_section=reference_section,
            max_chunk_chars=CHAPTER_CHUNK_MAX_CHARS,
        )

        # Graceful fallback to plain chunking if blueprint returned no valid chapters
        if not batches:
            fallback_chunks = split_markdown_chunks(main_body or source_md, max_chars=CHAPTER_CHUNK_MAX_CHARS)
            batches = [
                {
                    "chapter_index": i + 1,
                    "chapter_total": len(fallback_chunks),
                    "part_index": 1,
                    "part_total": 1,
                    "title": "",
                    "subsections": [],
                    "reference_notes": "",
                    "reference_slice": _extract_reference_slice_for_text(reference_section, ch),
                    "text": ch,
                }
                for i, ch in enumerate(fallback_chunks)
            ]

        total_batches = len(batches)
        self._set_job_state(
            job,
            status="running",
            phase="cleaning",
            total_chunks=total_batches,
            done_chunks=0,
            stage=f"第 2 步：正在按蓝图分章清洗（0/{total_batches}）…",
        )

        # Shared prefix across chapter calls to maximize LLM prompt caching
        shared_prefix_parts = [
            f"文档标题：{title or '（未命名）'}",
            f"文档来源类型：{source_type}",
        ]
        if job.instruction:
            shared_prefix_parts.extend(["", "【用户修改指令（最高优先级）】", job.instruction])
        if blueprint_guide:
            shared_prefix_parts.extend(["", "【全篇统一蓝图（必须严格遵守）】", blueprint_guide])
        if retry_feedback:
            shared_prefix_parts.extend(["", "【上一次清洗校验未通过，请务必修正以下问题】", retry_feedback])
        shared_prefix = "\n".join(shared_prefix_parts)

        cleaned_parts: list[str] = []
        prev_tail = ""
        for idx, batch in enumerate(batches):
            chunk_text = batch["text"]
            chunk_marks = [m for m in marks if _quote_exists_in_markdown(m["quote"], chunk_text)]
            prompt_parts = [shared_prefix]

            ch_title = batch["title"]
            if ch_title:
                if batch["part_index"] == 1:
                    prompt_parts.append(
                        f"\n【当前生成任务】第 {batch['chapter_index']}/{batch['chapter_total']} 章：《{ch_title}》"
                        + (f"（第 1/{batch['part_total']} 部分）" if batch["part_total"] > 1 else "")
                        + f"\n请以 `## {ch_title}` 开头输出本章内容。"
                    )
                else:
                    prompt_parts.append(
                        f"\n【当前生成任务】第 {batch['chapter_index']}/{batch['chapter_total']} 章《{ch_title}》的续段（第 {batch['part_index']}/{batch['part_total']} 部分）"
                        "\n请直接承接上一部分的正文与 `###` 小节，不要重复输出 `##` 大章标题。"
                    )
                if batch["subsections"]:
                    prompt_parts.append("本章规划的 `###` 小节参考：" + "、".join(batch["subsections"]))
                if batch["reference_notes"]:
                    prompt_parts.append("本章编排提示：" + batch["reference_notes"])
            else:
                prompt_parts.append(f"\n当前片段：第 {idx + 1} / {total_batches} 段")

            if batch["reference_slice"]:
                prompt_parts.extend(
                    [
                        "",
                        "【本章对应的官方时间轴/参考注释（请按用户指令融入标题、命名超链接或正文注释，勿单列时间轴列表）】",
                        batch["reference_slice"],
                    ]
                )
            if chunk_marks:
                marks_lines = "\n".join(f"- [{m['id']}] {m['quote']}" for m in chunk_marks)
                prompt_parts.extend(
                    ["", "【本段内已有用户标注（请务必保留这些语义内容，不要删漏）】", marks_lines]
                )
            if prev_tail:
                prompt_parts.extend(["", "【上一段结尾衔接参考（仅供上下文连贯，勿重复输出）】", prev_tail])
            prompt_parts.extend(["", "【本章待清洗原文】", chunk_text])

            out = self._call_llm(
                base_url=base_url,
                api_key=api_key,
                model=model,
                system_prompt=DOC_CLEAN_SYSTEM_PROMPT,
                user_prompt="\n".join(prompt_parts),
                max_tokens=DEFAULT_CLEAN_MAX_TOKENS,
            )
            if not out:
                raise RuntimeError(f"AI 清洗第 {idx + 1} 段返回为空")
            cleaned_parts.append(out.strip())
            prev_tail = out.strip()[-220:]
            label_suffix = f"：{ch_title[:16]}" if ch_title else ""
            self._set_job_state(
                job,
                done_chunks=idx + 1,
                stage=f"第 2 步：正在按蓝图分章清洗（{idx + 1}/{total_batches}{label_suffix}）…",
            )

        joined = "\n\n".join(cleaned_parts).strip()
        return postprocess_cleaned_markdown(
            joined,
            strip_timestamps=strip_timestamps,
            header_meta=header_meta,
        )

    def _align_marks_with_llm(
        self,
        *,
        cleaned_md: str,
        marks_to_align: list[dict[str, Any]],
        api_key: str,
        model: str,
        base_url: str,
        retry_feedback: str = "",
    ) -> dict[str, str]:
        if not marks_to_align:
            return {}
        marks_json = json.dumps(
            [{"id": m["id"], "old_quote": m["quote"]} for m in marks_to_align],
            ensure_ascii=False,
            indent=2,
        )
        # Keep context within reasonable bounds while preserving full doc for most docs
        doc_sample = cleaned_md if len(cleaned_md) <= 36000 else cleaned_md[:36000]
        parts = [
            "【待对齐的原标注列表】",
            marks_json,
        ]
        if retry_feedback:
            parts.extend(["", "【上一次对齐校验未通过，请针对性修正】", retry_feedback])
        parts.extend(["", "【清洗后的新 Markdown 正文】", doc_sample])

        raw = self._call_llm(
            base_url=base_url,
            api_key=api_key,
            model=model,
            system_prompt=MARK_ALIGN_SYSTEM_PROMPT,
            user_prompt="\n".join(parts),
            max_tokens=2048,
        )
        m = re.search(r"\{[\s\S]*\}", raw)
        if not m:
            return {}
        try:
            parsed = json.loads(m.group(0))
        except Exception:
            return {}
        out: dict[str, str] = {}
        for item in parsed.get("mappings") or []:
            if isinstance(item, dict) and item.get("id") and isinstance(item.get("new_quote"), str):
                out[str(item["id"])] = item["new_quote"].strip()
        return out

    def _run_job(
        self,
        job: DocCleanJob,
        title: str,
        source_type: str,
        source_md: str,
        marks: list[dict[str, Any]],
        api_key: str,
        model: str,
        base_url: str,
        step_label_override: str = "",
    ) -> None:
        try:
            cleaned_md = ""
            doc_feedback = ""
            for doc_attempt in range(MAX_DOC_CLEAN_RETRIES + 1):
                if doc_attempt > 0:
                    self._set_job_state(
                        job,
                        retry_count=job.retry_count + 1,
                        stage=f"正文完整性校验未通过，正在第 {doc_attempt} 次自动重试清洗…",
                    )
                cleaned_md = self._clean_markdown_pass(
                    job,
                    title=title,
                    source_type=source_type,
                    source_md=source_md,
                    marks=marks,
                    api_key=api_key,
                    model=model,
                    base_url=base_url,
                    retry_feedback=doc_feedback,
                )
                doc_ok, doc_errs, _ = verify_cleaned_document_and_marks(
                    original_markdown=source_md,
                    cleaned_markdown=cleaned_md,
                    old_marks=[],
                    mapped_quotes={},
                    instruction=job.instruction,
                )
                if doc_ok:
                    break
                doc_feedback = "；".join(doc_errs)

            # Annotation inheritance + verification (only if original doc has marks)
            valid_quote_map: dict[str, str] = {}
            warning_msg = ""
            if marks:
                self._set_job_state(
                    job,
                    phase="migrating_marks",
                    stage=f"正在继承并校验 {len(marks)} 条原文标注定位…",
                )
                mapped_quotes: dict[str, str] = {}
                # Fast path: verbatim surviving quotes
                unresolved: list[dict[str, Any]] = []
                for m in marks:
                    if _quote_exists_in_markdown(m["quote"], cleaned_md):
                        mapped_quotes[m["id"]] = m["quote"]
                    else:
                        unresolved.append(m)

                mark_feedback = ""
                for mark_attempt in range(MAX_MARK_ALIGN_RETRIES + 1):
                    if unresolved:
                        if mark_attempt > 0:
                            self._set_job_state(
                                job,
                                phase="verifying",
                                retry_count=job.retry_count + 1,
                                stage=f"标注定位校验未通过，正在第 {mark_attempt} 次自动重新对齐…",
                            )
                        aligned = self._align_marks_with_llm(
                            cleaned_md=cleaned_md,
                            marks_to_align=unresolved,
                            api_key=api_key,
                            model=model,
                            base_url=base_url,
                            retry_feedback=mark_feedback,
                        )
                        mapped_quotes.update(aligned)

                    self._set_job_state(
                        job,
                        phase="verifying",
                        stage="正在校验清洗后标注数量与正文匹配度…",
                    )
                    ok, errs, valid_quote_map = verify_cleaned_document_and_marks(
                        original_markdown=source_md,
                        cleaned_markdown=cleaned_md,
                        old_marks=marks,
                        mapped_quotes=mapped_quotes,
                        instruction=job.instruction,
                    )
                    self._set_job_state(job, marks_matched=len(valid_quote_map))
                    if ok:
                        break
                    unresolved = [m for m in marks if m["id"] not in valid_quote_map]
                    mark_feedback = "；".join(errs)

                if len(valid_quote_map) < len(marks):
                    missed = len(marks) - len(valid_quote_map)
                    warning_msg = f"已完成清洗，其中 {len(valid_quote_map)}/{len(marks)} 条标注成功继承定位，{missed} 条保留原引文在右侧栏（可切回上一版对照）。"

            # Save new version + apply to page
            self._set_job_state(job, phase="saving", stage="正在保存新版本并更新文档…")
            new_marks_snapshot = [
                {
                    **m,
                    "quote": valid_quote_map.get(m["id"], m["quote"]),
                }
                for m in marks
            ]
            # Decide label based on existing versions
            step_label = step_label_override or ("AI 重新清洗" if job.instruction else "AI 清洗")
            new_ver = self.record_version(
                job.user_id,
                job.page_id,
                stage="cleaned",
                step_label=step_label,
                markdown_body=cleaned_md,
                instruction=job.instruction,
                parent_version_id=job.source_version_id,
                annotations_snapshot=new_marks_snapshot,
            )
            self._apply_markdown_to_page(
                job.user_id,
                job.page_id,
                cleaned_md,
                quote_updates=valid_quote_map or None,
            )

            with self._lock:
                job.target_version_id = new_ver["id"]
                job.status = "done"
                job.phase = "done"
                job.warning = warning_msg
                job.stage = (
                    f"AI 清洗完成（v{new_ver['versionNo']}，{new_ver['charCount']} 字）"
                    if not warning_msg
                    else warning_msg
                )
                job.updated_at = time.time()
            self._persist_job(job)
        except Exception as exc:
            with self._lock:
                job.status = "error"
                job.phase = "error"
                job.error = str(exc) or "AI 清洗失败"
                job.stage = "AI 清洗失败"
                job.updated_at = time.time()
            self._persist_job(job)
