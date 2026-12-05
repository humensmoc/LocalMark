// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HOVER_HIDE_DELAY_MS,
  HOVER_SHOW_DELAY_MS,
  TranscriptParagraphs,
} from "../src/TranscriptParagraphs";
import type { TranscriptItem } from "../src/transcript-layout";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const ITEMS: TranscriptItem[] = [
  { index: 0, cue: { start: 0, end: 5, text: "第一句字幕" } },
  { index: 1, cue: { start: 11, end: 15, text: "第二句字幕" } },
  { index: 2, cue: { start: 23, end: 28, text: "第三句字幕" } },
];

describe("TranscriptParagraphs hover timestamp delay", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.useFakeTimers();
    if (!HTMLElement.prototype.showPopover) {
      HTMLElement.prototype.showPopover = () => {};
    }
    if (!HTMLElement.prototype.hidePopover) {
      HTMLElement.prototype.hidePopover = () => {};
    }
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root.render(
        createElement(TranscriptParagraphs, {
          items: ITEMS,
          matches: [],
          activeMatch: -1,
          seconds: 30,
          current: -1,
          marks: [],
          trackId: "zh",
          onSeek: () => {},
          onMarkerSeek: () => {},
          onSelection: () => {},
          onEdit: () => {},
        }),
      );
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.useRealTimers();
  });

  it("delays showing the timestamp popup on hover and cancels if pointer leaves early", () => {
    const cues = host.querySelectorAll<HTMLElement>(".cue");
    expect(cues.length).toBe(3);

    act(() => {
      cues[1].dispatchEvent(
        new MouseEvent("mouseover", { bubbles: true, clientX: 50, clientY: 20 }),
      );
    });
    expect(host.querySelector(".cue-time-button")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(HOVER_SHOW_DELAY_MS - 50);
    });
    expect(host.querySelector(".cue-time-button")).toBeNull();

    // Leaving before the delay finishes prevents the popup from appearing.
    act(() => {
      cues[1].dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
      vi.advanceTimersByTime(HOVER_SHOW_DELAY_MS);
    });
    expect(host.querySelector(".cue-time-button")).toBeNull();

    // Dwelling for the full delay shows the timestamp.
    act(() => {
      cues[1].dispatchEvent(
        new MouseEvent("mouseover", { bubbles: true, clientX: 50, clientY: 20 }),
      );
      vi.advanceTimersByTime(HOVER_SHOW_DELAY_MS);
    });
    expect(host.querySelector(".cue-time-button")?.textContent).toBe("0:11");
  });

  it("resets delay when sweeping across cues before opening, but switches immediately once open", () => {
    const cues = host.querySelectorAll<HTMLElement>(".cue");

    act(() => {
      cues[0].dispatchEvent(
        new MouseEvent("mouseover", { bubbles: true, clientX: 30, clientY: 20 }),
      );
      vi.advanceTimersByTime(HOVER_SHOW_DELAY_MS - 100);
      // Sweep onto next cue before popup opens -> timer restarts.
      cues[1].dispatchEvent(
        new MouseEvent("mouseover", { bubbles: true, clientX: 60, clientY: 20 }),
      );
      vi.advanceTimersByTime(150);
    });
    expect(host.querySelector(".cue-time-button")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(HOVER_SHOW_DELAY_MS - 150);
    });
    expect(host.querySelector(".cue-time-button")?.textContent).toBe("0:11");

    // Once open, moving to another cue updates immediately.
    act(() => {
      cues[2].dispatchEvent(
        new MouseEvent("mouseover", { bubbles: true, clientX: 90, clientY: 20 }),
      );
    });
    expect(host.querySelector(".cue-time-button")?.textContent).toBe("0:23");

    // Leaving hides after HOVER_HIDE_DELAY_MS.
    act(() => {
      cues[2].dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
      vi.advanceTimersByTime(HOVER_HIDE_DELAY_MS);
    });
    expect(host.querySelector(".cue-time-button")).toBeNull();
  });

  it("shows timestamp immediately on keyboard focus", () => {
    const cues = host.querySelectorAll<HTMLElement>(".cue");
    act(() => {
      cues[1].focus();
    });
    expect(host.querySelector(".cue-time-button")?.textContent).toBe("0:11");
  });

  it("suppresses active highlight, hovered class, and timestamp popup in fullscreen mode", () => {
    act(() => {
      root.render(
        createElement(TranscriptParagraphs, {
          items: ITEMS,
          matches: [],
          activeMatch: -1,
          seconds: 30,
          current: 1,
          fullscreen: true,
          marks: [],
          trackId: "zh",
          onSeek: () => {},
          onMarkerSeek: () => {},
          onSelection: () => {},
          onEdit: () => {},
        }),
      );
    });
    const cues = host.querySelectorAll<HTMLElement>(".cue");
    expect(cues[1].classList.contains("active")).toBe(false);

    act(() => {
      cues[1].dispatchEvent(
        new MouseEvent("mouseover", { bubbles: true, clientX: 50, clientY: 20 }),
      );
      vi.advanceTimersByTime(HOVER_SHOW_DELAY_MS + 100);
      cues[1].focus();
    });
    expect(cues[1].classList.contains("hovered")).toBe(false);
    expect(host.querySelector(".cue-time-button")).toBeNull();
  });
});
