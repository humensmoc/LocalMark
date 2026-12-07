import { describe, expect, it } from "vitest";
import {
  formatThreadStatsBadge,
  inferPageSourceType,
  resolvePageOpenUrl,
  sourceTypeLabel,
  type Page,
  type PageThreadStats,
} from "../src/model";
import { matchesTagFilter } from "../src/TagFilters";
import { formatCardDate } from "../src/PageCard";
import { resolveMediaBadgeKind } from "../src/MediaBadge";
import {
  matchSelectionPopoverDisabled,
  normalizeSelectionPopoverRules,
  toggleHostSelectionPopoverDisabled,
  toggleUrlSelectionPopoverDisabled,
} from "../src/selection-popover-rules";

describe("selection popover disable rules", () => {
  it("pre-populates LocalMark web host by default and supports custom cloud host", () => {
    const rules = normalizeSelectionPopoverRules(null, "https://notes.example.com/");
    expect(rules.hosts).toContain("localmark.humensmoc.com");
    expect(rules.hosts).toContain("notes.example.com");

    const localMarkMatch = matchSelectionPopoverDisabled(
      rules,
      "https://localmark.humensmoc.com/doc/abcd1234abcd1234",
    );
    expect(localMarkMatch.disabled).toBe(true);
    expect(localMarkMatch.byHost).toBe(true);
    expect(localMarkMatch.byUrl).toBe(false);
  });

  it("toggles per-page and per-host rules independently", () => {
    let rules = normalizeSelectionPopoverRules(null);
    const pageUrl = "https://docs.example.com/guide/intro#section-1";

    expect(matchSelectionPopoverDisabled(rules, pageUrl).disabled).toBe(false);

    rules = toggleUrlSelectionPopoverDisabled(rules, pageUrl);
    expect(matchSelectionPopoverDisabled(rules, "https://docs.example.com/guide/intro").byUrl).toBe(true);
    expect(matchSelectionPopoverDisabled(rules, "https://docs.example.com/other").disabled).toBe(false);

    rules = toggleHostSelectionPopoverDisabled(rules, pageUrl);
    expect(matchSelectionPopoverDisabled(rules, "https://docs.example.com/other").byHost).toBe(true);

    rules = toggleUrlSelectionPopoverDisabled(rules, pageUrl);
    expect(matchSelectionPopoverDisabled(rules, pageUrl).byUrl).toBe(false);
    expect(matchSelectionPopoverDisabled(rules, pageUrl).disabled).toBe(true);

    rules = toggleHostSelectionPopoverDisabled(rules, pageUrl);
    expect(matchSelectionPopoverDisabled(rules, pageUrl).disabled).toBe(false);
  });
});

