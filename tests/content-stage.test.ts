import { describe, expect, it } from "vitest";
import { CONTENT_STAGES, contentStageMeta, inferPageContentStage } from "../src/model";

describe("four-stage content lifecycle inference", () => {
  it("exposes 4 ordered stage descriptors", () => {
    expect(CONTENT_STAGES.map((s) => s.short)).toEqual(["原始", "文本", "MD", "清洗"]);
    expect(contentStageMeta(3).name).toBe("Markdown");
  });

  it("infers stage 1 for raw web pages and stage 3 when full markdown article is saved", () => {
    expect(
      inferPageContentStage({
        url: "https://example.com/post",
        sourceType: "web",
        videoMarks: [],
        article: undefined,
      }),
    ).toBe(1);

    expect(
      inferPageContentStage({
        url: "https://example.com/post",
        sourceType: "web",
        videoMarks: [],
        article: {
          markdown: "# Title\n\nBody text",
          savedAt: "2026-12-07T00:00:00.000Z",
        },
      }),
    ).toBe(3);

    expect(
      inferPageContentStage(
        {
          url: "https://example.com/post",
          sourceType: "web",
          videoMarks: [],
          article: {
            markdown: "# Title\n\nBody text",
            savedAt: "2026-12-07T00:00:00.000Z",
          },
        },
        { hasCleanedVersion: true },
      ),
    ).toBe(4);
  });

  it("infers stage 2 for uncleaned podcast/video transcripts and stage 4 for AI-cleaned ones", () => {
    expect(
      inferPageContentStage({
        url: "https://www.gcores.com/radios/183674",
        sourceType: "podcast_transcript",
        videoMarks: [],
        article: {
          markdown: "# 标题\n\n> 来源：local（未精校原始逐字稿）\n\n正文",
          savedAt: "2026-12-07T00:00:00.000Z",
        },
      }),
    ).toBe(2);

    expect(
      inferPageContentStage({
        url: "https://www.bilibili.com/video/BV1xx",
        sourceType: "video_transcript",
        videoMarks: [],
        article: {
          markdown: "# 视频标题\n\n## 摘要\n\n这是 AI 整理后的内容",
          savedAt: "2026-12-07T00:00:00.000Z",
        },
      }),
    ).toBe(4);
  });

  it("infers stage 2 for videos with subtitle marks or local transcript before article save", () => {
    expect(
      inferPageContentStage(
        {
          url: "https://www.bilibili.com/video/BV1yy",
          sourceType: "video_transcript",
          videoMarks: [],
          article: undefined,
        },
        { hasTranscript: true },
      ),
    ).toBe(2);
  });

  it("infers stage 3 for local markdown docs and stage 4 when cleaned", () => {
    expect(
      inferPageContentStage(
        {
          url: "https://localmark.local/doc/abc",
          sourceType: "markdown_doc",
          videoMarks: [],
          article: undefined,
        },
        { markdownBody: "# Note\n\nHello" },
      ),
    ).toBe(3);

    expect(
      inferPageContentStage(
        {
          url: "https://localmark.local/doc/abc",
          sourceType: "markdown_doc",
          videoMarks: [],
          article: undefined,
        },
        { markdownBody: "# Note\n\nHello", hasCleanedVersion: true },
      ),
    ).toBe(4);
  });
});
