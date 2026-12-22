import { describe, expect, it } from "vitest";
import type { VideoMark } from "../src/model";
import { buildVideoArticleSnapshot, parseCleanedParagraphs, snapshotToCleanedMarkdown } from "../src/video-ai";

// A device without the local draft only has the uploaded snapshot (page.article.markdown).
// It must read back as the plain cleaned text; highlights/notes come from page.videoMarks.
describe("snapshotToCleanedMarkdown", () => {
  const cleaned = "## [00:00] 开场\n\n[00:05] 第一段内容，这里讲了一件事。第二句话。\n\n[00:30] 第二段内容，另一件事。";
  const marks = [
    { id: "m1", kind: "subtitle", trackId: "deepseek-article", text: "这里讲了一件事", note: "我的批注", time: 5, color: "yellow" },
    { id: "m2", kind: "note", trackId: "manual", text: "", note: "孤立批注", time: 600, color: "yellow" },
  ] as unknown as VideoMark[];

  it("drops highlight markup, note callouts and the excerpt section", () => {
    const snapshot = buildVideoArticleSnapshot({ title: "T", url: "https://www.bilibili.com/video/BV1", cleanedMarkdown: cleaned, marks });
    expect(snapshot.markdown).toContain("==这里讲了一件事==");
    expect(snapshot.markdown).toContain("> [!note]");
    const restored = snapshotToCleanedMarkdown(snapshot.markdown!);
    expect(restored).not.toContain("==");
    expect(restored).not.toContain("[!note]");
    expect(restored).not.toContain("原字幕摘录与批注");
    const texts = parseCleanedParagraphs(restored).map((p) => [p.time, p.text]);
    expect(texts).toEqual(parseCleanedParagraphs(cleaned).map((p) => [p.time, p.text]));
  });

  it("leaves plain cleaned markdown unchanged in meaning", () => {
    expect(parseCleanedParagraphs(snapshotToCleanedMarkdown(cleaned))).toEqual(parseCleanedParagraphs(cleaned));
  });
});
