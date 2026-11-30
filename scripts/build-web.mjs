import { build } from "vite";
import { resolve } from "node:path";

await build({
  configFile: false,
  root: resolve("web"),
  base: "/",
  build: {
    outDir: resolve("server/static"),
    emptyOutDir: true,
  },
});
