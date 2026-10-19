import type { SubtitleCue } from "./video-transcript";

export type TranscriptMatch = {
  cueIndex: number;
  start: number;
  end: number;
  order: number;
};

export function transcriptMatches(cues: SubtitleCue[], query: string): TranscriptMatch[] {
  const needle = query.trim();
  if (!needle) return [];
  const pattern = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  const matches: TranscriptMatch[] = [];
  cues.forEach((cue, cueIndex) => {
    for (const match of cue.text.matchAll(pattern)) {
      matches.push({ cueIndex, start: match.index, end: match.index + match[0].length, order: matches.length });
    }
  });
  return matches;
}
