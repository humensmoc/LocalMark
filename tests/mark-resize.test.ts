// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { extensionCandidate, markSpan, resizeRange, touchingUnion } from "../src/mark-resize";

let text: Text;
let second: Text;
const range = (node: Text, start: number, end: number, endNode = node) => {
  const r = document.createRange();
  r.setStart(node, start);
  r.setEnd(endNode, end);
  return r;
};

beforeEach(() => {
  document.body.innerHTML = "<p>本地优先的标注工具，应该让用户随时修改自己的标记范围。</p><p>第二段文字</p>";
  text = document.querySelector("p")!.firstChild as Text;
  second = document.querySelectorAll("p")[1].firstChild as Text;
});

const at = (s: string) => text.data.indexOf(s);

describe("mark span", () => {
  it("joins painted pieces in document order regardless of input order", () => {
    const span = markSpan([range(second, 0, 2), range(text, 3, 6)])!;
    expect(span.startContainer).toBe(text);
    expect(span.startOffset).toBe(3);
    expect(span.endContainer).toBe(second);
    expect(span.endOffset).toBe(2);
  });
  it("is null without ranges", () => expect(markSpan([])).toBeNull());
});

describe("touching union", () => {
  it("unions overlapping ranges", () => {
    const u = touchingUnion(range(text, 2, 6), range(text, 4, 9))!;
    expect([u.startOffset, u.endOffset]).toEqual([2, 9]);
  });
  it("unions ranges that only touch", () => {
    const u = touchingUnion(range(text, 6, 8), range(text, 2, 6))!;
    expect([u.startOffset, u.endOffset]).toEqual([2, 8]);
  });
  it("rejects separate ranges", () => {
    expect(touchingUnion(range(text, 0, 2), range(text, 4, 6))).toBeNull();
  });
});

describe("extension candidate", () => {
  const mark = () => ({ id: "m1", ranges: [range(text, at("让用户"), at("标记"))] });

  it("offers to extend a highlight that misses its last two characters", () => {
    const selection = range(text, at("自己的"), at("标记") + 2);
    const found = extensionCandidate(selection, [mark()])!;
    expect(found.id).toBe("m1");
    expect(found.union.toString()).toBe("让用户随时修改自己的标记");
  });

  it("treats an exactly adjacent selection as an extension", () => {
    const found = extensionCandidate(range(text, at("标记"), at("标记") + 2), [mark()]);
    expect(found?.union.toString()).toBe("让用户随时修改自己的标记");
  });

  it("ignores a selection inside the highlight and unrelated selections", () => {
    expect(extensionCandidate(range(text, at("随时"), at("随时") + 2), [mark()])).toBeNull();
    expect(extensionCandidate(range(text, 0, 2), [mark()])).toBeNull();
  });

  it("picks the earliest highlight when the selection bridges two", () => {
    const later = { id: "m2", ranges: [range(text, at("范围"), at("范围") + 2)] };
    const found = extensionCandidate(range(text, at("自己"), at("范围") + 1), [later, mark()]);
    expect(found?.id).toBe("m1");
  });
});

describe("resize range", () => {
  const span = () => range(text, at("让用户"), at("标记"));

  it("moves the end edge forward", () => {
    const next = resizeRange(span(), "end", { node: text, offset: at("标记") + 2 })!;
    expect(next.toString()).toBe("让用户随时修改自己的标记");
  });

  it("moves the start edge to shrink", () => {
    const next = resizeRange(span(), "start", { node: text, offset: at("修改") })!;
    expect(next.toString()).toBe("修改自己的");
  });

  it("can extend across paragraphs", () => {
    const next = resizeRange(span(), "end", { node: second, offset: 2 })!;
    expect(next.endContainer).toBe(second);
  });

  it("refuses to invert or empty the range", () => {
    expect(resizeRange(span(), "end", { node: text, offset: at("让用户") - 1 })).toBeNull();
    expect(resizeRange(span(), "start", { node: text, offset: at("标记") })).toBeNull();
  });
});
