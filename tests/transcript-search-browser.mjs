import { fixture } from "./video-native-fixture.mjs";
import { chromium } from "playwright";
import { mkdtemp, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const out = resolve("test-results/transcript-search");
await mkdir(out, { recursive: true });
const context = await chromium.launchPersistentContext(await mkdtemp(join(tmpdir(), "lm-search-")), {
  channel: "chromium", headless: true, viewport: { width: 520, height: 850 },
  args: ["--enable-unsafe-extension-debugging"], ignoreDefaultArgs: ["--disable-extensions"],
});
const wave = Buffer.alloc(44 + 8000 * 2 * 70);
wave.write("RIFF"); wave.writeUInt32LE(wave.length - 8, 4); wave.write("WAVEfmt ", 8);
wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22);
wave.writeUInt32LE(8000, 24); wave.writeUInt32LE(16000, 28); wave.writeUInt16LE(2, 32);
wave.writeUInt16LE(16, 34); wave.write("data", 36); wave.writeUInt32LE(wave.length - 44, 40);
await context.route("**/*", route => {
  const url = new URL(route.request().url());
  if (url.protocol === "chrome-extension:") return route.continue();
  if (url.pathname === "/test.wav") return route.fulfill({ contentType: "audio/wav", body: wave });
  if (url.pathname.includes("/youtubei/")) return route.fulfill({ json: {
    items: Array.from({ length: 60 }, (_, index) => ({ transcriptSegmentRenderer: {
      startMs: String(index * 1000), endMs: String((index + 1) * 1000),
      snippet: { runs: [{ text: index === 0 ? "Find term term" : `Find term ${index}` }] },
    } })),
    footer: { subMenuItems: [{ title: "English", selected: true, continuation: { reloadContinuationData: { continuation: "en" } } }] },
  } });
  if (url.hostname === "www.youtube.com") return route.fulfill({ contentType: "text/html", body: fixture("youtube") });
  return route.abort();
});
try {
  const manager = await context.newPage();
  await manager.goto("chrome://extensions");
  await manager.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
  await (await context.browser().newBrowserCDPSession()).send("Extensions.loadUnpacked", { path: resolve("dist") });
  await manager.close();
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("https://www.youtube.com/watch?v=first");
  const panel = page.locator("#localmark-video-transcript");
  await panel.locator(".cue").nth(59).waitFor();
  const initialTime = await page.locator("video").evaluate(video => video.currentTime);
  await panel.getByRole("button", { name: "搜索字幕" }).click();
  const search = panel.getByRole("searchbox");
  await search.fill("term");
  assert.equal(await panel.locator(".search-count").innerText(), "1/61");
  assert.equal(await panel.locator("mark").count(), 61);
  assert.equal(await panel.locator(".cue").count(), 60);
  await panel.getByRole("button", { name: "下一个匹配" }).click();
  assert.equal(await panel.locator(".search-count").innerText(), "2/61");
  assert.equal(await panel.locator("mark.search-current").evaluate(node => node.closest(".cue").dataset.index), "0");
  await search.press("Enter");
  assert.equal(await panel.locator(".search-count").innerText(), "3/61");
  assert.equal(await panel.locator("mark.search-current").evaluate(node => node.closest(".cue").dataset.index), "1");
  await panel.getByRole("button", { name: "上一个匹配" }).click();
  assert.equal(await panel.locator(".search-count").innerText(), "2/61");
  await search.fill("missing");
  assert.equal(await panel.locator(".search-count").innerText(), "0/0");
  assert.equal(await panel.getByRole("button", { name: "下一个匹配" }).isDisabled(), true);
  assert.equal(await page.locator("video").evaluate(video => video.currentTime), initialTime);
  await search.fill("term");
  await panel.screenshot({ path: join(out, "wide.png") });
  await page.setViewportSize({ width: 320, height: 800 });
  await panel.screenshot({ path: join(out, "narrow.png") });
  assert(await panel.evaluate(host => host.shadowRoot.querySelector(".transcript").scrollWidth <= host.clientWidth + 1));
  assert.deepEqual(errors, []);
  console.log("Transcript search browser checks passed: count, repeated hits, navigation, no results, playback, 320px layout.");
} finally {
  await context.close();
}
