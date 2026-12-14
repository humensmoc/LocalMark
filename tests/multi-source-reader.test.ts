import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { inferPageSourceType, resolvePageOpenUrl } from "../src/model";
import { extractMarkdownToc, parseCiteSources } from "../web/src/ArticleMarkdown";
import {
  collectMarkdownFiles,
  inferDocOrigin,
  parseMarkdownFrontmatter,
} from "../scripts/sync-markdown.mjs";

describe("multi-source markdown & document reader helpers", () => {
  it("extracts H1-H4 TOC items and ignores headings inside fenced code blocks", () => {
    const md = [
      "# 主标题",
      "",
      "## 第一章 **核心概念**",
      "```markdown",
      "# 代码块里的伪标题",
      "## 不应该出现在目录里",
      "```",
      "### 1.1 [带链接标题](https://example.com)",
      "#### 四级标题 `code`",
      "##### 五级标题忽略",
    ].join("\n");

    const toc = extractMarkdownToc(md);
    expect(toc).toEqual([
      { id: "doc-toc-0", level: 1, text: "主标题" },
      { id: "doc-toc-1", level: 2, text: "第一章 核心概念" },
      { id: "doc-toc-2", level: 3, text: "1.1 带链接标题" },
      { id: "doc-toc-3", level: 4, text: "四级标题 code" },
    ]);
  });

  it("parses [cite source] lines for hover preview cards and external links", () => {
    const md = [
      "这是一条有引用的结论 [cite: 1, 2]。",
      "",
      "## 来源",
      "[cite source] 1. Game8 — Relationships Guide — 拖动互动机制 - https://example.com/1",
      "[cite-source] 2. [[MarkdownSideBar]] — Vault 内笔记 — [MarkdownSideBar](https://example.com/2)",
    ].join("\n");

    const sources = parseCiteSources(md);
    expect(sources.size).toBe(2);
    expect(sources.get("1")?.title).toBe("来源 1 · Game8");
    expect(sources.get("1")?.links[0]?.href).toBe("https://example.com/1");
    expect(sources.get("2")?.title).toBe("来源 2 · MarkdownSideBar");
    expect(sources.get("2")?.links[0]?.href).toBe("https://example.com/2");
  });

  it("defaults web/video/podcast entries to original URL, respects reader mode when article exists, and routes markdown_doc to DocumentReader", () => {
    const server = "https://localmark.humensmoc.com/";

    const webPage = {
      id: "0123456789abcdef",
      url: "https://example.com/article",
      sourceType: "web" as const,
    };
    expect(inferPageSourceType(webPage)).toBe("web");
    expect(resolvePageOpenUrl(webPage, server)).toBe("https://example.com/article");

    const mdPage = {
      id: "fedcba9876543210",
      url: "https://localmark.local/doc/fedcba9876543210",
      sourceType: "markdown_doc" as const,
    };
    expect(inferPageSourceType(mdPage)).toBe("markdown_doc");
    expect(resolvePageOpenUrl(mdPage, server)).toBe(
      "https://localmark.humensmoc.com/doc/fedcba9876543210",
    );

    const podcastPageNoArticle = {
      id: "1122334455667788",
      url: "https://www.xiaoyuzhoufm.com/episode/abc123",
    };
    expect(inferPageSourceType(podcastPageNoArticle)).toBe("podcast_transcript");
    expect(resolvePageOpenUrl(podcastPageNoArticle, server)).toBe(
      "https://www.xiaoyuzhoufm.com/episode/abc123",
    );
    expect(resolvePageOpenUrl(podcastPageNoArticle, server, { webOpenMode: "reader" })).toBe(
      "https://www.xiaoyuzhoufm.com/episode/abc123",
    );

    const videoPageWithArticle = {
      id: "aabbccddeeff0011",
      url: "https://www.bilibili.com/video/BV1test/?p=1",
      article: {
        markdown: "# 整理文字版",
        savedAt: "2026-12-12T00:00:00.000Z",
      },
    };
    expect(inferPageSourceType(videoPageWithArticle)).toBe("video_transcript");
    expect(resolvePageOpenUrl(videoPageWithArticle, server)).toBe(
      "https://www.bilibili.com/video/BV1test/?p=1",
    );
    expect(resolvePageOpenUrl(videoPageWithArticle, server, { webOpenMode: "reader" })).toBe(
      "https://localmark.humensmoc.com/doc/aabbccddeeff0011",
    );
  });

  it("parses YAML frontmatter and scans whitelist directories while excluding system directories", async () => {
    const parsed = parseMarkdownFrontmatter(
      [
        "---",
        "title: 研报测试",
        "category: 游戏设计",
        "tags:",
        "  - 关卡",
        "  - 叙事",
        "---",
        "",
        "# 研报测试",
        "正文内容",
      ].join("\n"),
      "fallback",
    );
    expect(parsed.title).toBe("研报测试");
    expect(parsed.category).toBe("游戏设计");
    expect(parsed.tags).toEqual(["关卡", "叙事"]);
    expect(parsed.body).toContain("正文内容");

    expect(inferDocOrigin("_AI生成/AI/report.md")).toBe("ai_generated");
    expect(inferDocOrigin("Games/notes.md")).toBe("handwritten");

    const root = mkdtempSync(join(tmpdir(), "localmark-sync-"));
    try {
      mkdirSync(join(root, "_AI生成", "AI"), { recursive: true });
      mkdirSync(join(root, "Games"), { recursive: true });
      mkdirSync(join(root, "对话日志"), { recursive: true });
      writeFileSync(join(root, "_AI生成", "AI", "a.md"), "# A\nhello");
      writeFileSync(join(root, "Games", "b.md"), "# B\nworld");
      writeFileSync(join(root, "对话日志", "c.md"), "# C\nignored");

      const files = await collectMarkdownFiles(root, {
        includes: ["_AI生成", "Games", "对话日志"],
      });
      expect(files.map((f) => f.sourcePath).sort()).toEqual([
        "Games/b.md",
        "_AI生成/AI/a.md",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
