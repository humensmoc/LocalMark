import Defuddle from "defuddle/full";
import { HOST, TRANSLATION, indexText, resolveAnchor } from "./anchors";
import { locateElement } from "./element-anchors";
import type { ArticleSnapshot, Mark } from "./model";

const PUA_START = "\uE000";
const PUA_END = "\uE001";
const SENTINEL_RE = /\uE000LM(S|E|IMG):(\d+)\uE001/g;

const startSentinel = (index: number) => `${PUA_START}LMS:${index}${PUA_END}`;
const endSentinel = (index: number) => `${PUA_START}LME:${index}${PUA_END}`;
const imageSentinel = (index: number) => `${PUA_START}LMIMG:${index}${PUA_END}`;

type TextMarker = {
  offset: number;
  kind: "start" | "end";
  index: number;
};

function normalizeLazyImages(root: ParentNode) {
  for (const img of root.querySelectorAll("img")) {
    const currentSrc = (img.getAttribute("src") || "").trim();
    const isPlaceholder = !currentSrc || currentSrc.startsWith("data:image/");
    if (!isPlaceholder) continue;
    const candidate =
      img.getAttribute("data-src") ||
      img.getAttribute("data-original") ||
      img.getAttribute("data-actualsrc") ||
      img.getAttribute("data-lazy-src");
    if (candidate && candidate.trim()) {
      img.setAttribute("src", candidate.trim());
    }
  }
}

function hydrateShadowTranslations(liveDoc: Document, clonedDoc: Document) {
  if (!liveDoc.body || !clonedDoc.body) return;
  const liveWalker = liveDoc.createTreeWalker(liveDoc.body, NodeFilter.SHOW_ELEMENT);
  const cloneWalker = clonedDoc.createTreeWalker(clonedDoc.body, NodeFilter.SHOW_ELEMENT);
  let liveEl = liveWalker.nextNode() as Element | null;
  let cloneEl = cloneWalker.nextNode() as Element | null;
  while (liveEl && cloneEl) {
    if (liveEl.shadowRoot && liveEl.matches(TRANSLATION) && !cloneEl.textContent?.trim()) {
      const inner = liveEl.shadowRoot.querySelector(".immersive-translate-target-inner") ?? liveEl.shadowRoot;
      const text = inner.textContent?.trim();
      if (text) {
        cloneEl.textContent = text;
      }
    }
    liveEl = liveWalker.nextNode() as Element | null;
    cloneEl = cloneWalker.nextNode() as Element | null;
  }
}

function unwrapTranslationChildren(wrapper: Element, doc: Document): DocumentFragment {
  const frag = doc.createDocumentFragment();
  const inner = wrapper.querySelector(".immersive-translate-target-inner");
  const source: Node = inner ?? wrapper;
  for (const child of Array.from(source.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE && (child as Element).tagName === "BR") {
      // Skip leading separator <br> injected by Immersive Translate.
      if (!frag.childNodes.length) continue;
    }
    frag.appendChild(child);
  }
  return frag;
}

function normalizeTranslations(clonedDoc: Document) {
  const wrappers = Array.from(clonedDoc.querySelectorAll(TRANSLATION));
  for (const wrapper of wrappers) {
    const text = wrapper.textContent?.replace(/\s+/g, " ").trim();
    if (!text) {
      wrapper.remove();
      continue;
    }
    const parent = wrapper.parentElement;
    if (!parent) continue;

    const parentTag = parent.tagName.toUpperCase();
    const frag = unwrapTranslationChildren(wrapper, clonedDoc);

    if (parentTag === "P") {
      // Promote paragraph translation to a sibling <p> right after the original paragraph
      // so Defuddle never strips <font class="notranslate"> and produces clean bilingual paragraphs.
      const p = clonedDoc.createElement("p");
      p.appendChild(frag);
      wrapper.remove();
      parent.parentNode?.insertBefore(p, parent.nextSibling);
    } else if (/^H[1-6]$/.test(parentTag)) {
      const sep = clonedDoc.createTextNode(" / ");
      const span = clonedDoc.createElement("span");
      span.appendChild(frag);
      wrapper.replaceWith(sep, span);
    } else {
      const br = clonedDoc.createElement("br");
      const span = clonedDoc.createElement("span");
      span.appendChild(frag);
      wrapper.replaceWith(br, span);
    }
  }
}

