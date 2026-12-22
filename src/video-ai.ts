import { subtitleTime, type SubtitleCue, type VideoTarget } from "./video-transcript";
import type { ArticleSnapshot, VideoMark } from "./model";

export const VIDEO_AI_SETTINGS_KEY = "localmark.videoAiSettings";

export type VideoAiSettings = {
  deepseekApiKey: string;
  deepseekModel: string;
  deepseekBaseUrl: string;
  asrServerUrl: string;
  autoUploadArticle: boolean;
};

export const DEFAULT_VIDEO_AI_SETTINGS: VideoAiSettings = {
  deepseekApiKey: "",
  deepseekModel: "deepseek-chat",
  deepseekBaseUrl: "https://api.deepseek.com",
  asrServerUrl: "",
  autoUploadArticle: false,
};

export type VideoArticleDraft = {
  videoKey: string;
  url: string;
  title: string;
  source: "official" | "asr";
  sourceLabel: string;
  markdown: string;
  updatedAt: string;
  wordCount: number;
  uploadedAt?: string;
};

export type CleanedParagraph = {
  index: number;
  time: number | null;
  heading: boolean;
  headingLevel?: 1 | 2 | 3;
  kind?: "paragraph" | "heading" | "speaker" | "divider" | "list";
  text: string;
};

export type CleanedSentence = {
  id: string;
  paragraphIndex: number;
  sentenceIndex: number;
  offsetInParagraph: number;
  start: number;
  end: number;
  text: string;
};

export function normalizeVideoAiSettings(raw: unknown): VideoAiSettings {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    deepseekApiKey: typeof o.deepseekApiKey === "string" ? o.deepseekApiKey.trim() : "",
    deepseekModel:
      typeof o.deepseekModel === "string" && o.deepseekModel.trim()
        ? o.deepseekModel.trim()
        : DEFAULT_VIDEO_AI_SETTINGS.deepseekModel,
    deepseekBaseUrl:
      typeof o.deepseekBaseUrl === "string" && o.deepseekBaseUrl.trim()
        ? o.deepseekBaseUrl.trim().replace(/\/+$/, "")
        : DEFAULT_VIDEO_AI_SETTINGS.deepseekBaseUrl,
    asrServerUrl:
      typeof o.asrServerUrl === "string" ? o.asrServerUrl.trim().replace(/\/+$/, "") : "",
    autoUploadArticle: Boolean(o.autoUploadArticle),
  };
}

export async function loadVideoAiSettings(): Promise<VideoAiSettings> {
  const values = await chrome.storage.local.get(VIDEO_AI_SETTINGS_KEY);
  return normalizeVideoAiSettings(values[VIDEO_AI_SETTINGS_KEY]);
}

export async function saveVideoAiSettings(settings: VideoAiSettings): Promise<VideoAiSettings> {
  const normalized = normalizeVideoAiSettings(settings);
  await chrome.storage.local.set({ [VIDEO_AI_SETTINGS_KEY]: normalized });
  return normalized;
}

export function videoTimestampUrl(baseUrl: string, seconds: number): string {
  const sec = Math.max(0, Math.floor(seconds));
  try {
    const u = new URL(baseUrl);
    if (/youtube\.com$/i.test(u.hostname)) {
      u.searchParams.set("t", `${sec}s`);
      return u.href;
    }
    if (/bilibili\.com$/i.test(u.hostname)) {
      u.searchParams.set("t", String(sec));
      return u.href;
    }
  } catch {
    // fall through
  }
  return baseUrl;
}

export function parseTimestampTag(tag: string): number | null {
  const m = tag.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  if (m[3] !== undefined) {
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  return Number(m[1]) * 60 + Number(m[2]);
}

export function sanitizeForJson(text: string): string {
  // Remove lone UTF-16 surrogates (e.g. from slicing emoji) and invalid control chars
  // that cause strict JSON parsers (like DeepSeek's Rust serde) to return HTTP 400.
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += text[i] + text[i + 1];
        i++;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) continue;
    if ((code >= 0x00 && code <= 0x08) || code === 0x0b || code === 0x0c || (code >= 0x0e && code <= 0x1f)) {
      continue;
    }
    out += text[i];
  }
  return out;
}

export function safeCodePointSlice(text: string, maxChars: number): string {
  return Array.from(sanitizeForJson(text)).slice(0, maxChars).join("");
}

