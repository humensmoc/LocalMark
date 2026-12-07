import React, { useMemo, useRef, useState } from "react";
import { colorInfo, type Annotation, type Color, type VideoMark } from "../../src/model";

export type ThreadHighlightItem = {
  id: string;
  annotationId?: string;
  quoteText?: string;
  color?: string;
  status?: string;
};

type Props = {
  markdown: string;
  annotations?: Annotation[];
  videoMarks?: VideoMark[];
  threads?: ThreadHighlightItem[];
  onHighlightClick?: (targetId: string, el?: HTMLElement) => void;
  onImageClick?: (src: string) => void;
  showContentNumbers?: boolean;
  compact?: boolean;
};

type MarkLookup = {
  id: string;
  textNorm: string;
  noteNorm: string;
  hex: string;
};

function normalizeMatchText(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().toLowerCase();
}

function safeHex(color?: Color | string): string {
  try {
    return colorInfo((color || "yellow") as Color).hex;
  } catch {
    return "#ffe68b";
  }
}

function safeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/api/media/")) return trimmed;
  try {
    const u = new URL(trimmed);
    if (u.protocol === "http:" || u.protocol === "https:" || u.protocol === "mailto:") {
      return u.href;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Strip leading video timestamps at the start of a paragraph, e.g.:
 * - [0:17](https://...) text
 * - [01:23:45](https://...) text
 * - [0:17] text
 */
function stripLeadingTimestamp(line: string): string {
  return line.replace(
    /^\s*(?:\[\d{1,2}:\d{2}(?::\d{2})?\]\([^)\s]+\)|\[\d{1,2}:\d{2}(?::\d{2})?\])\s+/,
    "",
  );
}

function buildLookup(annotations: Annotation[] = [], videoMarks: VideoMark[] = []): MarkLookup[] {
  const list: MarkLookup[] = [];
  for (const a of annotations) {
    list.push({
      id: a.id,
      textNorm: normalizeMatchText(a.text || ""),
      noteNorm: normalizeMatchText(a.note || ""),
      hex: safeHex(a.color),
    });
  }
  for (const vm of videoMarks) {
    list.push({
      id: vm.id,
      textNorm: normalizeMatchText(vm.text || ""),
      noteNorm: normalizeMatchText(vm.note || ""),
      hex: safeHex(vm.color),
    });
  }
  return list;
}

function findMarkByText(lookup: MarkLookup[], highlightText: string): MarkLookup | undefined {
  const norm = normalizeMatchText(highlightText);
  if (!norm) return undefined;
  return (
    lookup.find((m) => m.textNorm && m.textNorm === norm) ||
    lookup.find(
      (m) =>
        m.textNorm &&
        (m.textNorm.includes(norm) || norm.includes(m.textNorm)) &&
        Math.min(m.textNorm.length, norm.length) >= 4,
    )
  );
}

function findMarkByNote(lookup: MarkLookup[], noteText: string): MarkLookup | undefined {
  const norm = normalizeMatchText(noteText);
  if (!norm) return undefined;
  return (
    lookup.find((m) => m.noteNorm && m.noteNorm === norm) ||
    lookup.find(
      (m) =>
        m.noteNorm &&
        (m.noteNorm.includes(norm) || norm.includes(m.noteNorm)) &&
        Math.min(m.noteNorm.length, norm.length) >= 3,
    )
  );
}

export type CiteSourceLink = {
  label: string;
  href: string;
};

export type CiteSourceInfo = {
  num: string;
  title: string;
  summary: string;
  links: CiteSourceLink[];
  rawText: string;
};

const CITE_SOURCE_LINE_RE = /^\s*\[cite[\s-]+source\]\s*(\d+)\.\s*(.+)$/i;

export function parseCiteSources(markdown: string): Map<string, CiteSourceInfo> {
  const map = new Map<string, CiteSourceInfo>();
  const lines = markdown.split(/\r?\n/);
  let inFence = false;
  let fenceToken = "";

  for (const line of lines) {
    const fm = line.match(/^\s*(```|~~~)/);
    if (fm) {
      if (!inFence) {
        inFence = true;
        fenceToken = fm[1];
      } else if (line.trim().startsWith(fenceToken)) {
        inFence = false;
        fenceToken = "";
      }
      continue;
    }
    if (inFence) continue;
    const m = line.match(CITE_SOURCE_LINE_RE);
    if (!m) continue;
    const num = m[1];
    const body = m[2].trim();

    const links: CiteSourceLink[] = [];
    const seenHref = new Set<string>();
    const mdLinkRe = /\[([^\]]+)\]\(([^)\s]+)\)/g;
    let lm: RegExpExecArray | null;
    while ((lm = mdLinkRe.exec(body)) !== null) {
      const href = safeUrl(lm[2]);
      if (href && !seenHref.has(href)) {
        seenHref.add(href);
        links.push({ label: lm[1].trim() || href, href });
      }
    }
    const bareUrlRe = /https?:\/\/[^\s)<>]+/g;
    let um: RegExpExecArray | null;
    while ((um = bareUrlRe.exec(body)) !== null) {
      const cleaned = um[0].replace(/[.,;!?。，；！？]+$/, "");
      const href = safeUrl(cleaned);
      if (href && !seenHref.has(href)) {
        seenHref.add(href);
        try {
          const host = new URL(href).hostname.replace(/^www\./, "");
          links.push({ label: `打开原链接 (${host})`, href });
        } catch {
          links.push({ label: href, href });
        }
      }
    }

    const cleanedText = body
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, "$1")
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
      .replace(/\[\[([^\]]+)\]\]/g, "$1")
      .replace(/\s*-\s*https?:\/\/\S+/g, "")
      .replace(/https?:\/\/\S+/g, "")
      .trim();

    const parts = cleanedText
      .split(/\s+—\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const title = parts[0] ? `来源 ${num} · ${parts[0]}` : `来源 ${num}`;
    const summary = parts.length > 1 ? parts.slice(1).join(" — ") : cleanedText;

    map.set(num, { num, title, summary, links, rawText: body });
  }
  return map;
}

export function stripOutlinePrefix(text: string): string {
  return String(text || "")
    .trim()
    .replace(/^\s*(?:第[一二三四五六七八九十百\d]+[章节部分篇]\s*[：:、.-]?\s*)/, "")
    .replace(/^\s*(?:\d+(?:\.\d+)+|\d+[.、])\s*/, "")
    .trim();
}

export function formatOutlineNumber(number: string): string {
  const outline = String(number || "").trim();
  if (!outline) return "";
  return outline.includes(".") ? `${outline} ` : `${outline}. `;
}

export type OutlineHeading = {
  id: string;
  level: number;
  text: string;
  cleanText: string;
  outlineNumber: string;
};

export type TocItem = {
  id: string;
  level: number;
  text: string;
};

function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/==([^=]+)==/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .trim();
}

function findFrontmatterEnd(lines: string[]): number {
  if (!/^\uFEFF?---\s*$/.test(String(lines[0] || ""))) return -1;
  for (let i = 1; i < lines.length; i++) {
    if (/^(?:---|\.\.\.)\s*$/.test(String(lines[i] || ""))) return i;
  }
  return -1;
}

export function extractMarkdownOutline(markdown: string): OutlineHeading[] {
  const lines = markdown.split(/\r?\n/);
  const fmEnd = findFrontmatterEnd(lines);
  const rawHeadings: Array<{ level: number; text: string }> = [];
  let inFence = false;
  let fenceToken = "";

  for (let i = fmEnd + 1; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s*(```|~~~)/);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceToken = fenceMatch[1];
      } else if (line.trim().startsWith(fenceToken)) {
        inFence = false;
        fenceToken = "";
      }
      continue;
    }
    if (inFence) continue;
    const m = line.match(/^(#{1,6})\s+(.+)$/);
    if (!m) continue;
    const level = m[1].length;
    const text = stripInlineMarkdown(m[2].replace(/\s+#*$/, "").trim());
    if (!text) continue;
    rawHeadings.push({ level, text });
  }

  const hasSingleArticleTitle = rawHeadings.filter((h) => h.level === 1).length === 1;
  const counters: number[] = [];

  return rawHeadings.map((heading, idx) => {
    const level = Math.max(1, Math.min(heading.level, 6));
    const numberingLevel = hasSingleArticleTitle ? level - 1 : level;
    const cleanText = stripOutlinePrefix(heading.text) || heading.text;
    if (numberingLevel <= 0) {
      return {
        id: `doc-toc-${idx}`,
        level,
        text: heading.text,
        cleanText,
        outlineNumber: "",
      };
    }
    counters.length = numberingLevel;
    counters[numberingLevel - 1] = (counters[numberingLevel - 1] || 0) + 1;
    for (let c = 0; c < numberingLevel - 1; c++) {
      if (!counters[c]) counters[c] = 1;
    }
    return {
      id: `doc-toc-${idx}`,
      level,
      text: heading.text,
      cleanText,
      outlineNumber: counters.slice(0, numberingLevel).join("."),
    };
  });
}

export function extractMarkdownToc(markdown: string): TocItem[] {
  const lines = markdown.split(/\r?\n/);
  const items: TocItem[] = [];
  let inFence = false;
  let fenceToken = "";
  let idx = 0;

  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(```|~~~)/);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceToken = fenceMatch[1];
      } else if (line.trim().startsWith(fenceToken)) {
        inFence = false;
        fenceToken = "";
      }
      continue;
    }
    if (inFence) continue;
    const m = line.match(/^(#{1,4})\s+(.+)$/);
    if (!m) continue;
    const level = m[1].length;
    const text = stripInlineMarkdown(m[2].trim());
    if (!text) continue;
    items.push({ id: `doc-toc-${idx++}`, level, text });
  }
  return items;
}

type RenderContext = {
  lookup: MarkLookup[];
  assignedIds: Set<string>;
  lastHighlightHex: string | null;
  onImageClick?: (src: string) => void;
  threads: ThreadHighlightItem[];
  threadByAnnotationId: Map<string, ThreadHighlightItem>;
  matchedThreadIds: Set<string>;
  onHighlightClick?: (targetId: string, el?: HTMLElement) => void;
  citeSources: Map<string, CiteSourceInfo>;
  activeCiteRefId: string | null;
  disableCitations?: boolean;
  onCiteHover?: (num: string, el: HTMLElement) => void;
  onCiteLeave?: () => void;
  onCiteJump?: (num: string, refId: string) => void;
  citeSerial: { current: number };
};

function renderPlainTextWithThreads(
  slice: string,
  ctx: RenderContext,
  keyPrefix: string,
): React.ReactNode {
  if (!slice || !ctx.threads.length) return slice;
  type Hit = { start: number; end: number; thread: ThreadHighlightItem };
  const hits: Hit[] = [];
  for (const t of ctx.threads) {
    const q = (t.quoteText || "").trim();
    if (q.length < 2 || q.includes("\n")) continue;
    const pos = slice.indexOf(q);
    if (pos >= 0) {
      hits.push({ start: pos, end: pos + q.length, thread: t });
    }
  }
  if (!hits.length) return slice;
  hits.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const out: React.ReactNode[] = [];
  let cursor = 0;
  let seq = 0;
  for (const h of hits) {
    if (h.start < cursor) continue;
    if (h.start > cursor) out.push(slice.slice(cursor, h.start));
    const st = h.thread.status;
    const aiCls = st === "open" ? " ai-open" : st === "pending_review" ? " ai-review" : "";
    const anchorId = !ctx.matchedThreadIds.has(h.thread.id) ? `lm-thread-mark-${h.thread.id}` : undefined;
    if (anchorId) ctx.matchedThreadIds.add(h.thread.id);
    out.push(
      <mark
        key={`${keyPrefix}-th-${seq++}`}
        id={anchorId}
        className={`article-highlight md-highlight${aiCls}`}
        data-thread-id={h.thread.id}
        style={{ ["--mark-color" as string]: safeHex(h.thread.color) }}
        onClick={(e) => {
          if (ctx.onHighlightClick) {
            e.stopPropagation();
            ctx.onHighlightClick(h.thread.id, e.currentTarget);
          }
        }}
      >
        {slice.slice(h.start, h.end)}
      </mark>,
    );
    cursor = h.end;
  }
  if (cursor < slice.length) out.push(slice.slice(cursor));
  return out;
}

function renderInline(
  text: string,
  ctx: RenderContext,
  keyPrefix = "in",
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRe =
    /(`[^`\n]+`)|(!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\))|(\[cite:\s*([0-9,\s]+)\])|(\[\[([^\]|\n]+?)(?:\|([^\]\n]+?))?\]\])|(\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\))|(==(?=\S)(.+?)(?<=\S)==)|(\*\*(?=\S)(.+?)(?<=\S)\*\*)|(~~(?=\S)(.+?)(?<=\S)~~)|(\*(?=\S)([^*\n]+?)(?<=\S)\*)|(https?:\/\/[^\s<>()]+)/gi;

  let last = 0;
  let idx = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(renderPlainTextWithThreads(text.slice(last, match.index), ctx, `${keyPrefix}-p-${idx++}`));
    }
    const key = `${keyPrefix}-${idx++}`;
    if (match[1]) {
      nodes.push(
        <code className="article-inline-code" key={key}>
          {match[1].slice(1, -1)}
        </code>,
      );
    } else if (match[2]) {
      const alt = match[3] || "图片";
      const src = safeUrl(match[4]);
      if (src) {
        nodes.push(
          <span className="md-image" key={key}>
            <img
              className="md-image-el"
              src={src}
              alt={alt}
              loading="lazy"
              onClick={() => ctx.onImageClick?.(src)}
            />
          </span>,
        );
      } else {
        nodes.push(match[0]);
      }
    } else if (match[5] && !ctx.disableCitations) {
      const nums = match[6]
        .split(",")
        .map((n) => n.trim())
        .filter((n) => /^\d+$/.test(n));
      if (nums.length === 0) {
        nodes.push(match[0]);
      } else {
        nodes.push(
          <span className="cite-group" key={key}>
            {nums.map((num, ni) => {
              const refId = `cite-ref-${ctx.citeSerial.current++}`;
              const isActive = ctx.activeCiteRefId === refId;
              return (
                <button
                  key={`${key}-c-${ni}`}
                  id={refId}
                  type="button"
                  className={`cite-ref${isActive ? " cite-active" : ""}`}
                  data-cite-num={num}
                  onMouseEnter={(e) => ctx.onCiteHover?.(num, e.currentTarget)}
                  onFocus={(e) => ctx.onCiteHover?.(num, e.currentTarget)}
                  onMouseLeave={() => ctx.onCiteLeave?.()}
                  onBlur={() => ctx.onCiteLeave?.()}
                  onClick={(e) => {
                    e.stopPropagation();
                    ctx.onCiteJump?.(num, refId);
                  }}
                >
                  {num}
                </button>
              );
            })}
          </span>,
        );
      }
    } else if (match[7]) {
      const target = match[8].trim();
      const alias = match[9]?.trim() || target;
      nodes.push(
        <span className="md-wikilink" key={key} title={`Vault 笔记：${target}`}>
          {alias}
        </span>,
      );
    } else if (match[10]) {
      const label = match[11];
      const href = safeUrl(match[12]);
      if (href) {
        nodes.push(
          <a key={key} href={href} target="_blank" rel="noopener noreferrer">
            {renderInline(label, ctx, `${key}-a`)}
          </a>,
        );
      } else {
        nodes.push(label);
      }
    } else if (match[13]) {
      const rawInner = match[14];
      const matched = findMarkByText(ctx.lookup, rawInner);
      const linkedThread =
        (matched ? ctx.threadByAnnotationId.get(matched.id) : undefined) ||
        ctx.threads.find((t) => t.quoteText && normalizeMatchText(t.quoteText) === normalizeMatchText(rawInner));
      const markHex = (linkedThread ? safeHex(linkedThread.color) : matched?.hex) || "#f2c744";
      ctx.lastHighlightHex = markHex;
      let anchorId: string | undefined;
      if (matched && !ctx.assignedIds.has(matched.id)) {
        ctx.assignedIds.add(matched.id);
        anchorId = `lm-mark-${matched.id}`;
      }
      const aiCls =
        linkedThread?.status === "open"
          ? " ai-open"
          : linkedThread?.status === "pending_review"
            ? " ai-review"
            : "";
      nodes.push(
        <mark
          className={`article-highlight md-highlight${aiCls}`}
          key={key}
          id={anchorId}
          data-mark-id={matched?.id}
          data-thread-id={linkedThread?.id}
          style={{ ["--mark-color" as string]: markHex }}
          onClick={(e) => {
            const targetId = linkedThread?.id || (matched ? `local:${matched.id}` : "");
            if (targetId && ctx.onHighlightClick) {
              e.stopPropagation();
              ctx.onHighlightClick(targetId, e.currentTarget);
            }
          }}
        >
          {renderInline(rawInner, ctx, `${key}-m`)}
        </mark>,
      );
    } else if (match[15]) {
      nodes.push(
        <strong key={key}>
          {renderInline(match[16], ctx, `${key}-b`)}
        </strong>,
      );
    } else if (match[17]) {
      nodes.push(
        <del key={key}>
          {renderInline(match[18], ctx, `${key}-s`)}
        </del>,
      );
    } else if (match[19]) {
      nodes.push(
        <em key={key}>
          {renderInline(match[20], ctx, `${key}-i`)}
        </em>,
      );
    } else if (match[21]) {
      const rawUrl = match[21].replace(/[.,;!?。，；！？]+$/, "");
      const trailing = match[21].slice(rawUrl.length);
      const href = safeUrl(rawUrl);
      if (href) {
        nodes.push(
          <a key={key} href={href} target="_blank" rel="noopener noreferrer">
            {rawUrl}
          </a>,
        );
        if (trailing) nodes.push(trailing);
      } else {
        nodes.push(match[21]);
      }
    } else {
      nodes.push(match[0]);
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) {
    nodes.push(renderPlainTextWithThreads(text.slice(last), ctx, `${keyPrefix}-tail`));
  }
  return nodes;
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function parseTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

export function ArticleMarkdown({
  markdown,
  annotations,
  videoMarks,
  threads = [],
  onHighlightClick,
  onImageClick,
  showContentNumbers = true,
  compact = false,
}: Props) {
  const citeSources = useMemo(() => parseCiteSources(markdown), [markdown]);
  const outline = useMemo(
    () => (compact ? [] : extractMarkdownOutline(markdown)),
    [markdown, compact],
  );
  const [hoverCite, setHoverCite] = useState<{
    info: CiteSourceInfo;
    top: number;
    left: number;
  } | null>(null);
  const [activeCite, setActiveCite] = useState<{ num: string; refId: string } | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const pointerInPopoverRef = useRef(false);

  const scheduleHidePopover = () => {
    if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      if (!pointerInPopoverRef.current) {
        setHoverCite(null);
      }
    }, 140);
  };

  const handleCiteHover = (num: string, el: HTMLElement) => {
    if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    const info = citeSources.get(num) || {
      num,
      title: `来源 ${num}`,
      summary: "未在文末找到对应的 [cite source] 定义。",
      links: [],
      rawText: "",
    };
    const rect = el.getBoundingClientRect();
    const popW = 360;
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - popW - 12));
    const top = Math.min(window.innerHeight - 180, Math.max(56, rect.bottom + 8));
    setHoverCite({ info, top, left });
  };

  const handleCiteJump = (num: string, refId?: string) => {
    setHoverCite(null);
    if (refId) {
      setActiveCite({ num, refId });
    }
    const el = document.getElementById(`cite-source-${num}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  const handleReturnToCite = (refId: string) => {
    setActiveCite(null);
    const el = document.getElementById(refId);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.remove("cite-return-highlight");
      void el.offsetWidth;
      el.classList.add("cite-return-highlight");
      window.setTimeout(() => el.classList.remove("cite-return-highlight"), 1300);
    }
  };

  const threadByAnnotationId = new Map<string, ThreadHighlightItem>();
  for (const t of threads) {
    if (t.annotationId) threadByAnnotationId.set(t.annotationId, t);
  }
  const ctx: RenderContext = {
    lookup: buildLookup(annotations, videoMarks),
    assignedIds: new Set<string>(),
    lastHighlightHex: null,
    onImageClick,
    threads: compact ? [] : threads,
    threadByAnnotationId,
    matchedThreadIds: new Set<string>(),
    onHighlightClick,
    citeSources,
    activeCiteRefId: activeCite?.refId ?? null,
    onCiteHover: handleCiteHover,
    onCiteLeave: scheduleHidePopover,
    onCiteJump: handleCiteJump,
    citeSerial: { current: 1 },
  };

  const lines = markdown.split(/\r?\n/);
  const fmEnd = findFrontmatterEnd(lines);
  const blocks: React.ReactNode[] = [];
  let i = fmEnd >= 0 ? fmEnd + 1 : 0;
  let headingIdx = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    // Skip standalone HTML comments (e.g. <!-- source_count: 6 -->)
    if (/^\s*<!--[\s\S]*?-->\s*$/.test(line)) {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(/^\s*(```|~~~)(.*)$/);
    if (fenceMatch) {
      const fence = fenceMatch[1];
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre className="article-pre" key={`code-${i}`}>
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)) {
      blocks.push(<hr className="article-hr" key={`hr-${i}`} />);
      i++;
      continue;
    }

    // Heading
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = Math.min(headingMatch[1].length, 6);
      const rawText = headingMatch[2].replace(/\s+#*$/, "").trim();
      const plainText = stripInlineMarkdown(rawText);
      const outlineItem = !compact ? outline[headingIdx] : undefined;
      if (!compact && plainText) headingIdx++;

      const headingId = outlineItem?.id;
      const outlineNumber = outlineItem?.outlineNumber || "";
      const displayRaw = outlineNumber ? stripOutlinePrefix(rawText) || rawText : rawText;
      const Tag = `h${level}` as keyof React.JSX.IntrinsicElements;

      blocks.push(
        <Tag
          className={`report-heading level-${level} article-h article-h${level}`}
          id={headingId}
          data-heading-text={plainText || undefined}
          key={`h-${i}`}
        >
          {!compact && showContentNumbers && outlineNumber ? (
            <>
              <span className="outline-number">{formatOutlineNumber(outlineNumber)}</span>
              <span className="outline-text">{renderInline(displayRaw, ctx, `h-${i}`)}</span>
            </>
          ) : (
            <span className="outline-text">{renderInline(displayRaw, ctx, `h-${i}`)}</span>
          )}
        </Tag>,
      );
      i++;
      continue;
    }

    // Table
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headerCells = parseTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(parseTableRow(lines[i]));
        i++;
      }
      blocks.push(
        <div className="table-wrap" key={`tbl-${i}`}>
          <table className="markdown-table">
            <thead>
              <tr>
                {headerCells.map((cell, ci) => (
                  <th key={ci}>{renderInline(cell, ctx, `th-${i}-${ci}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri}>
                  {headerCells.map((_, ci) => (
                    <td key={ci}>{renderInline(row[ci] ?? "", ctx, `td-${i}-${ri}-${ci}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Blockquote / Obsidian Callout
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      const calloutMatch = quoteLines[0]?.match(/^\[!(\w+)\]\s*(.*)$/i);
      if (calloutMatch) {
        const bodyLines = quoteLines.slice(1).filter((l) => l.trim().length > 0);
        const joinedNote = bodyLines.join("\n");
        const matched = findMarkByNote(ctx.lookup, joinedNote);
        const calloutHex = matched?.hex || ctx.lastHighlightHex || "#ffe68b";
        let anchorId: string | undefined;
        if (matched && !ctx.assignedIds.has(matched.id)) {
          ctx.assignedIds.add(matched.id);
          anchorId = `lm-mark-${matched.id}`;
        }
        blocks.push(
          <aside
            className="article-callout"
            key={`co-${startIdx}`}
            id={anchorId}
            data-mark-id={matched?.id}
            style={{ ["--callout-color" as string]: calloutHex }}
          >
            <div className="article-callout-body">
              {bodyLines.map((bl, bi) => (
                <p key={bi}>{renderInline(bl, ctx, `co-${startIdx}-${bi}`)}</p>
              ))}
            </div>
          </aside>,
        );
      } else {
        blocks.push(
          <blockquote className="markdown-blockquote" key={`bq-${startIdx}`}>
            {quoteLines.map((ql, qi) => (
              <p key={qi}>{renderInline(ql, ctx, `bq-${startIdx}-${qi}`)}</p>
            ))}
          </blockquote>,
        );
      }
      continue;
    }

    // [cite source] n. ... line (exact markdown-reader .source-line)
    const citeSourceMatch = line.match(CITE_SOURCE_LINE_RE);
    if (citeSourceMatch) {
      const num = citeSourceMatch[1];
      const bodyText = citeSourceMatch[2].trim();
      const isHighlighted = activeCite?.num === num;
      const sourceCtx: RenderContext = { ...ctx, disableCitations: true };
      blocks.push(
        <div
          className={`list-line ordered-line source-line${isHighlighted ? " source-highlight" : ""}`}
          id={`cite-source-${num}`}
          data-source-number={num}
          key={`cs-${i}-${num}`}
        >
          <span className="list-marker">{num}.</span>
          <span className="list-body">{renderInline(bodyText, sourceCtx, `cs-${i}`)}</span>
          {isHighlighted && activeCite && (
            <button
              type="button"
              className="source-return"
              onClick={() => handleReturnToCite(activeCite.refId)}
            >
              返回正文
            </button>
          )}
        </div>,
      );
      i++;
      continue;
    }

    // Unordered or Task list item (markdown-reader .list-line)
    const ulMatch = line.match(/^(\s*)[-*+]\s+(.*)$/);
    if (ulMatch) {
      const indent = Math.floor(ulMatch[1].replace(/\t/g, "  ").length / 2);
      const rawBody = ulMatch[2];
      const taskMatch = rawBody.match(/^\[([ xX])\]\s+(.*)$/);
      if (taskMatch) {
        const checked = taskMatch[1].toLowerCase() === "x";
        blocks.push(
          <div
            className={`list-line task-line${checked ? " task-line--checked" : ""}`}
            style={{ ["--md-indent-level" as string]: indent }}
            key={`tl-${i}`}
          >
            <span className="list-marker task-marker">
              <input type="checkbox" className="task-checkbox" checked={checked} readOnly />
            </span>
            <span className="list-body">{renderInline(taskMatch[2], ctx, `tl-${i}`)}</span>
          </div>,
        );
      } else {
        blocks.push(
          <div
            className="list-line"
            style={{ ["--md-indent-level" as string]: indent }}
            key={`ul-${i}`}
          >
            <span className="list-marker">•</span>
            <span className="list-body">{renderInline(rawBody, ctx, `ul-${i}`)}</span>
          </div>,
        );
      }
      i++;
      continue;
    }

    // Ordered list item (markdown-reader .list-line.ordered-line)
    const olMatch = line.match(/^(\s*)(\d+)\.\s+(.*)$/);
    if (olMatch) {
      const indent = Math.floor(olMatch[1].replace(/\t/g, "  ").length / 2);
      blocks.push(
        <div
          className="list-line ordered-line"
          style={{ ["--md-indent-level" as string]: indent }}
          key={`ol-${i}`}
        >
          <span className="list-marker">{olMatch[2]}.</span>
          <span className="list-body">{renderInline(olMatch[3], ctx, `ol-${i}`)}</span>
        </div>,
      );
      i++;
      continue;
    }

    // Paragraph (strip leading video timestamps on paragraph lines)
    const paraLines: string[] = [];
    const startIdx = i;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !CITE_SOURCE_LINE_RE.test(lines[i]) &&
      !/^\s*<!--[\s\S]*?-->\s*$/.test(lines[i]) &&
      !/^\s*(?:```|~~~|#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+|(?:---+|___+|\*\*\*+)\s*$)/.test(lines[i])
    ) {
      paraLines.push(stripLeadingTimestamp(lines[i]));
      i++;
    }
    blocks.push(
      <p className="article-p" key={`p-${startIdx}`}>
        {paraLines.map((pl, pi) => (
          <React.Fragment key={pi}>
            {pi > 0 && <br />}
            {renderInline(pl, ctx, `p-${startIdx}-${pi}`)}
          </React.Fragment>
        ))}
      </p>,
    );
  }

  return (
    <div
      className={
        compact
          ? "article-body article-body--compact"
          : "article-body report-file markdown-body"
      }
    >
      {blocks}
      {hoverCite && (
        <div
          className="cite-hover-popover"
          role="tooltip"
          style={{ top: `${hoverCite.top}px`, left: `${hoverCite.left}px` }}
          onMouseEnter={() => {
            pointerInPopoverRef.current = true;
            if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
          }}
          onMouseLeave={() => {
            pointerInPopoverRef.current = false;
            setHoverCite(null);
          }}
        >
          <div className="cite-hover-title">{hoverCite.info.title}</div>
          {hoverCite.info.summary && (
            <div className="cite-hover-summary">{hoverCite.info.summary}</div>
          )}
          <div className="cite-hover-links">
            {hoverCite.info.links.map((lk, idx) => (
              <a
                key={idx}
                href={lk.href}
                target="_blank"
                rel="noopener noreferrer"
              >
                {lk.label} ↗
              </a>
            ))}
            <button
              type="button"
              className="cite-hover-jump"
              onClick={() => handleCiteJump(hoverCite.info.num)}
            >
              跳到文末来源 ↓
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
