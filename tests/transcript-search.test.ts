import { describe, expect, it } from "vitest";
import { transcriptMatches } from "../src/transcript-search";

describe("transcript search", () => {
  const cues = [
    { start: 0, end: 1, text: "Search, search again" },
    { start: 1, end: 2, text: "A literal [word] and 搜索" },
  ];

  it("counts each literal occurrence in transcript order, including repeats in one cue", () => {
    expect(transcriptMatches(cues, "SEARCH")).toEqual([
      { cueIndex: 0, start: 0, end: 6, order: 0 },
      { cueIndex: 0, start: 8, end: 14, order: 1 },
    ]);
    expect(transcriptMatches(cues, "[word]")).toEqual([
      { cueIndex: 1, start: 10, end: 16, order: 0 },
    ]);
    expect(transcriptMatches(cues, "搜索")).toHaveLength(1);
    expect(transcriptMatches(cues, "   ")).toEqual([]);
  });
});