describe("source labels, web reader mode, and QA stats badge", () => {
  it("infers default source labels for video, podcast, web, and markdown docs", () => {
    expect(inferPageSourceType({ url: "https://www.bilibili.com/video/BV1xx411c7mD/" })).toBe(
      "video_transcript",
    );
    expect(sourceTypeLabel({ url: "https://www.youtube.com/watch?v=abc123" })).toBe("视频");
    expect(sourceTypeLabel({ url: "https://www.gdcvault.com/play/1029000/foo" })).toBe("视频");
    expect(sourceTypeLabel({ url: "https://www.gcores.com/radios/183674" })).toBe("播客");
    expect(sourceTypeLabel({ url: "https://podcasts.apple.com/cn/podcast/foo/id1?i=2" })).toBe("播客");
    expect(sourceTypeLabel({ url: "https://example.com/post" })).toBe("网页");
    expect(
      sourceTypeLabel({
        url: "https://localmark.local/doc/0123456789abcdef",
        sourceType: "markdown_doc",
        docOrigin: "handwritten",
      }),
    ).toBe("手写稿");
  });

  it("supports switching ordinary web pages between original URL and reader URL", () => {
    const webWithArticle = {
      id: "0123456789abcdef",
      url: "https://example.com/article",
      article: { markdown: "# Hello", savedAt: "2026-12-07T00:00:00.000Z" },
    };
    expect(
      resolvePageOpenUrl(webWithArticle, "https://localmark.humensmoc.com", {
        webOpenMode: "original",
      }),
    ).toBe("https://example.com/article");
    expect(
      resolvePageOpenUrl(webWithArticle, "https://localmark.humensmoc.com", {
        webOpenMode: "reader",
      }),
    ).toBe("https://localmark.humensmoc.com/doc/0123456789abcdef");

    const webWithoutArticle = {
      id: "0123456789abcdef",
      url: "https://example.com/article",
    };
    expect(
      resolvePageOpenUrl(webWithoutArticle, "https://localmark.humensmoc.com", {
        webOpenMode: "reader",
      }),
    ).toBe("https://example.com/article");
  });

  it("formats QA progress badge as done/total when pending and integer when all resolved", () => {
    expect(formatThreadStatsBadge({ open: 0, pendingReview: 0, resolved: 0 })).toBeNull();

    const partial = formatThreadStatsBadge({
      open: 1,
      pendingReview: 1,
      resolved: 1,
      totalReplies: 3,
    });
    expect(partial?.text).toBe("1/3");
    expect(partial?.label).toBe("问答");
    expect(partial?.hasPending).toBe(true);
    expect(partial?.hasReview).toBe(true);
    expect(partial?.title).toContain("共 3 个问答");

    const allDone = formatThreadStatsBadge({
      open: 0,
      pendingReview: 0,
      resolved: 3,
      totalReplies: 5,
    });
    expect(allDone?.text).toBe("3");
    expect(allDone?.label).toBe("问答");
    expect(allDone?.hasPending).toBe(false);
    expect(allDone?.hasReview).toBe(false);
  });

  it("filters pages by media source and QA thread status inside matchesTagFilter", () => {
    const base: Page = {
      id: "page-web",
      url: "https://example.com/a",
      title: "Web Page",
      category: "未分类",
      tags: ["案例"],
      annotations: [],
      createdAt: "2026-12-07T00:00:00.000Z",
      updatedAt: "2026-12-07T00:00:00.000Z",
    };
    const podcast: Page = {
      ...base,
      id: "page-podcast",
      url: "https://www.gcores.com/radios/183674",
      title: "Podcast",
    };
    const aiDoc: Page = {
      ...base,
      id: "page-ai-doc",
      url: "https://localmark.local/doc/ai",
      sourceType: "markdown_doc",
      docOrigin: "ai_generated",
    };
    const handwrittenDoc: Page = {
      ...base,
      id: "page-hand-doc",
      url: "https://localmark.local/doc/hand",
      sourceType: "markdown_doc",
      docOrigin: "handwritten",
    };
    const stats: Record<string, PageThreadStats> = {
      "page-web": { open: 1, pendingReview: 0, resolved: 0 },
      "page-podcast": { open: 0, pendingReview: 2, resolved: 1 },
    };

    expect(matchesTagFilter(base, { category: "", tags: [], source: "web" }, undefined, stats)).toBe(true);
    expect(matchesTagFilter(podcast, { category: "", tags: [], source: "podcast_transcript" }, undefined, stats)).toBe(true);
    expect(matchesTagFilter(aiDoc, { category: "", tags: [], source: "markdown_ai" }, undefined, stats)).toBe(true);
    expect(matchesTagFilter(aiDoc, { category: "", tags: [], source: "markdown_handwritten" }, undefined, stats)).toBe(false);
    expect(matchesTagFilter(handwrittenDoc, { category: "", tags: [], source: "markdown_handwritten" }, undefined, stats)).toBe(true);

    expect(matchesTagFilter(base, { category: "", tags: [], threadStatus: "open" }, undefined, stats)).toBe(true);
    expect(matchesTagFilter(base, { category: "", tags: [], threadStatus: "pending_review" }, undefined, stats)).toBe(false);
    expect(matchesTagFilter(podcast, { category: "", tags: [], threadStatus: "pending_review" }, undefined, stats)).toBe(true);
    expect(matchesTagFilter(podcast, { category: "", tags: [], threadStatus: "resolved" }, undefined, stats)).toBe(true);
    expect(matchesTagFilter(aiDoc, { category: "", tags: [], threadStatus: "open" }, undefined, stats)).toBe(false);
  });

  it("formats card date as MM-DD for the current year and YYYY-MM-DD for previous years", () => {
    const now = new Date("2026-12-08T00:00:00+08:00");
    expect(formatCardDate(new Date("2026-12-07T10:00:00+08:00"), now)).toBe("12-07");
    expect(formatCardDate(new Date("2025-11-20T10:00:00+08:00"), now)).toBe("2025-11-20");
  });

  it("resolves distinct media badge kinds for all five media types", () => {
    expect(resolveMediaBadgeKind({ url: "https://example.com/a" })).toBe("web");
    expect(resolveMediaBadgeKind({ url: "https://www.bilibili.com/video/BV1xx411c7mD/" })).toBe("video");
    expect(resolveMediaBadgeKind({ url: "https://www.gcores.com/radios/183674" })).toBe("podcast");
    expect(resolveMediaBadgeKind({ sourceType: "markdown_doc", docOrigin: "ai_generated" })).toBe("ai_doc");
    expect(resolveMediaBadgeKind({ sourceType: "markdown_doc", docOrigin: "handwritten" })).toBe("hand_doc");
  });
});
