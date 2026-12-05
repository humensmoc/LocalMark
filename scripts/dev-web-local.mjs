import { createServer } from "vite";
import { resolve, join, extname, normalize } from "node:path";
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { randomBytes } from "node:crypto";

const DEFAULT_COLLECTION_DIR = "/Users/ahs/Documents/快捷指令/_WebCollection";

function parseArgs(argv) {
  let dir = process.env.LOCALMARK_WEB_COLLECTION_DIR || DEFAULT_COLLECTION_DIR;
  let port = Number(process.env.PORT || 5178);
  for (let i = 0; i < argv.length; i++) {
    if ((argv[i] === "--dir" || argv[i] === "-d") && argv[i + 1]) {
      dir = argv[++i];
    } else if ((argv[i] === "--port" || argv[i] === "-p") && argv[i + 1]) {
      port = Number(argv[++i]);
    }
  }
  return { dir: resolve(dir), port };
}

function toUnixSeconds(val) {
  if (typeof val === "number" && Number.isFinite(val)) {
    return val > 1e12 ? Math.floor(val / 1000) : Math.floor(val);
  }
  if (typeof val === "string") {
    const ms = Date.parse(val);
    if (!Number.isNaN(ms)) return Math.floor(ms / 1000);
  }
  return Math.floor(Date.now() / 1000);
}

function walkJsonFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkJsonFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".json")) {
      out.push(full);
    }
  }
  return out;
}

function loadTaxonomy(collectionDir) {
  const candidates = [
    join(collectionDir, "分类标签.json"),
    join(collectionDir, "taxonomy.json"),
  ];
  for (const file of candidates) {
    if (existsSync(file)) {
      try {
        const data = JSON.parse(readFileSync(file, "utf-8"));
        const st = statSync(file);
        return {
          data,
          revision: typeof data.revision === "number" ? data.revision : 1,
          updatedAt: Math.floor(st.mtimeMs / 1000),
        };
      } catch (err) {
        console.warn(`[local-preview] 读取分类标签失败 ${file}:`, err.message);
      }
    }
  }
  return { data: null, revision: 0, updatedAt: null };
}

function loadAllPages(collectionDir) {
  const dataDir = join(collectionDir, "data");
  const files = walkJsonFiles(dataDir);
  const byId = new Map();

  for (const file of files) {
    try {
      const raw = JSON.parse(readFileSync(file, "utf-8"));
      if (!raw || typeof raw !== "object" || !raw.id) continue;
      const createdAt = toUnixSeconds(raw.createdAt);
      const updatedAt = toUnixSeconds(raw.updatedAt || raw.createdAt);
      const tags = Array.isArray(raw.tagIds) && raw.tagIds.length > 0
        ? raw.tagIds
        : Array.isArray(raw.tags)
          ? raw.tags
          : [];
      const annotations = Array.isArray(raw.annotations) ? raw.annotations : [];
      const videoMarks = Array.isArray(raw.videoMarks) ? raw.videoMarks : [];
      const noteCount = [...annotations, ...videoMarks].filter(
        (m) => typeof m?.note === "string" && m.note.trim().length > 0,
      ).length;
      const record = {
        pageId: String(raw.id),
        title: String(raw.title || raw.url || raw.id),
        url: String(raw.url || ""),
        categoryId: String(raw.categoryId || ""),
        tags,
        favicon: typeof raw.favicon === "string" ? raw.favicon : undefined,
        rating: typeof raw.rating === "number" ? raw.rating : undefined,
        comment: typeof raw.comment === "string" ? raw.comment : undefined,
        annotationCount: annotations.length,
        videoMarkCount: videoMarks.length,
        noteCount,
        hasArticle: Boolean(raw.article && raw.article.markdown),
        data: raw,
        revision: 1,
        syncSeq: 1,
        createdAt,
        updatedAt,
        deletedAt: null,
      };
      const prev = byId.get(record.pageId);
      if (!prev || record.updatedAt >= prev.updatedAt) {
        byId.set(record.pageId, record);
      }
    } catch {
      // skip unreadable json
    }
  }

  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

const MIME_MAP = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
};

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(payload));
}

