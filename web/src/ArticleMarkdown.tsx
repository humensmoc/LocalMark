import React from "react";

type Props = {
  markdown: string;
  onImageClick?: (src: string) => void;
};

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

function renderInline(
  text: string,
  onImageClick?: (src: string) => void,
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
            onClick={() => onImageClick?.(src)}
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
            {renderInline(label, onImageClick, `${key}-a`)}
          </a>,
        );
      } else {
        nodes.push(label);
      }
    } else if (match[8]) {
      nodes.push(
        <mark className="article-highlight" key={key}>
          {renderInline(match[9], onImageClick, `${key}-m`)}
        </mark>,
      );
    } else if (match[10]) {
      nodes.push(
        <strong key={key}>
          {renderInline(match[11], onImageClick, `${key}-b`)}
        </strong>,
      );
    } else if (match[12]) {
      nodes.push(
        <del key={key}>
          {renderInline(match[13], onImageClick, `${key}-s`)}
        </del>,
      );
    } else if (match[14]) {
      nodes.push(
        <em key={key}>
          {renderInline(match[15], onImageClick, `${key}-i`)}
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

export function ArticleMarkdown({ markdown, onImageClick }: Props) {
  const lines = markdown.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines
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
      const content = renderInline(headingMatch[2].trim(), onImageClick, `h-${i}`);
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
                  <th key={ci}>{renderInline(cell, onImageClick, `th-${i}-${ci}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri}>
                  {headerCells.map((_, ci) => (
                    <td key={ci}>{renderInline(row[ci] ?? "", onImageClick, `td-${i}-${ri}-${ci}`)}</td>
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
        const title = calloutMatch[2].trim() || "批注";
        const bodyLines = quoteLines.slice(1);
        blocks.push(
          <aside className="article-callout" key={`co-${startIdx}`}>
            <div className="article-callout-title">{title}</div>
            <div className="article-callout-body">
              {bodyLines.map((bl, bi) => (
                <p key={bi}>{renderInline(bl, onImageClick, `co-${startIdx}-${bi}`)}</p>
              ))}
            </div>
          </aside>,
        );
      } else {
        blocks.push(
          <blockquote className="article-quote" key={`bq-${startIdx}`}>
            {quoteLines.map((ql, qi) => (
              <p key={qi}>{renderInline(ql, onImageClick, `bq-${startIdx}-${qi}`)}</p>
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
            <li key={li}>{renderInline(item, onImageClick, `ul-${startIdx}-${li}`)}</li>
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
            <li key={li}>{renderInline(item, onImageClick, `ol-${startIdx}-${li}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (collect consecutive non-empty, non-block lines)
    const paraLines: string[] = [];
    const startIdx = i;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(?:```|~~~|#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+|(?:---+|___+|\*\*\*+)\s*$)/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push(
      <p className="article-p" key={`p-${startIdx}`}>
        {paraLines.map((pl, pi) => (
          <React.Fragment key={pi}>
            {pi > 0 && <br />}
            {renderInline(pl, onImageClick, `p-${startIdx}-${pi}`)}
          </React.Fragment>
        ))}
      </p>,
    );
  }

  return <div className="article-body">{blocks}</div>;
}