function collectTextMarkers(doc: Document, annotations: Mark[]): Map<Text, TextMarker[]> {
  const markers = new Map<Text, TextMarker[]>();
  const textMarks = annotations
    .map((mark, index) => ({ mark, index }))
    .filter(({ mark }) => mark.anchor.kind !== "element");
  if (!textMarks.length || !doc.body) return markers;

  const source = indexText(doc.body, true);
  let legacy: ReturnType<typeof indexText> | undefined;

  const addMarker = (node: Text, marker: TextMarker) => {
    const list = markers.get(node);
    if (list) list.push(marker);
    else markers.set(node, [marker]);
  };

  for (const { mark, index } of textMarks) {
    if (mark.anchor.kind === "element") continue;
    if (mark.anchor.basis !== "source" && !legacy) {
      legacy = indexText(doc.body);
    }
    const resolved = resolveAnchor(mark.anchor, source, legacy);
    if (!resolved) continue;
    const ranges = resolved.exact.length ? resolved.exact : resolved.context;
    for (const range of ranges) {
      if (
        range.startContainer.nodeType !== Node.TEXT_NODE ||
        range.endContainer.nodeType !== Node.TEXT_NODE
      ) {
        continue;
      }
      if (range.startContainer === range.endContainer && range.startOffset === range.endOffset) {
        continue;
      }
      addMarker(range.startContainer as Text, {
        offset: range.startOffset,
        kind: "start",
        index,
      });
      addMarker(range.endContainer as Text, {
        offset: range.endOffset,
        kind: "end",
        index,
      });
    }
  }
  return markers;
}

function collectImageElementMarkers(doc: Document, annotations: Mark[]): Map<Element, number[]> {
  const map = new Map<Element, number[]>();
  for (let i = 0; i < annotations.length; i++) {
    const mark = annotations[i];
    if (mark.anchor.kind !== "element" || mark.anchor.tag !== "img") continue;
    const el = locateElement(mark.anchor);
    if (!el) continue;
    const list = map.get(el);
    if (list) list.push(i);
    else map.set(el, [i]);
  }
  return map;
}

function injectSentinelsIntoClone(
  liveDoc: Document,
  clonedDoc: Document,
  textMarkers: Map<Text, TextMarker[]>,
  imageMarkers: Map<Element, number[]>,
) {
  if (textMarkers.size > 0 && liveDoc.body && clonedDoc.body) {
    const liveWalker = liveDoc.createTreeWalker(liveDoc.body, NodeFilter.SHOW_TEXT);
    const cloneWalker = clonedDoc.createTreeWalker(clonedDoc.body, NodeFilter.SHOW_TEXT);
    let liveNode = liveWalker.nextNode();
    let cloneNode = cloneWalker.nextNode();
    while (liveNode && cloneNode) {
      const list = textMarkers.get(liveNode as Text);
      if (list && list.length > 0) {
        // Insert from right to left so earlier offsets remain valid.
        // At identical offsets, place end sentinels before start sentinels.
        const sorted = [...list].sort(
          (a, b) =>
            b.offset - a.offset ||
            (a.kind === b.kind ? 0 : a.kind === "start" ? -1 : 1),
        );
        let text = (cloneNode as Text).data;
        for (const m of sorted) {
          const pos = Math.max(0, Math.min(text.length, m.offset));
          const token = m.kind === "start" ? startSentinel(m.index) : endSentinel(m.index);
          text = text.slice(0, pos) + token + text.slice(pos);
        }
        (cloneNode as Text).data = text;
      }
      liveNode = liveWalker.nextNode();
      cloneNode = cloneWalker.nextNode();
    }
  }

  if (imageMarkers.size > 0 && liveDoc.body && clonedDoc.body) {
    const liveWalker = liveDoc.createTreeWalker(liveDoc.body, NodeFilter.SHOW_ELEMENT);
    const cloneWalker = clonedDoc.createTreeWalker(clonedDoc.body, NodeFilter.SHOW_ELEMENT);
    const pending: Array<{ target: Element; indices: number[] }> = [];
    let liveEl = liveWalker.nextNode();
    let cloneEl = cloneWalker.nextNode();
    while (liveEl && cloneEl) {
      const indices = imageMarkers.get(liveEl as Element);
      if (indices) pending.push({ target: cloneEl as Element, indices });
      liveEl = liveWalker.nextNode();
      cloneEl = cloneWalker.nextNode();
    }
    for (const { target, indices } of pending) {
      const token = indices.map(imageSentinel).join("");
      target.parentNode?.insertBefore(clonedDoc.createTextNode(token), target.nextSibling);
    }
  }
}

