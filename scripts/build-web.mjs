import { build } from "vite";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";

const { version } = JSON.parse(await readFile(resolve("package.json"), "utf8"));

await build({
  configFile: false,
  root: resolve("web"),
  base: "/",
  define: {
    __LOCALMARK_VERSION__: JSON.stringify(version),
  },
  build: {
    outDir: resolve("server/static"),
    emptyOutDir: true,
  },
});
