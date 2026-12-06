#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, extname, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";

function loadLocalMarkConfig() {
  try {
    const raw = readFileSync(resolve(homedir(), ".localmark", "config.json"), "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") return parsed;
  } catch {}
  return {};
}

export const DEFAULT_INCLUDES = ["_AI生成"];
export const DEFAULT_EXCLUDES = [
  "对话日志",
  "_WebCollection",
  ".agents",
  ".git",
  ".obsidian",
  "node_modules",
];

export function normalizeRelPath(relPath) {
  return relPath.split(sep).join("/").replace(/^\/+/, "");
}

export function computeSha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function inferDocOrigin(relPath, frontmatter = {}) {
  if (typeof frontmatter.doc_origin === "string" && frontmatter.doc_origin.trim()) {
    return frontmatter.doc_origin.trim();
  }
  const norm = normalizeRelPath(relPath);
  if (norm === "_AI生成" || norm.startsWith("_AI生成/")) {
    return "ai_generated";
  }
  return "handwritten";
}

export function parseMarkdownFrontmatter(raw, fallbackTitle = "") {
  const normalized = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  let frontmatter = {};
  let body = normalized;

  if (normalized.startsWith("---\n")) {
    const endIdx = normalized.indexOf("\n---", 4);
    if (endIdx !== -1) {
      const afterEnd = normalized.slice(endIdx + 4);
      if (afterEnd === "" || afterEnd.startsWith("\n")) {
        const fmRaw = normalized.slice(4, endIdx);
        try {
          const parsed = YAML.parse(fmRaw);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            frontmatter = parsed;
          }
        } catch {
          frontmatter = {};
        }
        body = afterEnd.replace(/^\n+/, "");
      }
    }
  }

  let title = "";
  if (typeof frontmatter.title === "string" && frontmatter.title.trim()) {
    title = frontmatter.title.trim();
  } else {
    const h1 = body.match(/^#\s+(.+)$/m);
    if (h1 && h1[1].trim()) {
      title = h1[1].trim();
    } else {
      title = fallbackTitle;
    }
  }

  let tags = [];
  if (Array.isArray(frontmatter.tags)) {
    tags = frontmatter.tags.map((t) => String(t).trim()).filter(Boolean);
  } else if (typeof frontmatter.tags === "string" && frontmatter.tags.trim()) {
    tags = frontmatter.tags
      .split(/[,，]/)
      .map((t) => t.trim())
      .filter(Boolean);
  }

  let category = "未分类";
  if (typeof frontmatter.category === "string" && frontmatter.category.trim()) {
    category = frontmatter.category.trim();
  } else if (Array.isArray(frontmatter.categories) && frontmatter.categories.length > 0) {
    category = String(frontmatter.categories[0]).trim() || "未分类";
  }

  const author = typeof frontmatter.author === "string" ? frontmatter.author.trim() : "";
  const published =
    frontmatter.date != null
      ? String(frontmatter.date).trim()
      : frontmatter.created != null
        ? String(frontmatter.created).trim()
        : "";

  return {
    frontmatter,
    body,
    title,
    tags: [...new Set(tags)],
    category,
    author,
    published,
  };
}

function isExcluded(relPath, excludeSet) {
  const parts = normalizeRelPath(relPath).split("/").filter(Boolean);
  return parts.some((p) => excludeSet.has(p));
}

async function walkDir(rootDir, currentDir, excludeSet, out) {
  let entries;
  try {
    entries = await readdir(currentDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = resolve(currentDir, entry.name);
    const rel = normalizeRelPath(relative(rootDir, full));
    if (isExcluded(rel, excludeSet)) continue;
    if (entry.isDirectory()) {
      await walkDir(rootDir, full, excludeSet, out);
    } else if (entry.isFile() && extname(entry.name).toLowerCase() === ".md") {
      out.push({ fullPath: full, sourcePath: rel });
    }
  }
}

export async function collectMarkdownFiles(
  vaultDir,
  { includes = DEFAULT_INCLUDES, excludes = DEFAULT_EXCLUDES, singleFile = "" } = {},
) {
  const absVault = resolve(vaultDir);
  const excludeSet = new Set(excludes.map((s) => s.trim()).filter(Boolean));
  const results = [];

  if (singleFile) {
    const absFile = resolve(singleFile);
    const rel = normalizeRelPath(relative(absVault, absFile));
    const sourcePath = rel.startsWith("..") ? basename(absFile) : rel;
    results.push({ fullPath: absFile, sourcePath });
    return results;
  }

  for (const inc of includes) {
    const trimmed = inc.trim().replace(/^\/+|\/+$/g, "");
    if (!trimmed) continue;
    const target = resolve(absVault, trimmed);
    let st;
    try {
      st = await stat(target);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      await walkDir(absVault, target, excludeSet, results);
    } else if (st.isFile() && extname(target).toLowerCase() === ".md") {
      const rel = normalizeRelPath(relative(absVault, target));
      if (!isExcluded(rel, excludeSet)) {
        results.push({ fullPath: target, sourcePath: rel });
      }
    }
  }

  // Deduplicate by normalized sourcePath
  const seen = new Set();
  return results.filter((item) => {
    if (seen.has(item.sourcePath)) return false;
    seen.add(item.sourcePath);
    return true;
  });
}

function parseCliArgs(argv) {
  const saved = loadLocalMarkConfig();
  const opts = {
    vault: process.env.LOCALMARK_VAULT_DIR || saved.vaultDir || "",
    server: process.env.LOCALMARK_SERVER_URL || saved.serverUrl || "",
    token: process.env.LOCALMARK_API_TOKEN || saved.apiToken || "",
    includes: [...DEFAULT_INCLUDES],
    excludes: [...DEFAULT_EXCLUDES],
    file: "",
    dryRun: false,
    force: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--force") opts.force = true;
    else if (arg === "--vault" && argv[i + 1]) opts.vault = argv[++i];
    else if (arg === "--server" && argv[i + 1]) opts.server = argv[++i];
    else if (arg === "--token" && argv[i + 1]) opts.token = argv[++i];
    else if (arg === "--file" && argv[i + 1]) opts.file = argv[++i];
    else if (arg === "--include" && argv[i + 1]) {
      opts.includes = argv[++i]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === "--exclude" && argv[i + 1]) {
      opts.excludes = argv[++i]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return opts;
}

async function apiRequest(baseUrl, token, path, payload, method = "POST") {
  const url = `${baseUrl.replace(/\/+$/, "")}${path}`;
  const resp = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
  });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(body.error || `HTTP ${resp.status} ${path}`);
  }
  return body;
}

