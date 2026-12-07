import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ArticleMarkdown } from "../web/src/ArticleMarkdown";
import { findQuoteHighlightRanges } from "../web/src/quoteMatch";

describe("cross paragraph highlight quote matching", () => {
  it("matches a single paragraph quote inside one rendered slice", () => {
    const slice = "前文。今天读到一段很有意思的话。后文。";
    expect(findQuoteHighlightRanges(slice, "今天读到一段很有意思的话")).toEqual([
      { start: 3, end: 15 },
    ]);
  });

  it("tolerates whitespace differences caused by soft line breaks", () => {
    const slice = "前半句 后半句 收尾";
    expect(findQuoteHighlightRanges(slice, "前半句\n后半句")).toEqual([{ start: 0, end: 7 }]);
  });

  it("highlights the tail of the start paragraph for a multi paragraph quote", () => {
    const slice = "这是第一段的开头，从这里开始选中";
    const quote = "从这里开始选中\n\n第二段整段都选中了\n\n第三段结束";
    expect(findQuoteHighlightRanges(slice, quote)).toEqual([{ start: 9, end: 16 }]);
  });

  it("highlights the head of the end paragraph for a multi paragraph quote", () => {
    const slice = "第三段结束，后面还有没选中的内容";
    const quote = "第一段开头\n\n第二段整段都选中了\n\n第三段结束";
    expect(findQuoteHighlightRanges(slice, quote)).toEqual([{ start: 0, end: 5 }]);
  });

  it("highlights a whole middle paragraph", () => {
    const slice = "第二段整段都选中了";
    const quote = "第一段开头\n\n第二段整段都选中了\n\n第三段结束";
    expect(findQuoteHighlightRanges(slice, quote)).toEqual([
      { start: 0, end: slice.length },
    ]);
  });

  it("ignores unrelated paragraphs and very short boundary fragments", () => {
    const quote = "第一段开头\n\n第二段整段都选中了\n\n第三段结束";
    expect(findQuoteHighlightRanges("和选中文字无关的段落", quote)).toEqual([]);
    expect(findQuoteHighlightRanges("开头", "开头\n\n结尾")).toEqual([]);
  });

  it("renders one clickable mark per paragraph for a cross paragraph thread", () => {
    const markdown = [
      "第一段开头，选中从这里",
      "",
      "第二段整段都选中了",
      "",
      "第三段结束，后面还有没选中的内容",
      "",
      "无关的最后一段",
    ].join("\n");
    const html = renderToStaticMarkup(
      React.createElement(ArticleMarkdown, {
        markdown,
        threads: [
          {
            id: "t1",
            quoteText: "选中从这里\n\n第二段整段都选中了\n\n第三段结束",
            color: "green",
            status: "note",
          },
        ],
      }),
    );
    const marks = html.match(/<mark[^>]*data-thread-id="t1"[^>]*>/g) || [];
    expect(marks).toHaveLength(3);
    expect(marks[0]).toContain('id="lm-thread-mark-t1"');
    expect(html).not.toContain("无关的最后一段</mark>");
  });
});
