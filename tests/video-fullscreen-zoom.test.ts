import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("video fullscreen font zoom", () => {
  it("sets --zoom-scale in VideoTranscript fullscreen panel style", () => {
    const tsx = readFileSync(
      resolve(process.cwd(), "src/VideoTranscript.tsx"),
      "utf8",
    );
    expect(tsx).toContain('"--zoom-scale": String(zoomPct / 100)');
  });

  it("scales subtitle and cleaned article typography rules via --zoom-scale", () => {
    const css = readFileSync(
      resolve(process.cwd(), "src/video-transcript.css"),
      "utf8",
    );
    const selectors = [
      ".subtitle-paragraph",
      ".paragraph-time",
      ".message",
      ".cleaned-heading",
      ".cleaned-h2",
      ".cleaned-h3",
      ".cleaned-speaker",
      ".cleaned-list",
      ".cleaned-toc-time",
    ];
    for (const selector of selectors) {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const rule = css.match(new RegExp(`${escaped}\\s*\\{[^}]*\\}`));
      expect(rule, `missing rule for ${selector}`).not.toBeNull();
      expect(rule![0], `${selector} should scale with --zoom-scale`).toMatch(
        /font-size:\s*calc\([^)]*var\(--zoom-scale,\s*1\)\)/,
      );
    }
  });
});
