import { HOST } from "./anchors";

export type CaretPoint = { node: Text; offset: number };
export type ResizeEdge = "start" | "end";

const before = (a: Range, how: number, b: Range) => a.compareBoundaryPoints(how, b) < 0;

/** One continuous range from the first painted piece's start to the last one's end. */
export function markSpan(ranges: readonly Range[]): Range | null {
  if (!ranges.length) return null;
  const doc = ranges[0].startContainer.ownerDocument ?? document;
  let first = ranges[0], last = ranges[0];
  for (const r of ranges) {
    if (before(r, Range.START_TO_START, first)) first = r;
    if (before(last, Range.END_TO_END, r)) last = r;
  }
  const span = doc.createRange();
  span.setStart(first.startContainer, first.startOffset);
  span.setEnd(last.endContainer, last.endOffset);
  return span;
}

/** Union of two ranges when they overlap or touch; null when they are apart. */
export function touchingUnion(a: Range, b: Range): Range | null {
  // a.start <= b.end && a.end >= b.start
  if (a.compareBoundaryPoints(Range.END_TO_START, b) > 0) return null;
  if (a.compareBoundaryPoints(Range.START_TO_END, b) < 0) return null;
  const doc = a.startContainer.ownerDocument ?? document;
  const union = doc.createRange();
  const start = before(a, Range.START_TO_START, b) ? a : b;
  const end = before(a, Range.END_TO_END, b) ? b : a;
  union.setStart(start.startContainer, start.startOffset);
  union.setEnd(end.endContainer, end.endOffset);
  return union;
}

/**
 * The first existing highlight (in document order) that a new selection
 * overlaps or touches and would actually grow. A selection wholly inside a
 * highlight (e.g. to copy part of it) is not an extension.
 */
export function extensionCandidate(
  selection: Range,
  marks: Iterable<{ id: string; ranges: readonly Range[] }>,
): { id: string; union: Range } | null {
  let best: { id: string; union: Range; span: Range } | null = null;
  for (const mark of marks) {
    const span = markSpan(mark.ranges);
    if (!span) continue;
    const union = touchingUnion(selection, span);
    if (!union) continue;
    const grows = before(union, Range.START_TO_START, span) || before(span, Range.END_TO_END, union);
    if (!grows) continue;
    if (!best || before(span, Range.START_TO_START, best.span)) best = { id: mark.id, union, span };
  }
  return best && { id: best.id, union: best.union };
}

/** Move one edge of a span to a caret point; null if the range would invert or be empty. */
export function resizeRange(span: Range, edge: ResizeEdge, point: CaretPoint): Range | null {
  const doc = span.startContainer.ownerDocument ?? document;
  const next = doc.createRange();
  try {
    if (edge === "start") {
      next.setEnd(span.endContainer, span.endOffset);
      next.setStart(point.node, point.offset);
    } else {
      next.setStart(span.startContainer, span.startOffset);
      next.setEnd(point.node, point.offset);
    }
  } catch {
    return null;
  }
  // Setting a boundary past the other one collapses the range.
  if (next.collapsed || !next.toString().trim()) return null;
  return next;
}

/** Text caret under a viewport point, ignoring LocalMark's own overlay. */
export function caretAt(x: number, y: number, doc: Document = document): CaretPoint | null {
  const d = doc as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  let node: Node | undefined, offset = 0;
  if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y);
    node = p?.offsetNode;
    offset = p?.offset ?? 0;
  } else if (d.caretRangeFromPoint) {
    const r = d.caretRangeFromPoint(x, y);
    node = r?.startContainer;
    offset = r?.startOffset ?? 0;
  }
  if (!node || node.nodeType !== Node.TEXT_NODE) return null;
  if (node.parentElement?.closest("#" + HOST)) return null;
  return { node: node as Text, offset };
}

/** Visible line boxes of a range: first box for the start handle, last for the end handle. */
export function edgeRects(range: Range): { start: DOMRect; end: DOMRect } | null {
  const rects = [...range.getClientRects()].filter(r => r.width > 0 || r.height > 0);
  if (!rects.length) return null;
  return { start: rects[0], end: rects[rects.length - 1] };
}
