import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { VideoMark } from "../src/model";
import {
  buildCleanedSentences,
  buildVideoArticleSnapshot,
  parseCleanedParagraphs,
  resolveCleanedMarksByParagraph,
  resolveTimeMarkInCleanedSentences,
} from "../src/video-ai";

function makeMark(overrides: Partial<VideoMark>): VideoMark {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    kind: "subtitle",
    videoKey: "bilibili:BV1test:1",
    time: 10,
    trackId: "ai-zh",
    text: "",
    note: "",
    color: "yellow",
    createdAt: "2026-12-12T00:00:00.000Z",
    updatedAt: "2026-12-12T00:00:00.000Z",
    ...overrides,
  };
}

describe("cleaned article time-mark mapping, cloud snapshot inlining, and fullscreen reader UI", () => {
  const sampleMarkdown = [
    "## 第一章 背景介绍",
    "",
    "[00:00] 艾恩艾尔族利用独角兽的力量开发出了传送门。但是在很多年后他们失去了开门的能力。于是他们开始培育上古之血。",
    "",
    "[01:00] 几百年过去，上古之血的基因流传到了辛特拉王室。希里正是最后的继承人。",
  ].join("\n");

  it("refines Chinese timeline marks to the best-matching local sentence even if timestamp skews slightly", () => {
    const paragraphs = parseCleanedParagraphs(sampleMarkdown);
    const sentenceMap = buildCleanedSentences(paragraphs, 120);
    // Timestamp 00:35 falls into sentence 2 by length proportion,
    // but the original subtitle text clearly matches sentence 1 ("独角兽的力量" / "传送门").
    const mark = makeMark({
      time: 35,
      text: "艾恩艾尔族利用独角兽的力量开发出传送门",
    });
    const resolved = resolveTimeMarkInCleanedSentences(sentenceMap, mark);
    expect(resolved).not.toBeNull();
    const para = paragraphs.find((p) => p.index === resolved!.paragraphIndex)!;
    expect(para.text.slice(resolved!.start, resolved!.end)).toContain("独角兽的力量");
  });

  it("falls back to timestamp interpolation for cross-language or textless legacy keyframes", () => {
    const paragraphs = parseCleanedParagraphs(sampleMarkdown);
    const sentenceMap = buildCleanedSentences(paragraphs, 120);
    const englishMark = makeMark({
      kind: "keyframe",
      time: 108,
      text: "Ciri is the last heir of the Elder Blood",
    });
    const resolved = resolveTimeMarkInCleanedSentences(sentenceMap, englishMark);
    expect(resolved).not.toBeNull();
    const para = paragraphs.find((p) => p.index === resolved!.paragraphIndex)!;
    expect(para.text.slice(resolved!.start, resolved!.end)).toContain("希里正是最后的继承人");
  });

  it("resolves both direct deepseek-article marks and mapped timeline/keyframe marks together", () => {
    const paragraphs = parseCleanedParagraphs(sampleMarkdown);
    const sentenceMap = buildCleanedSentences(paragraphs, 120);
    const marks = [
      makeMark({
        id: "00000000-0000-4000-8000-000000000011",
        trackId: "deepseek-article",
        text: "希里正是最后的继承人",
        from: { index: 2, start: 60, end: 120, text: "希里正是最后的继承人" },
        to: { index: 2, start: 60, end: 120, text: "希里正是最后的继承人" },
        note: "核心主角设定",
      }),
      makeMark({
        id: "00000000-0000-4000-8000-000000000012",
        kind: "subtitle",
        trackId: "ai-zh",
        time: 50,
        text: "开始培育上古之血",
        note: "上古之血起源",
      }),
    ];
    const byPara = resolveCleanedMarksByParagraph(paragraphs, sentenceMap, marks);
    expect(byPara.get(1)?.length).toBe(1);
    expect(byPara.get(2)?.length).toBe(1);
  });

  it("inlines mapped timeline highlights and notes into buildVideoArticleSnapshot markdown", () => {
    const snapshot = buildVideoArticleSnapshot({
      title: "巫师世界观",
      url: "https://www.bilibili.com/video/BV1test/?p=1",
      site: "bilibili",
      cleanedMarkdown: sampleMarkdown,
      marks: [
        makeMark({
          id: "00000000-0000-4000-8000-000000000021",
          kind: "subtitle",
          trackId: "ai-zh",
          time: 48,
          text: "于是他们开始培育上古之血",
          note: "上古之血的由来",
        }),
      ],
    });
    expect(snapshot.markdown).toContain("==于是他们开始培育上古之血。==");
    expect(snapshot.markdown).toContain("> [!note]\n> 上古之血的由来");
    expect(snapshot.markdown).not.toContain("## 原字幕摘录与批注");
  });

  it("includes fullscreen cleaned-article timeline rail, inline note cards, and unified quick-highlight", () => {
    const tsx = readFileSync("src/VideoTranscript.tsx", "utf8");
    const css = readFileSync("src/video-transcript.css", "utf8");
    expect(tsx).toContain('const effectiveKind: VideoMark["kind"] = kind === "keyframe" && cue ? "subtitle" : kind;');
    expect(tsx).toContain("cleaned-timeline-rail");
    expect(tsx).toContain("cleaned-inline-notes");
    expect(css).toContain(".cleaned-timeline-rail");
    expect(css).toContain(".cleaned-inline-note");
    expect(css).toMatch(/\.cleaned-inline-note[\s\S]*?font-size:\s*calc\(13px \* var\(--zoom-scale, 1\)\)/);
  });
});
