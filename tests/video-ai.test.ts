import { describe, expect, it } from "vitest";
import {
  activeCleanedSentenceId,
  buildCleanedSentences,
  buildVideoArticleSnapshot,
  chunkCues,
  normalizeChunkTimestamps,
  parseCleanedParagraphs,
  parseTimestampTag,
  safeCodePointSlice,
  sanitizeForJson,
  videoTimestampUrl,
} from "../src/video-ai";
import type { SubtitleCue } from "../src/video-transcript";
import type { VideoMark } from "../src/model";

describe("video-ai helpers", () => {
  it("chunks cues into ~4-minute windows without splitting cues", () => {
    const cues: SubtitleCue[] = [
      { start: 0, end: 10, text: "a" },
      { start: 120, end: 130, text: "b" },
      { start: 250, end: 260, text: "c" },
      { start: 500, end: 510, text: "d" },
    ];
    const chunks = chunkCues(cues, 240);
    expect(chunks.length).toBe(3);
    expect(chunks[0].map((c) => c.text)).toEqual(["a", "b"]);
    expect(chunks[1].map((c) => c.text)).toEqual(["c"]);
    expect(chunks[2].map((c) => c.text)).toEqual(["d"]);
  });

  it("snaps paragraph timestamps to real cue times and enforces monotonicity", () => {
    const chunk: SubtitleCue[] = [
      { start: 0, end: 5, text: "开场" },
      { start: 24, end: 30, text: "第二段" },
      { start: 52, end: 60, text: "第三段" },
    ];
    const raw = [
      "[00:02] 第一段内容。",
      "",
      "[00:25] 第二段内容。",
      "",
      "[09:59] 幻觉时间戳段落。",
      "",
      "[00:50] 第三段内容。",
    ].join("\n");
    const { markdown, lastTime } = normalizeChunkTimestamps(raw, chunk, 0);
    expect(lastTime).toBe(52);
    const paras = parseCleanedParagraphs(markdown);
    expect(paras.map((p) => p.time)).toEqual([0, 24, null, 52]);
  });

  it("parses timestamps and builds clickable Bilibili/YouTube links", () => {
    expect(parseTimestampTag("01:25")).toBe(85);
    expect(parseTimestampTag("1:02:03")).toBe(3723);
    expect(videoTimestampUrl("https://www.bilibili.com/video/BV1BJyDzqEdX/", 226)).toBe(
      "https://www.bilibili.com/video/BV1BJyDzqEdX/?t=226",
    );
    expect(videoTimestampUrl("https://www.youtube.com/watch?v=abc123", 95)).toBe(
      "https://www.youtube.com/watch?v=abc123&t=95s",
    );
  });

  it("builds ArticleSnapshot with clickable timestamps and merged highlights/notes", () => {
    const cleaned = [
      "## 核心问题",
      "",
      "[03:44] 还有一个文档编辑器的图片缩略图功能，也是建立在 Hermes 的 Python 环境上的。",
    ].join("\n");
    const marks: VideoMark[] = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        kind: "subtitle",
        videoKey: "bilibili:BV1BJyDzqEdX:1",
        time: 224,
        trackId: "deepseek-article",
        from: { index: 1, start: 224, end: 249, text: "建立在 Hermes 的 Python 环境上的" },
        to: { index: 1, start: 224, end: 249, text: "建立在 Hermes 的 Python 环境上的" },
        text: "建立在 Hermes 的 Python 环境上的",
        note: "典型隐式依赖耦合案例",
        color: "yellow",
        createdAt: "2026-12-04T14:00:00.000Z",
        updatedAt: "2026-12-04T14:00:00.000Z",
      },
    ];
    const snap = buildVideoArticleSnapshot({
      title: "Hermes Agent",
      url: "https://www.bilibili.com/video/BV1BJyDzqEdX/",
      author: "云八云",
      site: "bilibili",
      cleanedMarkdown: cleaned,
      marks,
    });
    expect(snap.site).toBe("Bilibili");
    expect(snap.annotationCount).toBe(1);
    expect(snap.markdown).toContain("[3:44](https://www.bilibili.com/video/BV1BJyDzqEdX/?t=224)");
    expect(snap.markdown).toContain("==建立在 Hermes 的 Python 环境上的==");
    expect(snap.markdown).toContain("> [!note]\n> 典型隐式依赖耦合案例");
  });

  it("strips lone UTF-16 surrogates when slicing emoji-heavy descriptions", () => {
    const broken = "前缀" + "\ud83d" + "后缀\x00";
    expect(sanitizeForJson(broken)).toBe("前缀后缀");
    const withEmoji = "a".repeat(599) + "🚀" + "b";
    const sliced = safeCodePointSlice(withEmoji, 600);
    expect(sliced).toBe("a".repeat(599) + "🚀");
    expect(() => JSON.stringify({ content: sliced })).not.toThrow();
  });

  it("maps punctuation-split sentences to monotonic timestamps and resolves active playback sentence", () => {
    const md = [
      "[00:00] 第一句开场。第二句展开说明！第三句总结。",
      "",
      "[00:30] 下一段开始了。",
    ].join("\n");
    const paras = parseCleanedParagraphs(md);
    const map = buildCleanedSentences(paras, 50);
    const p0 = map.get(0)!;
    expect(p0.length).toBe(3);
    expect(p0[0].start).toBe(0);
    expect(p0[0].end).toBeGreaterThan(0);
    expect(p0[1].start).toBeGreaterThanOrEqual(p0[0].end - 0.01);
    expect(p0[2].end).toBe(30);
    expect(activeCleanedSentenceId(map, 1)).toBe("0:0");
    expect(activeCleanedSentenceId(map, 15)).toBe("0:1");
    expect(activeCleanedSentenceId(map, 32)).toBe("1:0");
  });

  it("parses structured 3-stage markdown headers, speakers, lists, and separates subtitle vs article marks", () => {
    const md = [
      "## 摘要",
      "",
      "这是一段全篇摘要。",
      "",
      "## 核心观点",
      "",
      "- **观点一**：展开说明。",
      "- **观点二**：继续展开。",
      "",
      "---",
      "",
      "## 正文",
      "",
      "### 01. 开场介绍（0:30）",
      "",
      "**主持人（老蒋）**",
      "",
      "[0:30] 这是整理后的正式中文正文。",
    ].join("\n");
    const paras = parseCleanedParagraphs(md);
    expect(paras.map((p) => p.kind)).toEqual([
      "heading",
      "paragraph",
      "heading",
      "list",
      "divider",
      "heading",
      "heading",
      "speaker",
      "paragraph",
    ]);
    expect(paras[6].headingLevel).toBe(3);
    expect(paras[6].time).toBe(30);
    // Only timed body paragraphs get sentence playback maps (not summary/list/speaker)
    const map = buildCleanedSentences(paras, 90);
    expect(Array.from(map.keys())).toEqual([8]);

    const marks: VideoMark[] = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        kind: "subtitle",
        videoKey: "bilibili:BV1test:1",
        time: 30,
        trackId: "ai-zh",
        from: { index: 0, start: 30, end: 35, text: "原生字幕错词" },
        to: { index: 0, start: 30, end: 35, text: "原生字幕错词" },
        text: "原生字幕错词",
        note: "保留原文高亮",
        color: "pink",
        createdAt: "2026-12-05T10:00:00.000Z",
        updatedAt: "2026-12-05T10:00:00.000Z",
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        kind: "subtitle",
        videoKey: "bilibili:BV1test:1",
        time: 30,
        trackId: "deepseek-article",
        from: { index: 8, start: 30, end: 40, text: "正式中文正文" },
        to: { index: 6, start: 30, end: 40, text: "正式中文正文" },
        text: "正式中文正文",
        note: "整理稿批注",
        color: "yellow",
        createdAt: "2026-12-05T10:05:00.000Z",
        updatedAt: "2026-12-05T10:05:00.000Z",
      },
    ];
    const snap = buildVideoArticleSnapshot({
      title: "测试视频",
      url: "https://www.bilibili.com/video/BV1test/",
      site: "bilibili",
      cleanedMarkdown: md,
      marks,
    });
    expect(snap.markdown).toContain("### 01. 开场介绍（0:30）");
    expect(snap.markdown).toContain("**主持人（老蒋）**");
    expect(snap.markdown).toContain("==正式中文正文==");
    expect(snap.markdown).toContain("## 原字幕摘录与批注");
    expect(snap.markdown).toContain("==原生字幕错词== 保留原文高亮");
  });
});
