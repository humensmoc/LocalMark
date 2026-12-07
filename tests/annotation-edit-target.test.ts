import { describe, expect, it } from "vitest";
import { resolveAnnotationEditTarget } from "../web/src/annotationEdit";

const threads = [
  {
    id: "thread-1",
    annotationId: "ann-1",
    quoteText: "已批注的高亮",
    headingContext: "第一章",
    color: "green",
    question: "这条批注的想法",
  },
];

const localMarks = [
  {
    id: "mark-9",
    text: "网页里已有的高亮",
    note: "原来的笔记",
    color: "",
    headingContext: "网页标注",
  },
];

describe("annotation edit target resolution", () => {
  it("resolves a clicked thread-backed highlight into its editable fields", () => {
    const target = resolveAnnotationEditTarget("thread-1", threads, localMarks);
    expect(target).toEqual({
      threadId: "thread-1",
      annotationId: "ann-1",
      quoteText: "已批注的高亮",
      headingContext: "第一章",
      color: "green",
      question: "这条批注的想法",
    });
  });

  it("resolves a page-only highlight so it can be edited or promoted to a thread", () => {
    const target = resolveAnnotationEditTarget("local:mark-9", threads, localMarks);
    expect(target).toEqual({
      threadId: null,
      annotationId: "mark-9",
      quoteText: "网页里已有的高亮",
      headingContext: "网页标注",
      color: "yellow",
      question: "原来的笔记",
    });
  });

  it("ignores unknown targets and empty target ids", () => {
    expect(resolveAnnotationEditTarget("thread-missing", threads, localMarks)).toBeNull();
    expect(resolveAnnotationEditTarget("local:mark-missing", threads, localMarks)).toBeNull();
    expect(resolveAnnotationEditTarget("", threads, localMarks)).toBeNull();
  });
});
