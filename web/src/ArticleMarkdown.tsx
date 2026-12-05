import React from "react";
import { colorInfo, type Annotation, type Color, type VideoMark } from "../../src/model";

type Props = {
  markdown: string;
  annotations?: Annotation[];
  videoMarks?: VideoMark[];
  onImageClick?: (src: string) => void;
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

type RenderContext = {
  lookup: MarkLookup[];
  assignedIds: Set<string>;
  lastHighlightHex: string | null;
  onImageClick?: (src: string) => void;
};

function renderInline(
  text: string,
  ctx: RenderContext,
  keyPrefix = "in",
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Match order: inline code, image, link, highlight ==...==, bold **...**, strike ~~...~~, italic *...*
  const tokenRe =
    /(`[^`\n]+`)|(!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\))|(\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\))|(==(?=\S)(.+?)(?<=\S)==)|(\*\*(?=\S)(.+?)(?<=\S)\*\*)|(~~(?=\S)(.+?)(?<=\S)~~)|(\*(?=\S)([^*\n]+?)(?<=\S)\*)/g;

  let last = 0;
  let idx = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(text.slice(last, match.index));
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
          <img
            key={key}
            className="article-img"
            src={src}
            alt={alt}
            loading="lazy"
            onClick={() => ctx.onImageClick?.(src)}
          />,
        );
      } else {
        nodes.push(match[0]);
      }
    } else if (match[5]) {
      const label = match[6];
      const href = safeUrl(match[7]);
      if (href) {
        nodes.push(
          <a key={key} href={href} target="_blank" rel="noopener noreferrer">
            {renderInline(label, ctx, `${key}-a`)}
          </a>,
        );
      } else {
        nodes.push(label);
      }
    } else if (match[8]) {
      const rawInner = match[9];
      const matched = findMarkByText(ctx.lookup, rawInner);
      const markHex = matched?.hex || "#ffe68b";
      ctx.lastHighlightHex = markHex;
      let anchorId: string | undefined;
      if (matched && !ctx.assignedIds.has(matched.id)) {
        ctx.assignedIds.add(matched.id);
        anchorId = `lm-mark-${matched.id}`;
      }
      nodes.push(
        <mark
          className="article-highlight"
          key={key}
          id={anchorId}
          data-mark-id={matched?.id}
          style={{ ["--mark-color" as string]: markHex }}
        >
          {renderInline(rawInner, ctx, `${key}-m`)}
        </mark>,
      );
    } else if (match[10]) {
      nodes.push(
        <strong key={key}>
          {renderInline(match[11], ctx, `${key}-b`)}
        </strong>,
      );
    } else if (match[12]) {
      nodes.push(
        <del key={key}>
          {renderInline(match[13], ctx, `${key}-s`)}
        </del>,
      );
    } else if (match[14]) {
      nodes.push(
        <em key={key}>
          {renderInline(match[15], ctx, `${key}-i`)}
        </em>,
      );
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) {
    nodes.push(text.slice(last));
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

export function ArticleMarkdown({ markdown, annotations, videoMarks, onImageClick }: Props) {
  const ctx: RenderContext = {
    lookup: buildLookup(annotations, videoMarks),
    assignedIds: new Set<string>(),
    lastHighlightHex: null,
    onImageClick,
  };

  const lines = markdown.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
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
      const level = headingMatch[1].length;
      const content = renderInline(headingMatch[2].trim(), ctx, `h-${i}`);
      const Tag = (`h${Math.min(6, level + 1)}` as unknown) as keyof React.JSX.IntrinsicElements;
      blocks.push(
        <Tag className={`article-h article-h${level}`} key={`h-${i}`}>
          {content}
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
        <div className="article-table-wrap" key={`tbl-${i}`}>
          <table className="article-table">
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

    // Blockquote / Obsidian Callout (inline annotation note without "批注" title)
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
          <blockquote className="article-quote" key={`bq-${startIdx}`}>
            {quoteLines.map((ql, qi) => (
              <p key={qi}>{renderInline(ql, ctx, `bq-${startIdx}-${qi}`)}</p>
            ))}
          </blockquote>,
        );
      }
      continue;
    }

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
        i++;
      }
      blocks.push(
        <ul className="article-list" key={`ul-${startIdx}`}>
          {items.map((item, li) => (
            <li key={li}>{renderInline(item, ctx, `ul-${startIdx}-${li}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        <ol className="article-list" key={`ol-${startIdx}`}>
          {items.map((item, li) => (
            <li key={li}>{renderInline(item, ctx, `ol-${startIdx}-${li}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (strip leading video timestamps on paragraph lines)
    const paraLines: string[] = [];
    const startIdx = i;
    while (
      i < lines.length &&
      lines[i].trim() &&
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

  return <div className="article-body">{blocks}</div>;
}