export function chunkCues(cues: SubtitleCue[], chunkSeconds = 240): SubtitleCue[][] {
  if (!cues.length) return [];
  const chunks: SubtitleCue[][] = [];
  let current: SubtitleCue[] = [];
  let chunkStart = cues[0].start;
  for (const cue of cues) {
    if (current.length > 0 && cue.start - chunkStart >= chunkSeconds) {
      chunks.push(current);
      current = [];
      chunkStart = cue.start;
    }
    current.push(cue);
  }
  if (current.length) chunks.push(current);
  return chunks;
}

function snapToRealTimestamp(sec: number, validTimes: number[], minAllowed: number): number | null {
  if (!validTimes.length) return null;
  let best: number | null = null;
  let bestDist = Infinity;
  for (const t of validTimes) {
    if (t < minAllowed - 1) continue;
    const d = Math.abs(t - sec);
    if (d < bestDist) {
      bestDist = d;
      best = t;
    }
  }
  if (best === null || bestDist > 45) return null;
  return best;
}

/**
 * Validate and normalize paragraph-start timestamps against real cue timestamps,
 * enforcing strict monotonic order and zero timestamp hallucination.
 */
export function normalizeChunkTimestamps(
  rawMarkdown: string,
  chunk: SubtitleCue[],
  previousMaxTime = 0,
): { markdown: string; lastTime: number } {
  const validTimes = chunk.map((c) => Math.max(0, Math.floor(c.start)));
  let lastTime = previousMaxTime;
  const blocks = rawMarkdown
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  const out: string[] = [];
  for (const block of blocks) {
    // Strip markdown link wrapper if LLM already formatted [MM:SS](...)
    const m = block.match(/^(#{1,3}\s+)?\[(\d{1,2}:\d{2}(?::\d{2})?)\](?:\([^)]*\))?\s*([\s\S]*)$/);
    if (!m) {
      out.push(block);
      continue;
    }
    const headingPrefix = m[1] ?? "";
    const parsed = parseTimestampTag(m[2]);
    const rest = (m[3] ?? "").trim();
    if (parsed === null) {
      out.push(block);
      continue;
    }
    const snapped = snapToRealTimestamp(parsed, validTimes, lastTime);
    if (snapped !== null) {
      lastTime = Math.max(lastTime, snapped);
      out.push(`${headingPrefix}[${subtitleTime(snapped)}] ${rest}`.trim());
    } else {
      out.push(`${headingPrefix}${rest}`.trim());
    }
  }
  return { markdown: out.join("\n\n"), lastTime };
}

/**
 * Turn an uploaded video article snapshot (see buildVideoArticleSnapshot) back into plain
 * cleaned markdown. Devices without a local draft only have the synced snapshot, whose
 * `==highlight==` marks, `> [!note]` callouts and trailing excerpt section are re-rendered
 * from page.videoMarks and would otherwise show up as literal text.
 */
export function snapshotToCleanedMarkdown(markdown: string): string {
  const blocks = markdown.replace(/\r\n/g, "\n").split(/\n{2,}/);
  const kept: string[] = [];
  for (const raw of blocks) {
    const block = raw.trim();
    if (!block) continue;
    if (/^#{1,3}\s+原字幕摘录与批注\s*$/.test(block)) break;
    if (/^>\s*\[!note\]/i.test(block)) continue;
    kept.push(block.replace(/==([^=\n]+)==/g, "$1"));
  }
  return kept.join("\n\n");
}

export function parseCleanedParagraphs(markdown: string): CleanedParagraph[] {
  const blocks = markdown
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);

  const paragraphs: CleanedParagraph[] = [];
  for (const block of blocks) {
    if (/^<!--[\s\S]*-->$/.test(block)) continue;
    if (/^-{3,}$/.test(block)) {
      paragraphs.push({ index: paragraphs.length, time: null, heading: false, kind: "divider", text: "---" });
      continue;
    }
    const headingMatch = block.match(/^(#{1,3})\s+(.*)$/);
    if (headingMatch) {
      const level = Math.min(3, Math.max(1, headingMatch[1].length)) as 1 | 2 | 3;
      const inner = headingMatch[2].trim();
      const tsMatch = inner.match(/^\[(\d{1,2}:\d{2}(?::\d{2})?)\](?:\([^)]*\))?\s*(.*)$/);
      const trailingTsMatch = !tsMatch ? inner.match(/^(.*?)[（(](\d{1,2}:\d{2}(?::\d{2})?)[）)]\s*$/) : null;
      const time = tsMatch
        ? parseTimestampTag(tsMatch[1])
        : trailingTsMatch
          ? parseTimestampTag(trailingTsMatch[2])
          : null;
      const text = tsMatch ? tsMatch[2].trim() : inner;
      if (text) {
        paragraphs.push({
          index: paragraphs.length,
          time,
          heading: true,
          headingLevel: level,
          kind: "heading",
          text,
        });
      }
      continue;
    }
    const speakerMatch = block.match(/^\*\*([^*\n]{1,40})\*\*$/);
    if (speakerMatch) {
      paragraphs.push({
        index: paragraphs.length,
        time: null,
        heading: false,
        kind: "speaker",
        text: speakerMatch[1].trim(),
      });
      continue;
    }
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length >= 1 && lines.every((l) => /^[-*]\s+/.test(l))) {
      paragraphs.push({
        index: paragraphs.length,
        time: null,
        heading: false,
        kind: "list",
        text: lines.join("\n"),
      });
      continue;
    }
    const tsMatch = block.match(/^\[(\d{1,2}:\d{2}(?::\d{2})?)\](?:\([^)]*\))?\s*([\s\S]*)$/);
    if (tsMatch) {
      const time = parseTimestampTag(tsMatch[1]);
      const text = tsMatch[2].trim();
      if (text) {
        paragraphs.push({ index: paragraphs.length, time, heading: false, kind: "paragraph", text });
      }
      continue;
    }
    paragraphs.push({ index: paragraphs.length, time: null, heading: false, kind: "paragraph", text: block });
  }
  return paragraphs;
}

/**
 * Split each cleaned paragraph into punctuation-delimited sentences and map each sentence
 * to a monotonic [start, end] timestamp window within its paragraph's real [p.time, nextTime].
 * Works reliably for both Chinese originals and translated English->Chinese transcripts.
 */
export function buildCleanedSentences(
  paragraphs: CleanedParagraph[],
  totalDuration?: number,
): Map<number, CleanedSentence[]> {
  const result = new Map<number, CleanedSentence[]>();
  const timedIndices: Array<{ index: number; time: number }> = [];
  for (const p of paragraphs) {
    if (!p.heading && p.kind !== "speaker" && p.kind !== "divider" && p.kind !== "list" && p.time !== null) {
      timedIndices.push({ index: p.index, time: p.time });
    }
  }

  for (const p of paragraphs) {
    if (p.heading || p.kind === "speaker" || p.kind === "divider" || p.kind === "list" || p.time === null) continue;
    const pieces: Array<{ text: string; offset: number }> = [];
    const regex = /[^。！？!?；;]+[。！？!?；;”"’'）)】]*|[。！？!?；;]+/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(p.text)) !== null) {
      if (match[0]) pieces.push({ text: match[0], offset: match.index });
    }
    if (!pieces.length) pieces.push({ text: p.text, offset: 0 });

    const startBase = p.time ?? 0;
    const nextTimed = timedIndices.find((item) => item.index > p.index && item.time > startBase);
    const endBase = nextTimed
      ? nextTimed.time
      : totalDuration && totalDuration > startBase
        ? totalDuration
        : startBase + Math.max(15, Math.min(40, Math.round(p.text.length / 6)));
    const span = Math.max(1, endBase - startBase);
    const totalLen = Math.max(1, pieces.reduce((acc, item) => acc + item.text.trim().length, 0));

    let accLen = 0;
    const sentences: CleanedSentence[] = pieces.map((piece, sIdx) => {
      const len = Math.max(1, piece.text.trim().length);
      const sStart = startBase + (span * accLen) / totalLen;
      accLen += len;
      const sEnd = sIdx === pieces.length - 1 ? endBase : startBase + (span * accLen) / totalLen;
      return {
        id: `${p.index}:${sIdx}`,
        paragraphIndex: p.index,
        sentenceIndex: sIdx,
        offsetInParagraph: piece.offset,
        start: Number(sStart.toFixed(2)),
        end: Number(Math.max(sEnd, sStart + 0.2).toFixed(2)),
        text: piece.text,
      };
    });
    result.set(p.index, sentences);
  }
  return result;
}

export function activeCleanedSentenceId(
  sentenceMap: Map<number, CleanedSentence[]>,
  playbackTime: number,
): string | null {
  if (!Number.isFinite(playbackTime) || playbackTime < 0) return null;
  let fallback: string | null = null;
  for (const list of sentenceMap.values()) {
    for (const s of list) {
      if (playbackTime >= s.start && playbackTime < s.end) return s.id;
      if (playbackTime >= s.start) fallback = s.id;
    }
  }
  return fallback;
}

function normalizeMatchChars(text: string): string {
  return text.toLowerCase().replace(/[^\u4e00-\u9fff0-9a-z]/g, "");
}

function extractBigrams(normalized: string): Set<string> {
  const grams = new Set<string>();
  for (let i = 0; i < normalized.length - 1; i++) {
    grams.add(normalized.slice(i, i + 2));
  }
  return grams;
}

function scoreLocalTextMatch(sourceText: string, candidateText: string): { hits: number; recall: number } {
  const srcNorm = normalizeMatchChars(sourceText);
  const cjkCount = (srcNorm.match(/[\u4e00-\u9fff]/g) ?? []).length;
  if (cjkCount < 4) return { hits: 0, recall: 0 };
  const candNorm = normalizeMatchChars(candidateText);
  if (candNorm.length < 2) return { hits: 0, recall: 0 };
  const srcGrams = extractBigrams(srcNorm);
  const candGrams = extractBigrams(candNorm);
  if (!srcGrams.size || !candGrams.size) return { hits: 0, recall: 0 };
  let hits = 0;
  for (const g of srcGrams) {
    if (candGrams.has(g)) hits += 1;
  }
  const denom = Math.min(srcGrams.size, candGrams.size);
  return { hits, recall: denom > 0 ? hits / denom : 0 };
}

export type ResolvedCleanedMark = {
  mark: VideoMark;
  paragraphIndex: number;
  start: number;
  end: number;
  isLastSegment: boolean;
  sentenceId?: string;
};

/**
 * Map a timeline mark (`subtitle` or legacy `keyframe` not created directly on
 * `deepseek-article`) to the best-matching `CleanedSentence` using timestamp
 * interpolation plus optional Chinese local bigram refinement within +/- 1 paragraph.
 */
export function resolveTimeMarkInCleanedSentences(
  sentenceMap: Map<number, CleanedSentence[]>,
  mark: VideoMark,
): { paragraphIndex: number; start: number; end: number; sentenceId: string } | null {
  if (!Number.isFinite(mark.time) || mark.time < 0 || sentenceMap.size === 0) return null;
  const timedParagraphIndices = [...sentenceMap.keys()].sort((a, b) => a - b);
  let baseSentence: CleanedSentence | null = null;
  let firstSentence: CleanedSentence | null = null;
  let lastBefore: CleanedSentence | null = null;

  for (const pIdx of timedParagraphIndices) {
    const list = sentenceMap.get(pIdx) ?? [];
    for (const s of list) {
      if (!firstSentence) firstSentence = s;
      if (mark.time >= s.start && mark.time < s.end) {
        baseSentence = s;
        break;
      }
      if (mark.time >= s.start) {
        lastBefore = s;
      }
    }
    if (baseSentence) break;
  }

  const chosen = baseSentence ?? lastBefore ?? firstSentence;
  if (!chosen) return null;

  const sourceText = mark.text.trim();
  if (sourceText) {
    const pos = timedParagraphIndices.indexOf(chosen.paragraphIndex);
    const nearbyIndices = timedParagraphIndices.slice(Math.max(0, pos - 1), pos + 2);
    const baseScore = scoreLocalTextMatch(sourceText, chosen.text);
    let bestSentence = chosen;
    let bestScore = baseScore;
    for (const pIdx of nearbyIndices) {
      for (const cand of sentenceMap.get(pIdx) ?? []) {
        const sc = scoreLocalTextMatch(sourceText, cand.text);
        if (
          sc.hits >= 2 &&
          sc.recall >= 0.25 &&
          (sc.recall > bestScore.recall + 0.05 ||
            (Math.abs(sc.recall - bestScore.recall) <= 0.05 && sc.hits > bestScore.hits))
        ) {
          bestScore = sc;
          bestSentence = cand;
        }
      }
    }
    return {
      paragraphIndex: bestSentence.paragraphIndex,
      start: bestSentence.offsetInParagraph,
      end: bestSentence.offsetInParagraph + bestSentence.text.length,
      sentenceId: bestSentence.id,
    };
  }

  return {
    paragraphIndex: chosen.paragraphIndex,
    start: chosen.offsetInParagraph,
    end: chosen.offsetInParagraph + chosen.text.length,
    sentenceId: chosen.id,
  };
}

/**
 * Resolve all marks visible in cleaned-article mode (both direct `deepseek-article`
 * marks and timeline `subtitle` / `keyframe` marks mapped onto cleaned sentences).
 */
export function resolveCleanedMarksByParagraph(
  paragraphs: CleanedParagraph[],
  sentenceMap: Map<number, CleanedSentence[]>,
  marks: VideoMark[],
): Map<number, ResolvedCleanedMark[]> {
  const byParagraph = new Map<number, ResolvedCleanedMark[]>();
  const push = (item: ResolvedCleanedMark) => {
    const list = byParagraph.get(item.paragraphIndex) ?? [];
    list.push(item);
    byParagraph.set(item.paragraphIndex, list);
  };

  for (const mark of marks) {
    if (mark.trackId === "deepseek-article") {
      for (const p of paragraphs) {
        if (p.heading || p.kind === "speaker" || p.kind === "divider" || p.kind === "list") continue;
        const resolved = resolveArticleMarkInParagraph(p, mark);
        if (resolved) {
          push({
            mark,
            paragraphIndex: p.index,
            start: resolved.start,
            end: resolved.end,
            isLastSegment: resolved.isLastSegment,
          });
        }
      }
    } else if (mark.kind === "subtitle" || mark.kind === "keyframe") {
      const mapped = resolveTimeMarkInCleanedSentences(sentenceMap, mark);
      if (mapped) {
        push({
          mark,
          paragraphIndex: mapped.paragraphIndex,
          start: mapped.start,
          end: mapped.end,
          isLastSegment: true,
          sentenceId: mapped.sentenceId,
        });
      }
    }
  }

  for (const list of byParagraph.values()) {
    list.sort((a, b) => a.start - b.start || a.mark.time - b.mark.time);
  }
  return byParagraph;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export type CleanedSelectionSegment = {
  paragraph: CleanedParagraph;
  startOffset: number;
  endOffset: number;
  text: string;
};

/**
 * Extract ordered paragraph text segments intersecting a DOM Range inside `.cleaned-article`.
 * Clamps the Range to each `.cleaned-text` element so timestamp buttons, margins, headings,
 * and empty boundary intersections are excluded cleanly.
 */
export function extractCleanedSelectionSegments(
  articleEl: ParentNode,
  paragraphs: CleanedParagraph[],
  range: Range,
): CleanedSelectionSegment[] {
  const doc = articleEl.ownerDocument ?? document;
  const segments: CleanedSelectionSegment[] = [];

  for (const p of paragraphs) {
    if (p.heading || p.kind === "speaker" || p.kind === "divider" || p.kind === "list") continue;
    const paraEl = articleEl.querySelector<HTMLElement>(`.cleaned-para[data-para-index="${p.index}"]`);
    const textHost = paraEl?.querySelector<HTMLElement>(".cleaned-text");
    if (!textHost) continue;
    let intersects = false;
    try {
      intersects = range.intersectsNode(textHost);
    } catch {
      intersects = false;
    }
    if (!intersects) continue;

    try {
      const hostRange = doc.createRange();
      hostRange.selectNodeContents(textHost);
      const sub = doc.createRange();
      if (range.compareBoundaryPoints(Range.START_TO_START, hostRange) > 0) {
        sub.setStart(range.startContainer, range.startOffset);
      } else {
        sub.setStart(textHost, 0);
      }
      if (range.compareBoundaryPoints(Range.END_TO_END, hostRange) < 0) {
        sub.setEnd(range.endContainer, range.endOffset);
      } else {
        sub.setEnd(textHost, textHost.childNodes.length);
      }
      const raw = sub.toString();
      const trimmed = raw.trim();
      if (!trimmed) continue;

      const pre = doc.createRange();
      pre.selectNodeContents(textHost);
      pre.setEnd(sub.startContainer, sub.startOffset);
      const leadingTrim = raw.length - raw.trimStart().length;
      let startOffset = pre.toString().length + leadingTrim;
      if (p.text.slice(startOffset, startOffset + trimmed.length) !== trimmed) {
        const fallback = p.text.indexOf(trimmed);
        if (fallback < 0) continue;
        startOffset = fallback;
      }
      segments.push({
        paragraph: p,
        startOffset,
        endOffset: startOffset + trimmed.length,
        text: trimmed,
      });
    } catch {
      // Ignore ranges that cannot be clamped to this paragraph.
    }
  }

  return segments;
}

/**
 * Resolve the character range [start, end) of a `deepseek-article` VideoMark
 * inside a single cleaned paragraph. Supports single-paragraph marks, structured
 * multi-paragraph marks (from.index .. to.index), and legacy multi-paragraph marks.
 */
export function resolveArticleMarkInParagraph(
  p: CleanedParagraph,
  mark: VideoMark,
): { start: number; end: number; isLastSegment: boolean } | null {
  const quote = mark.text.trim();
  if (!quote) return null;

  if (quote.includes("\n")) {
    const parts = quote
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 1) {
      const fromIdx = mark.from?.index;
      const toIdx = mark.to?.index;
      const isStructuredRange =
        typeof fromIdx === "number" &&
        typeof toIdx === "number" &&
        fromIdx < toIdx &&
        mark.from?.text.trim() !== quote;

      if (isStructuredRange) {
        if (p.index < fromIdx || p.index > toIdx) return null;
        if (p.index === fromIdx) {
          const seg = mark.from!.text.trim() || parts[0];
          const idx = p.text.endsWith(seg) ? p.text.length - seg.length : p.text.indexOf(seg);
          return idx >= 0 ? { start: idx, end: idx + seg.length, isLastSegment: false } : null;
        }
        if (p.index === toIdx) {
          const seg = mark.to!.text.trim() || parts[parts.length - 1];
          const idx = p.text.startsWith(seg) ? 0 : p.text.indexOf(seg);
          return idx >= 0 ? { start: idx, end: idx + seg.length, isLastSegment: true } : null;
        }
        for (let i = 1; i < parts.length - 1; i++) {
          const seg = parts[i];
          const idx = p.text.indexOf(seg);
          if (idx >= 0) {
            return { start: idx, end: idx + seg.length, isLastSegment: false };
          }
        }
        return null;
      }

      // Legacy fallback: cross-paragraph marks saved when from.index was the mouseup
      // paragraph and from.text held the full multi-paragraph quote.
      if (typeof fromIdx === "number" && Math.abs(p.index - fromIdx) <= parts.length + 2) {
        const firstPart = parts[0];
        const lastPart = parts[parts.length - 1];
        if (firstPart.length >= 2 && p.text.endsWith(firstPart)) {
          return { start: p.text.length - firstPart.length, end: p.text.length, isLastSegment: false };
        }
        if (lastPart.length >= 2 && p.text.startsWith(lastPart)) {
          return { start: 0, end: lastPart.length, isLastSegment: true };
        }
        for (let i = 1; i < parts.length - 1; i++) {
          const seg = parts[i];
          if (seg.length >= 2 && p.text === seg) {
            return { start: 0, end: p.text.length, isLastSegment: false };
          }
        }
      }
      return null;
    }
  }

  if (mark.from?.index === p.index && typeof mark.to?.index === "number") {
    const exactAt = mark.to.index;
    if (p.text.slice(exactAt, exactAt + quote.length) === quote) {
      return { start: exactAt, end: exactAt + quote.length, isLastSegment: true };
    }
  }
  const fallbackIdx = p.text.indexOf(quote);
  if (fallbackIdx >= 0 && mark.from?.index === p.index) {
    return { start: fallbackIdx, end: fallbackIdx + quote.length, isLastSegment: true };
  }
  return null;
}

/**
 * Convert internal cleaned markdown (`[MM:SS] paragraph`) into cloud/Web-ready
 * ArticleSnapshot markdown with clickable timestamp links and merged highlights/notes.
 */
export function buildVideoArticleSnapshot(options: {
  title: string;
  url: string;
  author?: string;
  site?: VideoTarget["site"];
  cleanedMarkdown: string;
  marks?: VideoMark[];
}): ArticleSnapshot {
  const paragraphs = parseCleanedParagraphs(options.cleanedMarkdown);
  const sentenceMap = buildCleanedSentences(paragraphs);
  const marks = (options.marks ?? []).filter((m) => m.text.trim() || m.note.trim() || m.kind === "keyframe");
  const articleMarks = marks.filter((m) => m.trackId === "deepseek-article");
  const timelineHighlightMarks = marks.filter(
    (m) => m.trackId !== "deepseek-article" && (m.kind === "subtitle" || m.kind === "keyframe"),
  );
  const otherMarks = marks.filter(
    (m) => m.trackId !== "deepseek-article" && m.kind !== "subtitle" && m.kind !== "keyframe",
  );
  const resolvedTimelineByPara = new Map<number, Array<{ mark: VideoMark; start: number; end: number }>>();
  for (const m of timelineHighlightMarks) {
    const mapped = resolveTimeMarkInCleanedSentences(sentenceMap, m);
    if (mapped) {
      const list = resolvedTimelineByPara.get(mapped.paragraphIndex) ?? [];
      list.push({ mark: m, start: mapped.start, end: mapped.end });
      resolvedTimelineByPara.set(mapped.paragraphIndex, list);
    }
  }
  const usedMarkIds = new Set<string>();
  const matchedMarkIds = new Set<string>();
  const lines: string[] = [];

  for (const p of paragraphs) {
    if (p.kind === "divider") {
      lines.push("---");
      continue;
    }
    if (p.kind === "speaker") {
      lines.push(`**${p.text}**`);
      continue;
    }
    let body = p.text;
    const attachedNotes: string[] = [];

    if (!p.heading && p.kind !== "list") {
      for (const mark of articleMarks) {
        if (usedMarkIds.has(mark.id)) continue;
        const resolved = resolveArticleMarkInParagraph(p, mark);
        if (resolved) {
          const seg = p.text.slice(resolved.start, resolved.end);
          if (seg && body.includes(seg)) {
            body = body.replace(new RegExp(escapeRegExp(seg)), `==${seg}==`);
            matchedMarkIds.add(mark.id);
            if (resolved.isLastSegment) {
              if (mark.note.trim()) attachedNotes.push(mark.note.trim());
              usedMarkIds.add(mark.id);
            }
          }
          continue;
        }
        const quote = mark.text.trim();
        if (quote && !quote.includes("\n") && !mark.from && body.includes(quote)) {
          body = body.replace(new RegExp(escapeRegExp(quote)), `==${quote}==`);
          if (mark.note.trim()) attachedNotes.push(mark.note.trim());
          matchedMarkIds.add(mark.id);
          usedMarkIds.add(mark.id);
        } else if (
          p.time !== null &&
          Math.abs(mark.time - p.time) <= 20 &&
          !quote &&
          mark.note.trim()
        ) {
          attachedNotes.push(`[${subtitleTime(mark.time)}] ${mark.note.trim()}`);
          matchedMarkIds.add(mark.id);
          usedMarkIds.add(mark.id);
        }
      }

      for (const item of resolvedTimelineByPara.get(p.index) ?? []) {
        const { mark, start, end } = item;
        if (usedMarkIds.has(mark.id)) continue;
        const seg = p.text.slice(start, end);
        if (seg && body.includes(seg)) {
          const alreadyHighlighted = body.includes(`==${seg}==`);
          if (!alreadyHighlighted) {
            body = body.replace(new RegExp(escapeRegExp(seg)), `==${seg}==`);
          }
          if (mark.note.trim()) attachedNotes.push(mark.note.trim());
          matchedMarkIds.add(mark.id);
          usedMarkIds.add(mark.id);
        }
      }
    }

    if (p.heading) {
      const hashes = "#".repeat(p.headingLevel ?? 2);
      const hasTrailingTs = /[（(]\d{1,2}:\d{2}(?::\d{2})?[）)]\s*$/.test(body);
      const tsPrefix =
        p.time !== null && !hasTrailingTs
          ? `[${subtitleTime(p.time)}](${videoTimestampUrl(options.url, p.time)}) `
          : "";
      lines.push(`${hashes} ${tsPrefix}${body}`);
    } else if (p.kind === "list") {
      lines.push(body);
    } else {
      const tsPrefix =
        p.time !== null
          ? `[${subtitleTime(p.time)}](${videoTimestampUrl(options.url, p.time)}) `
          : "";
      lines.push(`${tsPrefix}${body}`);
    }

    for (const note of attachedNotes) {
      const noteLines = note.split("\n").map((l) => `> ${l}`);
      lines.push(["> [!note]", ...noteLines].join("\n"));
    }
  }

  const remainingArticleMarks = articleMarks.filter((m) => !matchedMarkIds.has(m.id));
  const remainingTimelineMarks = timelineHighlightMarks.filter((m) => !matchedMarkIds.has(m.id));
  const preservedMarks = [...otherMarks, ...remainingTimelineMarks, ...remainingArticleMarks];
  if (preservedMarks.length) {
    lines.push("## 原字幕摘录与批注");
    for (const m of preservedMarks) {
      const ts = `[${subtitleTime(m.time)}](${videoTimestampUrl(options.url, m.time)})`;
      const parts = [ts];
      if (m.text.trim()) parts.push(`==${m.text.trim()}==`);
      if (m.note.trim()) parts.push(m.note.trim());
      lines.push(`- ${parts.join(" ")}`);
    }
  }

  const markdown = lines.join("\n\n").trim() || options.cleanedMarkdown.trim();
  const wordCount = markdown.replace(/\s+/g, "").length;
  return {
    markdown,
    savedAt: new Date().toISOString(),
    author: options.author?.trim() || undefined,
    site:
      options.site === "bilibili"
        ? "Bilibili"
        : options.site === "youtube"
          ? "YouTube"
          : options.site === "gdcvault"
            ? "GDC Vault"
            : undefined,
    wordCount,
    annotationCount: marks.length,
  };
}

const CHUNK_SYSTEM_PROMPT = `你是一位专业的中文视频文字稿编辑，负责将原始口播/访谈字幕整理为自然、流畅、可直接精读的「正式中文文字稿」。

必须严格遵守以下规则：
1. **统一输出纯简体中文**：无论原始字幕是中文、英文、日文还是中英混杂，整理后一律输出自然流畅的简体中文（仅保留业内通用的专业英文术语/产品名原文，如 Agent、API、Prompt、Claude Code 等）。
2. **彻底去除口语赘词与单个词重复**：删除「嗯、啊、呃、哦、那个、这个、就是、就是说、然后、其实、怎么说呢、对吧、你知道、you know、like、um、uh」等无实质语义的填充词与口头禅，合并口吃重复，但保留有真实态度或限定作用的表达。
3. **彻底消除机翻腔**：打破英文从句骨架，先抓主干再重排自然中文语序，长句拆为 2–3 句，省略多余重复主语，写得像真人编辑过的正式口述文章或采访稿。
4. **忠实保留全部信息与细节**：这是完整文字版，不是摘要！保留所有观点、案例、数字、因果与转折，不要压缩或跳段。
5. **按自然段（约 20–35 秒）段首打真实时间戳**：每段段首以 \`[MM:SS]\` 开头，严格取自输入字幕真实时间戳，单调递增；话题切换处加 \`### 01. 章节标题（MM:SS）\`；多人访谈切换说话人时单独一行标 \`**姓名（角色）**\`。
6. 只输出整理后的 Markdown 正文，不要输出开场白、解释或代码块围栏。`;

export async function cleanTranscriptWithDeepSeek(options: {
  settings: VideoAiSettings;
  cues: SubtitleCue[];
  title: string;
  author?: string;
  description?: string;
  onProgress?: (stage: string, done: number, total: number) => void;
  signal?: AbortSignal;
}): Promise<string> {
  const { settings, cues, title, author, description, onProgress, signal } = options;
  if (!settings.deepseekApiKey) {
    throw Error("请先在 LocalMark 设置页填写 DeepSeek API Key。");
  }
  if (!cues.length) {
    throw Error("当前没有可供整理的字幕内容。");
  }

  const chunks = chunkCues(cues, 240);
  const cleanedChunks: string[] = [];
  let lastTime = 0;

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    onProgress?.(`正在用 DeepSeek 整理第 ${i + 1} / ${chunks.length} 段…`, i, chunks.length);
    const cueLines = chunk.map((c) => `[${subtitleTime(c.start)}] ${sanitizeForJson(c.text)}`).join("\n");
    const userPrompt = [
      `视频标题：${sanitizeForJson(title) || "（未知标题）"}`,
      author ? `作者 / UP 主：${sanitizeForJson(author)}` : "",
      description ? `视频简介：${safeCodePointSlice(description, 600)}` : "",
      `当前为第 ${i + 1} / ${chunks.length} 个时间片段（${subtitleTime(chunk[0].start)} – ${subtitleTime(chunk[chunk.length - 1].end)}），共 ${chunk.length} 条字幕：`,
      "",
      cueLines,
    ]
      .filter(Boolean)
      .join("\n");

    const response = await fetch(`${settings.deepseekBaseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${settings.deepseekApiKey}`,
      },
      body: JSON.stringify({
        model: settings.deepseekModel,
        messages: [
          { role: "system", content: CHUNK_SYSTEM_PROMPT },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.2,
        max_tokens: 4096,
      }),
      signal,
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw Error(
        `DeepSeek 请求失败（HTTP ${response.status}）${detail ? `：${detail.slice(0, 180)}` : ""}`,
      );
    }
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
    };
    const rawText = payload.choices?.[0]?.message?.content?.trim() ?? "";
    if (!rawText) {
      throw Error(`DeepSeek 第 ${i + 1} 段返回内容为空，请重试。`);
    }
    const normalized = normalizeChunkTimestamps(rawText, chunk, lastTime);
    lastTime = normalized.lastTime;
    cleanedChunks.push(normalized.markdown);
  }

  onProgress?.("整理完成", chunks.length, chunks.length);
  return cleanedChunks.join("\n\n");
}
