export type QuoteRange = { start: number; end: number };

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Find every loose occurrence of `needle` in `slice`. Runs of whitespace in the
 * needle (including the newlines a text selection produces) match any run of
 * whitespace in the slice, so soft line breaks in the source markdown still
 * line up with a saved quote.
 */
function looseRanges(slice: string, needle: string): QuoteRange[] {
  const trimmed = needle.trim();
  if (!trimmed || !slice) return [];
  const pattern = trimmed
    .split(/\s+/)
    .map(escapeRegExp)
    .join("\\s+");
  const re = new RegExp(pattern, "g");
  const out: QuoteRange[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(slice)) !== null) {
    out.push({ start: match.index, end: match.index + match[0].length });
    if (match.index === re.lastIndex) re.lastIndex += 1;
  }
  return out;
}

const MIN_PARTIAL_LENGTH = 4;

/**
 * Find the ranges of `slice` covered by a saved highlight quote.
 *
 * A selection made across paragraph boundaries keeps newlines in its text,
 * while the markdown renderer hands us one paragraph (or one source line) at
 * a time. Match the whole quote inside a single slice first; when that fails,
 * treat the quote as its line segments: a slice may end with the first segment
 * (the start paragraph), start with the last segment (the end paragraph), or
 * sit entirely inside one of the middle segments.
 */
export function findQuoteHighlightRanges(
  slice: string,
  quoteText: string,
): QuoteRange[] {
  const quote = (quoteText || "").trim();
  if (!slice || quote.length < 2) return [];
  const whole = looseRanges(slice, quote);
  if (whole.length > 0) return [whole[0]];

  const parts = quote
    .split(/\n+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 2);
  if (parts.length < 2) return [];

  const first = parts[0];
  const last = parts[parts.length - 1];
  if (first.length >= MIN_PARTIAL_LENGTH) {
    const tailHits = looseRanges(slice, first).filter((hit) => !slice.slice(hit.end).trim());
    if (tailHits.length > 0) return [tailHits[tailHits.length - 1]];
  }
  if (last.length >= MIN_PARTIAL_LENGTH) {
    const headHits = looseRanges(slice, last).filter((hit) => !slice.slice(0, hit.start).trim());
    if (headHits.length > 0) return [headHits[0]];
  }
  if (parts.length > 2) {
    const normSlice = slice.replace(/\s+/g, " ").trim().toLowerCase();
    if (normSlice.length >= MIN_PARTIAL_LENGTH) {
      const inMiddle = parts
        .slice(1, -1)
        .some((part) =>
          part.replace(/\s+/g, " ").trim().toLowerCase().includes(normSlice),
        );
      if (inMiddle) return [{ start: 0, end: slice.length }];
    }
  }
  return [];
}