function readRequestBody(req) {
  return new Promise((resolveBody) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      try {
        resolveBody(JSON.parse(Buffer.concat(chunks).toString("utf-8") || "{}"));
      } catch {
        resolveBody({});
      }
    });
  });
}

function getLanIps() {
  const ips = [];
  const nets = networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === "IPv4" && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

function createLocalCollectionPlugin(collectionDir) {
  let loggedIn = true;
  const mockUser = {
    id: 1,
    email: "local@preview",
    displayName: "本地预览",
    createdAt: Math.floor(Date.now() / 1000),
  };

  let cachedPages = loadAllPages(collectionDir);
  let cachedTaxonomy = loadTaxonomy(collectionDir);
  let lastLoadedAt = Date.now();
  const shares = new Map(); // token -> { item, snapshot }

  function ensureFresh() {
    if (Date.now() - lastLoadedAt > 5000) {
      cachedPages = loadAllPages(collectionDir);
      cachedTaxonomy = loadTaxonomy(collectionDir);
      lastLoadedAt = Date.now();
    }
  }

  console.log(
    `[local-preview] 已从 ${collectionDir} 加载 ${cachedPages.length} 条本地页面，` +
      `分类 ${cachedTaxonomy.data?.categories?.length ?? 0} 个，标签 ${cachedTaxonomy.data?.tags?.length ?? 0} 个`,
  );

  return {
    name: "localmark-local-collection-api",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const urlObj = new URL(req.url || "/", "http://localhost");
        const pathname = urlObj.pathname;

        // SPA fallback for /share/<token>
        if (pathname.startsWith("/share/") && req.method === "GET") {
          req.url = "/index.html";
          return next();
        }

        if (!pathname.startsWith("/api/")) {
          return next();
        }

        ensureFresh();

        // Auth endpoints (allow logout & re-login to preview login screen too)
        if (pathname === "/api/me" && req.method === "GET") {
          if (!loggedIn) return sendJson(res, 401, { error: "未登录（本地预览已退出）" });
          return sendJson(res, 200, mockUser);
        }
        if (pathname === "/api/auth/login" && req.method === "POST") {
          await readRequestBody(req);
          loggedIn = true;
          return sendJson(res, 200, {
            expiresAt: Math.floor(Date.now() / 1000) + 86400 * 30,
            user: mockUser,
          });
        }
        if (pathname === "/api/auth/logout" && req.method === "POST") {
          loggedIn = false;
          return sendJson(res, 200, { ok: true });
        }

        // Taxonomy
        if (pathname === "/api/taxonomy" && req.method === "GET") {
          return sendJson(res, 200, cachedTaxonomy);
        }

        // Page list
        if (pathname === "/api/pages" && req.method === "GET") {
          const q = (urlObj.searchParams.get("q") || "").trim().toLowerCase();
          const categoryId = urlObj.searchParams.get("category_id") || "";
          const rawTagIdsParam = urlObj.searchParams.get("tag_ids") || "";
          const singleTagId = urlObj.searchParams.get("tag_id") || "";
          const tagIds = rawTagIdsParam
            ? rawTagIdsParam.split(",").map((s) => s.trim()).filter(Boolean)
            : singleTagId
              ? [singleTagId]
              : [];
          const rawRatingsParam = urlObj.searchParams.get("ratings") || "";
          const ratings = rawRatingsParam
            ? rawRatingsParam.split(",").map((s) => s.trim()).filter(Boolean)
            : [];
          const limit = Math.min(200, Math.max(1, Number(urlObj.searchParams.get("limit") || 30)));
          const offset = Math.max(0, Number(urlObj.searchParams.get("offset") || 0));

          const tagNameById = new Map();
          for (const t of cachedTaxonomy.data?.tags ?? []) {
            tagNameById.set(t.id, t.name);
          }

          const hasTag = (p, tid) => {
            const rawTagIds = Array.isArray(p.data.tagIds) ? p.data.tagIds : [];
            const rawTags = Array.isArray(p.data.tags) ? p.data.tags : [];
            const tName = tagNameById.get(tid) || "";
            return rawTagIds.includes(tid) || rawTags.includes(tid) || (tName && rawTags.includes(tName));
          };

          const matchesRating = (p, activeRatings) => {
            if (!activeRatings.length) return true;
            return activeRatings.some((r) =>
              r === "unrated" ? p.rating === undefined : String(p.rating) === r,
            );
          };

          const matchesQuery = (p) => {
            if (!q) return true;
            if (p.title.toLowerCase().includes(q) || p.url.toLowerCase().includes(q)) return true;
            if (typeof p.data.comment === "string" && p.data.comment.toLowerCase().includes(q)) {
              return true;
            }
            if (
              Array.isArray(p.data.annotations) &&
              p.data.annotations.some(
                (a) =>
                  (a.text || "").toLowerCase().includes(q) ||
                  (a.note || "").toLowerCase().includes(q),
              )
            ) {
              return true;
            }
            return false;
          };

          const searched = cachedPages.filter(matchesQuery);
          const filtered = searched.filter(
            (p) =>
              (!categoryId || p.categoryId === categoryId) &&
              tagIds.every((tid) => hasTag(p, tid)) &&
              matchesRating(p, ratings),
          );

          // Compute facets matching TagFilters semantics
          const categoryCounts = {};
          for (const p of searched) {
            if (tagIds.every((tid) => hasTag(p, tid)) && matchesRating(p, ratings)) {
              const cid = p.categoryId || "";
              categoryCounts[cid] = (categoryCounts[cid] || 0) + 1;
            }
          }

          const ratingCounts = { unrated: 0, "1": 0, "2": 0, "3": 0, "4": 0, "5": 0 };
          for (const p of searched) {
            if ((!categoryId || p.categoryId === categoryId) && tagIds.every((tid) => hasTag(p, tid))) {
              const rk = p.rating === undefined ? "unrated" : String(p.rating);
              if (rk in ratingCounts) ratingCounts[rk] += 1;
            }
          }

          const tagCounts = {};
          for (const t of cachedTaxonomy.data?.tags ?? []) {
            const count = filtered.filter((p) => hasTag(p, t.id)).length;
            if (count > 0 || tagIds.includes(t.id)) {
              tagCounts[t.id] = count;
            }
          }

          const slice = filtered.slice(offset, offset + limit).map((p) => ({
            pageId: p.pageId,
            title: p.title,
            url: p.url,
            categoryId: p.categoryId,
            tags: p.tags,
            favicon: p.favicon,
            rating: p.rating,
            comment: p.comment,
            annotationCount: p.annotationCount,
            videoMarkCount: p.videoMarkCount,
            noteCount: p.noteCount,
            hasArticle: p.hasArticle,
            revision: p.revision,
            syncSeq: p.syncSeq,
            createdAt: p.createdAt,
            updatedAt: p.updatedAt,
          }));
          return sendJson(res, 200, {
            pages: slice,
            total: filtered.length,
            limit,
            offset,
            facets: {
              categories: categoryCounts,
              tags: tagCounts,
              ratings: ratingCounts,
            },
          });
        }

        // Page detail
        if (pathname.startsWith("/api/pages/") && req.method === "GET") {
          const pageId = decodeURIComponent(pathname.slice("/api/pages/".length));
          const found = cachedPages.find((p) => p.pageId === pageId);
          if (!found) return sendJson(res, 404, { error: "未找到该本地页面" });
          return sendJson(res, 200, found);
        }

        // Media files from _WebCollection/media/
        if (pathname.startsWith("/api/media/") && req.method === "GET") {
          const rel = decodeURIComponent(pathname.slice("/api/media/".length));
          const mediaRoot = resolve(collectionDir, "media");
          const target = resolve(mediaRoot, normalize(rel));
          if (!target.startsWith(mediaRoot) || !existsSync(target)) {
            res.statusCode = 404;
            res.end("Not found");
            return;
          }
          const ext = extname(target).toLowerCase();
          res.statusCode = 200;
          res.setHeader("Content-Type", MIME_MAP[ext] || "application/octet-stream");
          res.end(readFileSync(target));
          return;
        }

        // In-memory mock shares (for previewing share creation, list & public page)
        if (pathname === "/api/me/shares" && req.method === "GET") {
          return sendJson(res, 200, {
            shares: [...shares.values()].map((s) => s.item),
          });
        }
        if (pathname === "/api/shares" && req.method === "POST") {
          const body = await readRequestBody(req);
          const page = cachedPages.find((p) => p.pageId === body.pageId);
          if (!page) return sendJson(res, 404, { error: "页面不存在" });
          const annSet = new Set(body.annotationIds || []);
          const vmSet = new Set(body.videoMarkIds || []);
          const annotations = (page.data.annotations || [])
            .filter((a) => annSet.size === 0 || annSet.has(a.id))
            .map((a) => ({
              text: a.text || "",
              note: a.note || "",
              color: a.color || "yellow",
              anchor: a.anchor,
              imageUrl: a.image ? `/api/${a.image}` : undefined,
            }));
          const videoMarks = (page.data.videoMarks || [])
            .filter((v) => vmSet.size === 0 || vmSet.has(v.id))
            .map((v) => ({
              kind: v.kind || "point",
              time: v.time || 0,
              videoKey: v.videoKey,
              trackId: v.trackId,
              from: v.from,
              to: v.to,
              text: v.text || "",
              note: v.note || "",
              color: v.color || "yellow",
              imageUrl: v.image ? `/api/${v.image}` : undefined,
            }));
          const token = randomBytes(8).toString("hex");
          const now = Math.floor(Date.now() / 1000);
          const expiresAt = body.expiresInDays ? now + Number(body.expiresInDays) * 86400 : null;
          const hostHeader = req.headers.host || "localhost:5178";
          const sharePath = `/share/${token}`;
          const item = {
            id: token,
            pageId: page.pageId,
            title: page.title,
            url: page.url,
            annotationCount: annotations.length,
            videoMarkCount: videoMarks.length,
            mediaCount: 0,
            status: "active",
            createdAt: now,
            expiresAt,
            revokedAt: null,
          };
          const snapshot = {
            ownerName: mockUser.displayName,
            title: page.title,
            url: page.url,
            comment: body.includeComment ? page.data.comment : undefined,
            annotations,
            videoMarks,
            createdAt: now,
            expiresAt,
          };
          shares.set(token, { item, snapshot });
          return sendJson(res, 200, {
            id: token,
            token,
            sharePath,
            shareUrl: `http://${hostHeader}${sharePath}`,
            pageId: page.pageId,
            title: page.title,
            annotationCount: annotations.length,
            videoMarkCount: videoMarks.length,
            mediaCount: 0,
            createdAt: now,
            expiresAt,
          });
        }
        if (pathname.startsWith("/api/shares/")) {
          const token = decodeURIComponent(pathname.slice("/api/shares/".length));
          const rec = shares.get(token);
          if (!rec) return sendJson(res, 404, { error: "本地预览分享不存在（重启预览服务后会清空）" });
          if (req.method === "DELETE") {
            rec.item.status = "revoked";
            rec.item.revokedAt = Math.floor(Date.now() / 1000);
            return sendJson(res, 200, { ok: true, id: token });
          }
          if (req.method === "GET") {
            if (rec.item.status !== "active") {
              return sendJson(res, 404, { error: "该分享已撤销" });
            }
            return sendJson(res, 200, rec.snapshot);
          }
        }

        return sendJson(res, 404, { error: `本地预览未实现接口: ${pathname}` });
      });
    },
  };
}

const { dir, port } = parseArgs(process.argv.slice(2));
if (!existsSync(dir)) {
  console.error(`[local-preview] 找不到目录: ${dir}`);
  process.exit(1);
}

const server = await createServer({
  configFile: false,
  root: resolve("web"),
  base: "/",
  server: {
    host: "0.0.0.0",
    port,
    strictPort: false,
  },
  plugins: [createLocalCollectionPlugin(dir)],
});

await server.listen();
const actualPort = server.config.server.port;
const lanIps = getLanIps();

console.log("\n==========================================");
console.log("LocalMark 网页端本地样式预览服务已启动");
console.log(`数据目录（只读）: ${dir}`);
console.log(`本机访问: http://localhost:${actualPort}`);
for (const ip of lanIps) {
  console.log(`手机局域网访问: http://${ip}:${actualPort}`);
}
console.log("==========================================\n");
