import { chromium } from "playwright";
import { mkdtemp, mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:http";
import assert from "node:assert/strict";

// Real-browser check for extending a highlight: overlap-merge (B) and edge handles (A).
const out = resolve("test-results/mark-resize");
await mkdir(out, { recursive: true });
const fixture = await readFile("tests/fixture.html", "utf8");
const server = createServer((req, res) => { res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(fixture); });
await new Promise(r => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}/article`;
const context = await chromium.launchPersistentContext(await mkdtemp(join(tmpdir(), "localmark-resize-")), {
  channel: process.env.LOCALMARK_TEST_BROWSER || "chromium", headless: true, viewport: { width: 1200, height: 850 },
  args: ["--enable-unsafe-extension-debugging"], ignoreDefaultArgs: ["--disable-extensions"],
});
const errors = [];
context.on("page", page => {
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
});
const ok = name => console.log("PASS", name);
async function until(fn, what = "condition") { for (let i = 0; i < 100; i++) { if (await fn()) return; await new Promise(r => setTimeout(r, 60)); } throw Error(what + " timed out"); }
async function reveal(page) {
  const cdp = await context.newCDPSession(page), worlds = [];
  cdp.on("Runtime.executionContextCreated", ({ context }) => worlds.push(context));
  await cdp.send("Runtime.enable");
  const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
  function find(n) {
    if (n.attributes?.includes("local-web-clipper-root")) return n;
    for (const child of [...n.children ?? [], ...n.shadowRoots ?? []]) { const hit = find(child); if (hit) return hit; }
  }
  const host = find(root);
  for (const executionContextId of [undefined, worlds.find(c => c.name.includes("playwright"))?.id]) {
    const { object } = await cdp.send("DOM.resolveNode", { backendNodeId: host.shadowRoots[0].backendNodeId, executionContextId });
    await cdp.send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: 'function(){const root=this;Object.defineProperty(this.host,"shadowRoot",{get:()=>root,configurable:true});}' });
  }
  await cdp.detach();
}
try {
  const manager = await context.newPage();
  await manager.goto("chrome://extensions");
  await manager.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
  const cdp = await context.browser().newBrowserCDPSession();
  await cdp.send("Extensions.loadUnpacked", { path: resolve("dist") });
  await cdp.detach(); await manager.close();
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const origin = `chrome-extension://${new URL(worker.url()).host}`;
  const settings = await context.newPage(); await settings.goto(origin + "/settings.html");
  const marks = async () => Object.values((await settings.evaluate(() => chrome.runtime.sendMessage({ type: "snapshot" }))).data.entries)
    .find(e => e.page.url === url)?.page.annotations ?? [];
  const page = await context.newPage(); await page.goto(url);
  await page.locator("#local-web-clipper-root").waitFor(); await reveal(page);
  const host = page.locator("#local-web-clipper-root"), editor = host.locator(".editor");
  const finish = async () => editor.evaluate(el => el.getAnimations().forEach(a => a.finish()));
  // Viewport box of one character: node 0 = text in <b>, node 1 = text after it.
  const char = (node, index) => page.evaluate(([node, index]) => {
    const n = node === 0 ? document.querySelector("#first b").firstChild : document.querySelector("#first").childNodes[2];
    const r = document.createRange(); r.setStart(n, index); r.setEnd(n, index + 1);
    const b = r.getBoundingClientRect(); return { left: b.left, right: b.right, y: b.top + b.height / 2 };
  }, [node, index]);
  async function drag(from, to) {
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 }); await page.mouse.up();
  }
  async function selectChars(a, b) {
    const s = await char(0, a), e = await char(0, b - 1);
    await drag({ x: s.left + 1, y: s.y }, { x: e.right - 1, y: e.y });
    await editor.waitFor(); await finish();
  }
  const B = "Highlight this passage";

  // Save a highlight that stops short: "Highlight this pass".
  await selectChars(0, 19);
  assert.equal(await editor.locator(".composer-range").count(), 0, "a fresh selection offers no merge");
  await editor.locator(".swatch").first().click();
  await until(async () => (await marks()).length === 1, "first save");
  await editor.waitFor({ state: "detached" });
  assert.equal((await marks())[0].text, "Highlight this pass");
  ok("saves a highlight that misses its last characters");

  // B: select the missing tail plus a bit of the old highlight.
  await selectChars(15, 22);
  const offer = editor.locator(".composer-range");
  await offer.waitFor();
  assert.equal(await page.evaluate(() => CSS.highlights.has("wc-draft-merge")), true);
  await page.screenshot({ path: join(out, "merge-offer.png") });
  await offer.getByRole("button", { name: "扩展原高亮" }).click();
  await until(async () => (await marks())[0]?.text === B, "merge save");
  const merged = await marks();
  assert.equal(merged.length, 1, "extends instead of creating a second highlight");
  assert.equal(merged[0].anchor.exact, B);
  await editor.waitFor({ state: "detached" });
  ok("overlapping selection extends the existing highlight in one click");

  // A: click the highlight, then drag the end handle past " and".
  const mid = await char(0, 5);
  await page.mouse.click((mid.left + mid.right) / 2, mid.y);
  await editor.waitFor(); await finish();
  const end = host.locator(".resize-handle.end"), start = host.locator(".resize-handle.start");
  await end.waitFor();
  const handle = await end.boundingBox(), target = await char(1, 3); // " and" -> after "d"
  await drag({ x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }, { x: target.right - 1, y: target.y });
  await editor.locator(".composer-range").waitFor();
  assert.equal(await page.evaluate(() => CSS.highlights.has("wc-draft-resize")), true);
  assert.equal(await editor.count(), 1, "the trailing click does not close the editor");
  assert.match(await editor.locator(".composer-range-text").textContent(), /passage and$/);
  await page.screenshot({ path: join(out, "drag-end.png") });

  // Restore puts the original range back; then drag again and save.
  await editor.getByRole("button", { name: "还原" }).click();
  assert.equal(await editor.locator(".composer-range").count(), 0);
  const h2 = await end.boundingBox();
  await drag({ x: h2.x + h2.width / 2, y: h2.y + h2.height / 2 }, { x: target.right - 1, y: target.y });
  await editor.locator(".composer-range").waitFor();
  // And shrink the start by dragging it past "High".
  const s = await start.boundingBox(), light = await char(0, 4);
  await drag({ x: s.x + s.width / 2, y: s.y + s.height / 2 }, { x: light.left + 1, y: light.y });
  await until(async () => /light this/.test(await editor.locator(".composer-range-text").textContent()), "start drag").catch(async e => { console.log("range text:", await editor.locator(".composer-range-text").textContent(), "handle", s, "target", light, "editor", await editor.boundingBox()); await page.screenshot({ path: join(out, "start-fail.png") }); throw e; });
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await until(async () => (await marks())[0]?.text === "light this passage and", "resize save");
  assert.equal((await marks()).length, 1);
  await editor.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => CSS.highlights.has("wc-draft-resize")), false);
  await page.screenshot({ path: join(out, "after-resize.png") });
  ok("edge handles extend and shrink a highlight, keeping a single record");

  assert.deepEqual(errors, []);
  console.log("mark resize browser checks passed");
} finally {
  await context.close();
  server.close();
}