function formatNoteCallout(note: string, title = "批注"): string {
  const lines = note.trim().split(/\r?\n/);
  return [`> [!note] ${title}`, ...lines.map((line) => (line.trim() ? `> ${line}` : ">"))].join("\n");
}

function splitBlockPrefix(line: string): { prefix: string; body: string } {
  const match = line.match(/^(\s*(?:#{1,6}\s+|(?:>\s*)+|(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?))(.*)$/);
  if (!match) return { prefix: "", body: line };
  return { prefix: match[1], body: match[2] };
}

function wrapSegment(text: string): string {
  if (!text.trim()) return text;
  const lead = text.match(/^\s*/)?.[0] ?? "";
  const trail = text.match(/\s*$/)?.[0] ?? "";
  const core = text.slice(lead.length, text.length - trail.length);
  if (!core) return text;
  return `${lead}==${core}==${trail}`;
}

export function applySentinelsToMarkdown(rawMarkdown: string, annotations: Mark[]): string {
  const embedded = new Set<number>();
  const notedEmitted = new Set<number>();
  const active = new Set<number>();
  const lines = rawMarkdown.split(/\r?\n/);
  const output: string[] = [];
  let inFence = false;
  let paragraphPendingNotes: Array<{ index: number; isImage: boolean }> = [];

  const flushParagraphNotes = () => {
    if (!paragraphPendingNotes.length) return;
    const callouts: string[] = [];
    for (const item of paragraphPendingNotes) {
      if (notedEmitted.has(item.index)) continue;
      const mark = annotations[item.index];
      if (!mark || !mark.note.trim()) continue;
      notedEmitted.add(item.index);
      callouts.push(formatNoteCallout(mark.note, item.isImage ? "图片批注" : "批注"));
    }
    paragraphPendingNotes = [];
    if (callouts.length) {
      output.push("");
      output.push(callouts.join("\n\n"));
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const strippedForFence = rawLine.replace(SENTINEL_RE, "");

    if (/^\s*(?:```|~~~)/.test(strippedForFence)) {
      if (!inFence) flushParagraphNotes();
      inFence = !inFence;
      // Still track sentinel state across fenced code blocks without injecting `==` inside code.
      for (const m of rawLine.matchAll(SENTINEL_RE)) {
        const kind = m[1];
        const idx = Number(m[2]);
        if (kind === "S") {
          active.add(idx);
          embedded.add(idx);
        } else if (kind === "E") {
          active.delete(idx);
          embedded.add(idx);
        } else if (kind === "IMG") {
          embedded.add(idx);
        }
      }
      output.push(strippedForFence);
      continue;
    }

    if (inFence) {
      for (const m of rawLine.matchAll(SENTINEL_RE)) {
        const kind = m[1];
        const idx = Number(m[2]);
        if (kind === "S") {
          active.add(idx);
          embedded.add(idx);
        } else if (kind === "E") {
          active.delete(idx);
          embedded.add(idx);
          paragraphPendingNotes.push({ index: idx, isImage: false });
        } else if (kind === "IMG") {
          embedded.add(idx);
          paragraphPendingNotes.push({ index: idx, isImage: true });
        }
      }
      output.push(strippedForFence);
      continue;
    }

    if (!strippedForFence.trim()) {
      // Update active state if any sentinels sit alone on a blank line.
      for (const m of rawLine.matchAll(SENTINEL_RE)) {
        const kind = m[1];
        const idx = Number(m[2]);
        if (kind === "S") {
          active.add(idx);
          embedded.add(idx);
        } else if (kind === "E") {
          active.delete(idx);
          embedded.add(idx);
          paragraphPendingNotes.push({ index: idx, isImage: false });
        } else if (kind === "IMG") {
          embedded.add(idx);
          paragraphPendingNotes.push({ index: idx, isImage: true });
        }
      }
      flushParagraphNotes();
      output.push("");
      continue;
    }

    // Split leading block syntax (headings, blockquotes, list bullets) before wrapping `==`.
    // First keep any leading sentinels that precede the block prefix.
    let working = rawLine;
    const leadingSentinels: RegExpMatchArray[] = [];
    while (true) {
      const m = working.match(/^\uE000LM(S|E|IMG):(\d+)\uE001/);
      if (!m) break;
      leadingSentinels.push(m);
      working = working.slice(m[0].length);
    }
    for (const m of leadingSentinels) {
      const kind = m[1];
      const idx = Number(m[2]);
      if (kind === "S") {
        active.add(idx);
        embedded.add(idx);
      } else if (kind === "E") {
        active.delete(idx);
        embedded.add(idx);
        paragraphPendingNotes.push({ index: idx, isImage: false });
      } else if (kind === "IMG") {
        embedded.add(idx);
        paragraphPendingNotes.push({ index: idx, isImage: true });
      }
    }

    const { prefix, body } = splitBlockPrefix(working);
    const parts: string[] = [prefix];
    let lastPos = 0;
    const regex = new RegExp(SENTINEL_RE.source, "g");
    let match: RegExpExecArray | null;
    while ((match = regex.exec(body)) !== null) {
      const chunk = body.slice(lastPos, match.index);
      if (chunk) {
        parts.push(active.size > 0 ? wrapSegment(chunk) : chunk);
      }
      const kind = match[1];
      const idx = Number(match[2]);
      if (kind === "S") {
        active.add(idx);
        embedded.add(idx);
      } else if (kind === "E") {
        active.delete(idx);
        embedded.add(idx);
        paragraphPendingNotes.push({ index: idx, isImage: false });
      } else if (kind === "IMG") {
        embedded.add(idx);
        paragraphPendingNotes.push({ index: idx, isImage: true });
      }
      lastPos = match.index + match[0].length;
    }
    const tail = body.slice(lastPos);
    if (tail) {
      parts.push(active.size > 0 ? wrapSegment(tail) : tail);
    }
    output.push(parts.join("").replace(/==(\s*)==/g, "$1"));
  }

  flushParagraphNotes();

  // Also emit notes for embedded marks whose end sentinel was clipped off.
  for (const idx of embedded) {
    if (notedEmitted.has(idx)) continue;
    const mark = annotations[idx];
    if (mark && mark.note.trim()) {
      notedEmitted.add(idx);
      output.push("");
      output.push(formatNoteCallout(mark.note, mark.anchor.kind === "element" ? "元素批注" : "批注"));
    }
  }

  // Fallback section for annotations outside the extracted main article.
  const missed = annotations
    .map((mark, index) => ({ mark, index }))
    .filter(({ index }) => !embedded.has(index));
  if (missed.length) {
    const blocks = missed.map(({ mark }) => {
      const quote = mark.text
        .trim()
        .split(/\r?\n/)
        .map((line) => (line.trim() ? `> ${line}` : ">"))
        .join("\n");
      const note = mark.note.trim() ? `\n\n${formatNoteCallout(mark.note)}` : "";
      return `${quote}${note}`;
    });
    output.push("", "---", "", "## 其他摘录与批注", "", blocks.join("\n\n"));
  }

  return output
    .join("\n")
    .replace(SENTINEL_RE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function captureArticleSnapshot(
  doc: Document,
  url: string,
  annotations: Mark[],
): ArticleSnapshot {
  const textMarkers = collectTextMarkers(doc, annotations);
  const imageMarkers = collectImageElementMarkers(doc, annotations);

  const clonedDoc = doc.cloneNode(true) as Document;
  injectSentinelsIntoClone(doc, clonedDoc, textMarkers, imageMarkers);
  hydrateShadowTranslations(doc, clonedDoc);

  // Strip extension overlay host, preserve bilingual translations, and normalize lazy images.
  clonedDoc.getElementById(HOST)?.remove();
  normalizeTranslations(clonedDoc);
  normalizeLazyImages(clonedDoc);

  const parsed = new Defuddle(clonedDoc, {
    url,
    markdown: true,
    useAsync: false,
  }).parse();

  const rawMarkdown = (parsed.contentMarkdown || parsed.content || "").trim();
  if (!rawMarkdown) {
    throw Error("未能从当前页面提取到正文内容");
  }

  const markdown = applySentinelsToMarkdown(rawMarkdown, annotations);
  if (!markdown) {
    throw Error("未能从当前页面提取到正文内容");
  }

  const snapshot: ArticleSnapshot = {
    markdown: markdown.slice(0, 2_000_000),
    savedAt: new Date().toISOString(),
    annotationCount: annotations.length,
  };
  if (parsed.author?.trim()) snapshot.author = parsed.author.trim().slice(0, 500);
  if (parsed.published?.trim()) snapshot.published = parsed.published.trim().slice(0, 200);
  if (parsed.site?.trim()) snapshot.site = parsed.site.trim().slice(0, 500);
  if (typeof parsed.wordCount === "number" && parsed.wordCount >= 0) {
    snapshot.wordCount = Math.floor(parsed.wordCount);
  }
  return snapshot;
}
