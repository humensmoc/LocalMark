import { describe, expect, it } from "vitest";
import { emptyLibrary } from "../src/model";
import {
  buildSharedMarks,
  buildSharedOverlay,
  matchesSharedTargetUrl,
  mergeSharedOverlayIntoLibrary,
} from "../src/shared-view";

const sampleTextAnchor = {
  kind: "text" as const,
  exact: "核心玩法循环",
  prefix: "游戏设计中的",
  suffix: "非常重要",
  start: 12,
  end: 18,
};

describe("shared-view", () => {
  it("builds overlay and read-only marks from public share payload", () => {
    const overlay = buildSharedOverlay("https://localmark.humensmoc.com/", "tok123", {
      ownerName: "Alice",
      title: "游戏设计笔记",
      url: "https://example.com/post?a=1#section",
      comment: "值得精读",
      createdAt: 1732960000,
      expiresAt: null,
      annotations: [
        { text: "核心玩法循环", note: "重点", color: "yellow", anchor: sampleTextAnchor },
        { text: "无锚点旧快照", note: "旧版数据", color: "pink" },
      ],
      videoMarks: [],
    });

    expect(overlay.webModeUrl).toBe("https://localmark.humensmoc.com/share/tok123?mode=web");
    expect(overlay.canonicalTargetUrl).toBe("https://example.com/post?a=1");

    const marks = buildSharedMarks(overlay);
    expect(marks).toHaveLength(1);
    expect(marks[0].text).toBe("核心玩法循环");
    expect(marks[0].note).toBe("重点");
    expect(marks[0].anchor).toEqual(sampleTextAnchor);
  });

  it("matches target URL across protocol upgrade and tracking params", () => {
    const overlay = buildSharedOverlay("https://localmark.humensmoc.com", "tok", {
      ownerName: "Alice",
      title: "Article",
      url: "http://example.com/articles/123/",
      annotations: [],
      videoMarks: [],
    });

    expect(matchesSharedTargetUrl("https://www.example.com/articles/123?utm_source=share", overlay)).toBe(true);
    expect(matchesSharedTargetUrl("https://example.com/articles/456", overlay)).toBe(false);
  });

  it("merges shared overlay into library with deduplication and preserves existing user comment", async () => {
    const lib = emptyLibrary();
    const overlay = buildSharedOverlay("https://localmark.humensmoc.com", "tok", {
      ownerName: "Alice",
      title: "游戏设计笔记",
      url: "https://example.com/post",
      comment: "分享者的总评",
      annotations: [
        { text: "核心玩法循环", note: "重点", color: "green", anchor: sampleTextAnchor },
      ],
      videoMarks: [
        {
          kind: "keyframe",
          videoKey: "bilibili:BV1test",
          time: 30,
          text: "Boss 战转阶段",
          note: "镜头切换很棒",
          color: "blue",
        },
      ],
    });

    let seq = 0;
    const nextUuid = () => `11111111-1111-4111-8111-${String(++seq).padStart(12, "0")}`;

    const first = await mergeSharedOverlayIntoLibrary(lib, overlay, {
      now: "2026-12-01T15:00:00.000Z",
      createId: nextUuid,
    });
    expect(first.importedAnnotations).toBe(1);
    expect(first.importedVideoMarks).toBe(1);
    expect(first.skippedDuplicates).toBe(0);

    const entry = lib.entries[first.pageId];
    expect(entry).toBeDefined();
    expect(entry.page.schemaVersion).toBe(4);
    expect(entry.page.comment).toBe("分享者的总评");
    expect(entry.page.annotations).toHaveLength(1);
    expect(entry.page.videoMarks).toHaveLength(1);
    expect(entry.dirty).toBe(true);

    // Importing a second time skips duplicates and does not overwrite user's edited comment
    entry.page.comment = "我自己的总结";
    const second = await mergeSharedOverlayIntoLibrary(lib, overlay, {
      now: "2026-12-01T15:05:00.000Z",
      createId: nextUuid,
    });
    expect(second.importedAnnotations).toBe(0);
    expect(second.importedVideoMarks).toBe(0);
    expect(second.skippedDuplicates).toBe(2);
    expect(entry.page.comment).toBe("我自己的总结");
    expect(entry.page.annotations).toHaveLength(1);
  });
});
