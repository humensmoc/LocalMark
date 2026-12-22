// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

(globalThis as any).__LOCALMARK_VERSION__ = "test-version";

type Listener = (message: any, sender: any, reply: (value: unknown) => void) => boolean | undefined;

function installChrome() {
  const listeners = new Set<Listener>();
  const runtimeSent: any[] = [];
  const chromeMock = {
    runtime: {
      id: "ext",
      onMessage: { addListener: (l: Listener) => listeners.add(l), removeListener: (l: Listener) => listeners.delete(l) },
      // Background stub: echoes the message so the relay result can be checked.
      sendMessage: vi.fn(async (message: any) => {
        runtimeSent.push(message);
        return { ok: true, data: { echoed: message.type } };
      }),
    },
    tabs: {
      // Side panel -> content script: deliver to the page agent like Chrome would.
      sendMessage: vi.fn((_tabId: number, message: any) =>
        new Promise((resolve) => {
          let handled = false;
          for (const listener of listeners) {
            const async = listener(message, { id: "ext" }, (value) => {
              handled = true;
              resolve(value);
            });
            if (async || handled) return;
          }
          resolve(undefined);
        }),
      ),
    },
  };
  (globalThis as any).chrome = chromeMock;
  return { chromeMock, runtimeSent };
}

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("side panel video host", () => {
  it("relays extension messages through the video page and mirrors player state", async () => {
    const { chromeMock, runtimeSent } = installChrome();
    const { installVideoHostAgent, createRemoteVideoHost } = await import("../src/video-host");
    document.title = "Demo video";
    document.body.innerHTML = `<div class="bpx-player-video-wrap"><video></video></div>`;
    const video = document.querySelector("video")!;
    Object.defineProperty(video, "readyState", { configurable: true, get: () => 4 });
    let current = 12.5;
    Object.defineProperty(video, "currentTime", { configurable: true, get: () => current, set: (v) => { current = v; } });
    video.pause = vi.fn();

    const disposeAgent = installVideoHostAgent();
    const host = createRemoteVideoHost(7, "bilibili", { href: "https://www.bilibili.com/video/BV1", title: "seed" });
    expect(host.remote).toBe(true);
    expect(host.info().title).toBe("seed");

    // Relay keeps the background message intact.
    const reply = await host.send({ type: "video-transcript", key: "bilibili:BV1:1" });
    expect(reply).toEqual({ ok: true, data: { echoed: "video-transcript" } });
    expect(runtimeSent.at(-1)).toEqual({ type: "video-transcript", key: "bilibili:BV1:1" });
    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledWith(7, expect.objectContaining({ type: "localmark-video-host" }), { frameId: 0 });

    // State polling picks up page title and playback time.
    await vi.waitFor(() => expect(host.info().title).toBe("Demo video"));
    expect(host.time("bilibili")).toBe(12.5);

    // Seeking runs in the page.
    expect(await host.seekVideo("bilibili", 42)).toBe("");
    expect(current).toBe(42);

    host.dispose();
    disposeAgent();
  });

  it("refuses to relay when the page script is from another build", async () => {
    const { chromeMock } = installChrome();
    const deliver = chromeMock.tabs.sendMessage.getMockImplementation()!;
    // Simulate a page still running an older content script build.
    chromeMock.tabs.sendMessage.mockImplementation(async (tabId: number, message: any) => {
      const response: any = await deliver(tabId, message);
      if (message.request?.op === "state" && response?.data) response.data.version = "older-version";
      return response;
    });
    const { installVideoHostAgent, createRemoteVideoHost } = await import("../src/video-host");
    const disposeAgent = installVideoHostAgent();
    const host = createRemoteVideoHost(7, "youtube", { href: "https://www.youtube.com/watch?v=x", title: "" });
    await vi.waitFor(async () => {
      await expect(host.send({ type: "video-transcript-ping" })).rejects.toThrow(/请刷新视频网页/);
    });
    host.dispose();
    disposeAgent();
  });
});
