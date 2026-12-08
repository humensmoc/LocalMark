// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveToastContainer, showVideoShortcutToast } from "../src/VideoTranscript";

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    value: null,
  });
});

describe("video keyframe shortcut manifest & toast", () => {
  it("registers Alt+B / Option+B command in public/manifest.json", () => {
    const manifest = JSON.parse(
      readFileSync(resolve(process.cwd(), "public/manifest.json"), "utf8"),
    );
    expect(manifest.commands?.["video-keyframe"]?.suggested_key).toEqual({
      default: "Alt+B",
      mac: "Alt+B",
    });
  });

  it("mounts toast inside fullscreen container div when in fullscreen", () => {
    const player = document.createElement("div");
    document.body.appendChild(player);
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      value: player,
    });

    expect(resolveToastContainer(document)).toBe(player);
    showVideoShortcutToast("已添加关键帧 · 01:23", false, document);

    const toast = player.querySelector("#localmark-video-shortcut-toast");
    expect(toast).not.toBeNull();
    expect(toast?.textContent).toBe("已添加关键帧 · 01:23");
  });

  it("falls back to document.body when fullscreenElement is an iframe or video", () => {
    const iframe = document.createElement("iframe");
    document.body.appendChild(iframe);
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      value: iframe,
    });
    expect(resolveToastContainer(document)).toBe(document.body);

    const video = document.createElement("video");
    document.body.appendChild(video);
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      value: video,
    });
    expect(resolveToastContainer(document)).toBe(document.body);
  });

  it("replaces previous toast and auto-removes after timeout", () => {
    vi.useFakeTimers();
    showVideoShortcutToast("第一次", false, document);
    showVideoShortcutToast("第二次", true, document);

    const toasts = document.querySelectorAll("#localmark-video-shortcut-toast");
    expect(toasts.length).toBe(1);
    expect(toasts[0]?.textContent).toBe("第二次");

    vi.advanceTimersByTime(2100);
    expect(document.getElementById("localmark-video-shortcut-toast")).toBeNull();
  });
});
