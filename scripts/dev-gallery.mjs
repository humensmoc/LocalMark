import { createServer } from "vite";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const { version } = JSON.parse(await readFile(resolve("package.json"), "utf8"));
const port = Number(process.env.GALLERY_PORT || 5179);

function galleryVideoTargetPlugin() {
  return {
    name: "localmark-gallery-video-target",
    enforce: "pre",
    transform(code, id) {
      if (id.includes("src/video-transcript.ts") || id.includes("src\\video-transcript.ts")) {
        return code.replace(
          /export function videoTarget\([^)]*\)[^{]*\{/,
          (m) => `${m}\n  if ((globalThis as any).__LOCALMARK_GALLERY_VIDEO_TARGET__) return (globalThis as any).__LOCALMARK_GALLERY_VIDEO_TARGET__;`,
        );
      }
      if (id.includes("src/VideoTranscript.tsx") || id.includes("src\\VideoTranscript.tsx")) {
        return code.replace(
          "if (\n    !/^(www\\.)?(youtube\\.com|bilibili\\.com|gdcvault\\.com)$/.test(\n      location.hostname,\n    )\n  )",
          "if (!(globalThis as any).__LOCALMARK_GALLERY_VIDEO_TARGET__ && !/^(www\\.)?(youtube\\.com|bilibili\\.com|gdcvault\\.com)$/.test(location.hostname))",
        );
      }
      return null;
    },
  };
}

const server = await createServer({
  configFile: false,
  root: resolve("."),
  define: {
    __LOCALMARK_VERSION__: JSON.stringify(version),
  },
  plugins: [galleryVideoTargetPlugin()],
  server: {
    port,
    strictPort: false,
    open: false,
  },
});

await server.listen();
const actualPort = server.config.server.port || port;
console.log(`\nLocalMark Design Gallery running at:\n  http://localhost:${actualPort}/gallery/\n`);
