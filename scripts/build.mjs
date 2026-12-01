import { build } from "vite";
import { resolve, join } from "node:path";
import { readdir, readFile, writeFile } from "node:fs/promises";

/**
 * Chromium's extension script loader uses strict base::IsStringUTF8(), which
 * rejects Unicode noncharacters (U+FDD0..U+FDEF and any code point ending in
 * FFFE/FFFF) when emitted as literal UTF-8 bytes by esbuild minification.
 * Escape those code points back to \uXXXX / \u{XXXXX} across all built JS files.
 */
function escapeChromiumDisallowedCodePoints(source) {
  let changed = false;
  let out = "";
  for (const ch of source) {
    const cp = ch.codePointAt(0);
    const disallowed =
      (cp >= 0xd800 && cp <= 0xdfff) ||
      (cp >= 0xfdd0 && cp <= 0xfdef) ||
      (cp & 0xfffe) === 0xfffe;
    if (!disallowed) {
      out += ch;
      continue;
    }
    changed = true;
    if (cp <= 0xffff) {
      out += `\\u${cp.toString(16).padStart(4, "0")}`;
    } else {
      const hi = Math.floor((cp - 0x10000) / 0x400) + 0xd800;
      const lo = ((cp - 0x10000) % 0x400) + 0xdc00;
      out += `\\u${hi.toString(16).padStart(4, "0")}\\u${lo.toString(16).padStart(4, "0")}`;
    }
  }
  return { out, changed };
}

async function sanitizeDistJs(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await sanitizeDistJs(full);
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      const raw = await readFile(full, "utf8");
      const { out, changed } = escapeChromiumDisallowedCodePoints(raw);
      if (changed) await writeFile(full, out, "utf8");
    }
  }
}
const { version } = JSON.parse(await readFile("package.json", "utf8"));
const manifest = JSON.parse(await readFile("public/manifest.json", "utf8"));
const lock = JSON.parse(await readFile("package-lock.json", "utf8"));
if (
  manifest.version !== version ||
  lock.version !== version ||
  lock.packages[""].version !== version
) {
  throw new Error(
    "请同步 package.json、package-lock.json 和 public/manifest.json 的版本号后再构建。",
  );
}
await build({
  configFile: false,
  define: { __LOCALMARK_VERSION__: JSON.stringify(version) },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      preserveEntrySignatures: "strict",
      input: {
        settings: resolve("settings.html"),
        sidepanel: resolve("sidepanel.html"),
        dashboard: resolve("dashboard.html"),
        background: resolve("src/background.ts"),
        toolbar: resolve("src/toolbar.ts"),
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "assets/[name]-[hash].js",
      },
    },
  },
});
const notices = await Promise.all(
  ["react", "react-dom", "scheduler", "zod"].map(
    async (name) =>
      `${name}\n${"=".repeat(60)}\n${await readFile(`node_modules/${name}/LICENSE`, "utf8")}\n`,
  ),
);
await writeFile("dist/THIRD_PARTY_NOTICES.txt", notices.join("\n"), "utf8");
await build({
  configFile: false,
  publicDir: false,
  define: {
    "process.env.NODE_ENV": '"production"',
    __LOCALMARK_VERSION__: JSON.stringify(version),
  },
  build: {
    outDir: "dist",
    emptyOutDir: false,
    lib: {
      entry: resolve("src/content.tsx"),
      name: "LocalWebClipper",
      formats: ["iife"],
      fileName: () => "content.js",
    },
  },
});
await build({
  configFile: false,
  publicDir: false,
  build: {
    outDir: "dist",
    emptyOutDir: false,
    lib: {
      entry: resolve("src/video-native.ts"),
      name: "LocalMarkNativeSubtitles",
      formats: ["iife"],
      fileName: () => "video-native.js",
    },
  },
});
await build({
  configFile: false,
  publicDir: false,
  build: {
    outDir: "dist",
    emptyOutDir: false,
    lib: {
      entry: resolve("src/video-keyboard-guard.ts"),
      name: "LocalMarkVideoKeyboardGuard",
      formats: ["iife"],
      fileName: () => "video-keyboard-guard.js",
    },
  },
});
await sanitizeDistJs(resolve("dist"));