async function runCli() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(`LocalMark Markdown 增量同步 CLI

用法:
  node scripts/sync-markdown.mjs --vault <Vault目录> --server <服务器地址> --token <API Token> [选项]

选项:
  --vault <dir>       本地 Vault 根目录（默认读取 LOCALMARK_VAULT_DIR）
  --include <dirs>    白名单目录，逗号分隔（默认: _AI生成）
  --exclude <dirs>    排除目录，逗号分隔（默认: 对话日志,_WebCollection,.agents,.git,.obsidian,node_modules）
  --file <path>       仅同步单个 Markdown 文件（供 Agent Skill 调用）
  --server <url>      LocalMark 服务器地址（默认读取 LOCALMARK_SERVER_URL）
  --token <token>     Personal API Token（默认读取 LOCALMARK_API_TOKEN）
  --dry-run           仅扫描与校验差异，不上传
  --force             忽略 sha256 强制覆盖正文（仍保留标注与追问线程）
`);
    return;
  }

  if (!opts.vault && !opts.file) {
    console.error("错误：请通过 --vault 或 LOCALMARK_VAULT_DIR 指定 Vault 目录（或使用 --file 指定单文件）。");
    process.exitCode = 1;
    return;
  }
  const vaultRoot = opts.vault || resolve(opts.file, "..");
  const files = await collectMarkdownFiles(vaultRoot, {
    includes: opts.includes,
    excludes: opts.excludes,
    singleFile: opts.file,
  });

  if (files.length === 0) {
    console.log("未在指定目录中找到 Markdown 文件。");
    return;
  }

  const docs = [];
  for (const f of files) {
    const raw = await readFile(f.fullPath, "utf8");
    const fallbackTitle = posix.basename(f.sourcePath).replace(/\.md$/i, "");
    const parsed = parseMarkdownFrontmatter(raw, fallbackTitle);
    const markdownBody = parsed.body.trim();
    if (!markdownBody) continue;
    const contentSha256 = computeSha256(markdownBody);
    const docOrigin = inferDocOrigin(f.sourcePath, parsed.frontmatter);
    docs.push({
      source_path: f.sourcePath,
      title: parsed.title,
      markdown_body: markdownBody,
      tags: parsed.tags,
      category: parsed.category,
      doc_origin: docOrigin,
      content_sha256: contentSha256,
      author: parsed.author,
      published: parsed.published,
    });
  }

  console.log(`已扫描 ${docs.length} 篇非空 Markdown 文档。`);

  if (opts.dryRun && (!opts.server || !opts.token)) {
    for (const d of docs) {
      console.log(`  [${d.doc_origin}] ${d.source_path} (${d.title})`);
    }
    return;
  }

  if (!opts.server || !opts.token) {
    console.error("错误：请通过 --server / LOCALMARK_SERVER_URL 与 --token / LOCALMARK_API_TOKEN 提供服务器地址和 API Token。");
    process.exitCode = 1;
    return;
  }

  let toUpload = docs;
  if (!opts.force) {
    const check = await apiRequest(opts.server, opts.token, "/api/v1/docs/markdown/batch-check", {
      items: docs.map((d) => ({
        source_path: d.source_path,
        content_sha256: d.content_sha256,
      })),
    });
    const needSet = new Set((check.needUpload || []).map((i) => i.source_path));
    toUpload = docs.filter((d) => needSet.has(d.source_path));
    console.log(
      `增量校验完成：待上传 ${toUpload.length} 篇，未变更跳过 ${check.unchangedCount ?? docs.length - toUpload.length} 篇。`,
    );
  }

  if (opts.dryRun) {
    for (const d of toUpload) {
      console.log(`  [待上传:${d.doc_origin}] ${d.source_path} -> ${d.title}`);
    }
    return;
  }

  let created = 0;
  let updated = 0;
  let unchanged = 0;
  for (const doc of toUpload) {
    const res = await apiRequest(
      opts.server,
      opts.token,
      "/api/v1/docs/markdown",
      { ...doc, force: opts.force },
      "PUT",
    );
    if (res.status === "created") created++;
    else if (res.status === "updated") updated++;
    else unchanged++;
    console.log(`  [${res.status}] ${doc.source_path} (pageId=${res.pageId})`);
  }

  console.log(`同步完成：新增 ${created}，更新 ${updated}，跳过 ${unchanged}。`);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  runCli().catch((err) => {
    console.error("同步失败：", err?.message || err);
    process.exitCode = 1;
  });
}
