// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { applySentinelsToMarkdown, captureArticleSnapshot } from "../src/article-capture";
import { captureSelection, indexText } from "../src/anchors";
import { PageSchema, type Mark } from "../src/model";

function makeMark(partial: Partial<Mark> & { id: string; text: string; note?: string }): Mark {
  const now = "2026-12-01T08:00:00.000Z";
  return {
    id: partial.id,
    text: partial.text,
    note: partial.note ?? "",
    tags: [],
    color: "yellow",
    anchor: partial.anchor ?? {
      exact: partial.text,
      prefix: "",
      suffix: "",
      start: 0,
      end: partial.text.length,
    },
    createdAt: now,
    updatedAt: now,
  };
}

describe("article-capture", () => {
  it("extracts article markdown with inline highlights, paragraph notes, and lazy images", () => {
    document.body.innerHTML = `
      <header><nav><a href="/">Home</a><a href="/about">About</a></nav></header>
      <main>
        <article>
          <h1>Game Design Principles</h1>
          <p>Good systems create meaningful choices for every player in the loop.</p>
          <p>Feedback loops should stay readable even during intense combat moments.</p>
          <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" data-src="https://example.com/diagram.png" alt="Loop Diagram" />
          <p>Finally, iteration speed determines how much polish the final game reaches.</p>
        </article>
      </main>
      <aside><p>Sidebar promo text that should be stripped.</p></aside>
    `;

    const idx = indexText(document.body, true);
    const targetText = "meaningful choices";
    const start = idx.text.indexOf(targetText);
    expect(start).toBeGreaterThan(-1);

    const inArticleMark = makeMark({
      id: "11111111-1111-4111-8111-111111111111",
      text: targetText,
      note: "核心设计原则\n要结合数值反馈看",
      anchor: {
        basis: "source",
        exact: targetText,
        prefix: idx.text.slice(Math.max(0, start - 16), start),
        suffix: idx.text.slice(start + targetText.length, start + targetText.length + 16),
        start,
        end: start + targetText.length,
      },
    });

    const sidebarText = "Sidebar promo text";
    const sStart = idx.text.indexOf(sidebarText);
    const missedMark = makeMark({
      id: "22222222-2222-4222-8222-222222222222",
      text: sidebarText,
      note: "侧边栏摘录不应丢失",
      anchor: {
        basis: "source",
        exact: sidebarText,
        prefix: "",
        suffix: "",
        start: sStart,
        end: sStart + sidebarText.length,
      },
    });

    const snapshot = captureArticleSnapshot(
      document,
      "https://example.com/post",
      [inArticleMark, missedMark],
    );

    expect(snapshot.markdown).toContain("==meaningful choices==");
    expect(snapshot.markdown).toContain("> [!note] 批注\n> 核心设计原则\n> 要结合数值反馈看");
    expect(snapshot.markdown).toContain("https://example.com/diagram.png");
    expect(snapshot.markdown).toContain("侧边栏摘录不应丢失");
    // Ensure no sentinel private-use chars leak into output
    expect(snapshot.markdown).not.toMatch(/[\uE000\uE001]/);
    expect(snapshot.annotationCount).toBe(2);
    // Live document must remain untouched
    expect(document.body.textContent).not.toMatch(/[\uE000\uE001]/);
  });

  it("appends missed annotations into a fallback section at the bottom", () => {
    const inBody = makeMark({
      id: "55555555-5555-4555-8555-555555555555",
      text: "body quote",
      note: "正文批注",
    });
    const clipped = makeMark({
      id: "66666666-6666-4666-8666-666666666666",
      text: "sidebar quote",
      note: "侧边栏批注",
    });

    const result = applySentinelsToMarkdown(
      "Main \uE000LMS:0\uE001body quote\uE000LME:0\uE001 paragraph.",
      [inBody, clipped],
    );
    expect(result).toContain("Main ==body quote== paragraph.");
    expect(result).toContain("> [!note] 批注\n> 正文批注");
    expect(result).toContain("## 其他摘录与批注");
    expect(result).toContain("> sidebar quote");
    expect(result).toContain("> [!note] 批注\n> 侧边栏批注");
  });

  it("preserves Immersive Translate bilingual content and highlights in both source and translation", () => {
    document.body.innerHTML = `
      <main>
        <article>
          <h1>Main Title</h1>
          <h2 data-imt-p="1">Introduction<font class="notranslate immersive-translate-target-wrapper" lang="zh-CN"><br><font class="immersive-translate-target-inner">简介</font></font></h2>
          <p data-imt-p="1" id="p1">Computer games have always had believable characters.<font class="notranslate immersive-translate-target-wrapper" lang="zh-CN"><br><font class="immersive-translate-target-inner">电子游戏一直都有令人信服的角色。</font></font></p>
        </article>
      </main>
    `;

    // Highlight inside Chinese translation
    const zhInner = document.querySelector("#p1 .immersive-translate-target-inner")!;
    const zhTextNode = zhInner.firstChild as Text;
    const zhRange = document.createRange();
    const zhStart = zhTextNode.data.indexOf("令人信服的角色");
    zhRange.setStart(zhTextNode, zhStart);
    zhRange.setEnd(zhTextNode, zhStart + "令人信服的角色".length);
    const capturedZh = captureSelection(zhRange)!;
    expect(capturedZh).toBeTruthy();

    const zhMark = makeMark({
      id: "77777777-7777-4777-8777-777777777777",
      text: capturedZh.text,
      note: "译文高亮批注",
      anchor: capturedZh.anchor,
    });

    const snapshot = captureArticleSnapshot(
      document,
      "https://example.com/bilingual",
      [zhMark],
    );

    expect(snapshot.markdown).toContain("Introduction / 简介");
    expect(snapshot.markdown).toContain("Computer games have always had believable characters.");
    expect(snapshot.markdown).toContain("电子游戏一直都有==令人信服的角色==。");
    expect(snapshot.markdown).toContain("> [!note] 批注\n> 译文高亮批注");
    expect(snapshot.markdown).not.toMatch(/[\uE000\uE001]/);
  });

  it("handles cross-paragraph and overlapping highlights without breaking markdown prefixes", () => {
    const m0 = makeMark({
      id: "33333333-3333-4333-8333-333333333333",
      text: "alpha",
      note: "第一条批注",
    });
    const m1 = makeMark({
      id: "44444444-4444-4444-8444-444444444444",
      text: "beta",
      note: "第二条批注",
    });

    const raw = [
      "Intro \uE000LMS:0\uE001first \uE000LMS:1\uE001overlap\uE000LME:0\uE001",
      "",
      "- second line\uE000LME:1\uE001 tail",
    ].join("\n");

    const result = applySentinelsToMarkdown(raw, [m0, m1]);
    expect(result).toContain("Intro ==first overlap==");
    expect(result).toContain("- ==second line== tail");
    expect(result).toContain("> [!note] 批注\n> 第一条批注");
    expect(result).toContain("> [!note] 批注\n> 第二条批注");
    expect(result).not.toMatch(/[\uE000\uE001]/);
  });

  it("validates optional article snapshot in PageSchema", () => {
    const page = PageSchema.parse({
      schemaVersion: 2,
      id: "0123456789abcdef",
      url: "https://example.com/a",
      originalUrl: "https://example.com/a",
      title: "Example",
      favicon: "",
      folderName: "Example--0123456789abcdef",
      createdAt: "2026-12-01T08:00:00.000Z",
      updatedAt: "2026-12-01T08:00:00.000Z",
      annotations: [],
      category: "未分类",
      categoryId: "cat-1",
      tagIds: [],
      article: {
        markdown: "Hello ==world==",
        savedAt: "2026-12-01T08:01:00.000Z",
        author: "Alice",
        wordCount: 2,
        annotationCount: 1,
      },
    });
    expect(page.article?.markdown).toBe("Hello ==world==");
  });
});
