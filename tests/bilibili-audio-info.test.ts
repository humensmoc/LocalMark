// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://www.bilibili.com/"}
import { describe, expect, it, beforeEach } from "vitest";
import { readBilibiliAudioInfo } from "../src/video-transcript";

describe("readBilibiliAudioInfo", () => {
  beforeEach(() => {
    const w = window as unknown as Record<string, unknown>;
    delete w.__INITIAL_STATE__;
    delete w.__playinfo__;
    delete w.__localmarkNativeSubtitles;
  });

  it("extracts lowest-bandwidth DASH audio and paywall flag from captured playurl", () => {
    window.history.replaceState({}, "", "https://www.bilibili.com/video/BV1RDazzYEP9/");
    const w = window as unknown as Record<string, unknown>;
    w.__INITIAL_STATE__ = {
      videoData: {
        bvid: "BV1RDazzYEP9",
        aid: 115140003372027,
        duration: 7936,
        is_upower_exclusive: true,
        rights: { pay: 0, ugc_pay: 0, arc_pay: 0 },
        pages: [{ page: 1, cid: 32133416628, duration: 7936 }],
      },
    };
    w.__localmarkNativeSubtitles = {
      records: [
        {
          type: "bili-playurl",
          key: "bilibili:BV1RDazzYEP9:1",
          data: {
            code: 0,
            data: {
              timelength: 7935667,
              dash: {
                duration: 7936,
                audio: [
                  {
                    id: 30280,
                    bandwidth: 192000,
                    mimeType: "audio/mp4",
                    baseUrl: "https://upos-sz-mirrorcos.bilivideo.com/high.m4s",
                  },
                  {
                    id: 30216,
                    bandwidth: 64000,
                    mimeType: "audio/mp4",
                    baseUrl: "http://upos-sz-mirrorali.bilivideo.com/low.m4s",
                    backupUrl: ["https://upos-sz-estgcos.bilivideo.com/low-bak.m4s"],
                  },
                ],
              },
            },
          },
        },
      ],
    };

    const res = readBilibiliAudioInfo("bilibili:BV1RDazzYEP9:1");
    expect("error" in res).toBe(false);
    if ("error" in res) return;
    expect(res.isPaywalled).toBe(true);
    expect(res.totalDuration).toBe(7936);
    expect(res.dashDuration).toBe(7936);
    expect(res.urls).toEqual([
      "https://upos-sz-mirrorali.bilivideo.com/low.m4s",
      "https://upos-sz-estgcos.bilivideo.com/low-bak.m4s",
      "https://upos-sz-mirrorcos.bilivideo.com/high.m4s",
    ]);
  });

  it("falls back to window.__playinfo__ when no network playurl was captured", () => {
    window.history.replaceState({}, "", "https://www.bilibili.com/video/BV1ZZyZz9ET9/");
    const w = window as unknown as Record<string, unknown>;
    w.__INITIAL_STATE__ = {
      videoData: {
        bvid: "BV1ZZyZz9ET9",
        aid: 117671249058513,
        duration: 12201,
        is_upower_exclusive: false,
        rights: { pay: 0, ugc_pay: 0, arc_pay: 0 },
        pages: [{ page: 1, cid: 43886446213, duration: 12201 }],
      },
    };
    w.__playinfo__ = {
      code: 0,
      data: {
        timelength: 12200874,
        dash: {
          duration: 12201,
          audio: [
            {
              id: 30216,
              bandwidth: 65000,
              mime_type: "audio/mp4",
              base_url: "https://upos-sz-mirrorali.bilivideo.com/init.m4s",
            },
          ],
        },
      },
    };

    const res = readBilibiliAudioInfo("bilibili:BV1ZZyZz9ET9:1");
    expect("error" in res).toBe(false);
    if ("error" in res) return;
    expect(res.isPaywalled).toBe(false);
    expect(res.urls).toEqual(["https://upos-sz-mirrorali.bilivideo.com/init.m4s"]);
  });
});
