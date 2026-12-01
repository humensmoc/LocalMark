import {
  isGeneratedMarkdown,
  markdown,
  markdownFileName,
  type Library,
} from "./model";
import { metadataFilePath } from "./metadata-names";
import { collectPageMediaPaths } from "./cloud-sync";
import { TAXONOMY_PATH, TaxonomySchema } from "./taxonomy";

export interface LocalMirrorFiles {
  readFile(path: string): Promise<string | null>;
  writeFile(path: string, value: string): Promise<void>;
  removeFile(path: string): Promise<void>;
  readBlob(path: string): Promise<Blob | null>;
  writeBlob(path: string, value: Blob): Promise<void>;
  listMetadataPathsById(): Promise<Map<string, string[]>>;
}

export type LocalMirrorOptions = {
  /** If provided, only mirror these page IDs; otherwise inspect all pages in lib.entries. */
  pageIds?: ReadonlySet<string>;
  /** Page IDs deleted in cloud whose local JSON copies should be removed. */
  deletedPageIds?: ReadonlySet<string>;
  /** Whether to mirror 分类标签.json (defaults to true for full mirror, or caller-specified). */
  includeTaxonomy?: boolean;
  /** Skip rewriting an existing local JSON when its updatedAt already matches cloud. */
  skipIfSameUpdatedAt?: boolean;
  /** Walk data/ folders to clean up stale renamed aliases (avoid on fast incremental baseline). */
  scanAliases?: boolean;
  /** Max concurrent page checks/writes (default 8). */
  concurrency?: number;
  /** Optional loader to fetch missing media blobs (e.g. from IndexedDB cache or cloud Media API). */
  loadMediaBlob?: (mediaPath: string) => Promise<Blob | null>;
  /** Called after each page is verified up-to-date or written locally. */
  onPageMirrored?: (pageId: string) => void;
  /** Called after a deleted page's local file(s) are removed (or confirmed absent). */
  onPageDeleted?: (pageId: string) => void;
  /** Optional progress callback during multi-page mirroring. */
  onProgress?: (done: number, total: number, written: number) => void;
};

export type LocalMirrorResult = {
  writtenPages: number;
  skippedPages: number;
  deletedPages: number;
  writtenMarkdown: number;
  skippedMarkdown: number;
  writtenMedia: number;
  taxonomyWritten: boolean;
  warnings: string[];
};

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function sameUpdatedAt(rawJson: string, expectedUpdatedAt: string): boolean {
  try {
    const parsed = JSON.parse(rawJson) as { updatedAt?: unknown };
    return typeof parsed?.updatedAt === "string" && parsed.updatedAt === expectedUpdatedAt;
  } catch {
    return false;
  }
}

/**
 * Unidirectional incremental mirror: writes cloud/library changes to an authorized local directory
 * (JSON metadata, optional Markdown, 分类标签.json, and missing media files).
 * Never reads local edits back into the cloud library, avoiding 3-way sync conflicts.
 */
export async function mirrorLibraryToLocal(
  lib: Library,
  files: LocalMirrorFiles,
  options: LocalMirrorOptions = {},
): Promise<LocalMirrorResult> {
  const result: LocalMirrorResult = {
    writtenPages: 0,
    skippedPages: 0,
    deletedPages: 0,
    writtenMarkdown: 0,
    skippedMarkdown: 0,
    writtenMedia: 0,
    taxonomyWritten: false,
    warnings: [],
  };

  const isFull = options.pageIds === undefined;
  const includeTaxonomy = options.includeTaxonomy ?? isFull;
  const deletedIds = options.deletedPageIds ?? new Set<string>();
  const skipIfSameUpdatedAt = options.skipIfSameUpdatedAt === true;
  const shouldScanAliases = options.scanAliases ?? deletedIds.size > 0;

  if (includeTaxonomy && lib.taxonomy) {
    try {
      const value = JSON.stringify(TaxonomySchema.parse(lib.taxonomy), null, 2) + "\n";
      const existing = await files.readFile(TAXONOMY_PATH);
      if (existing !== value) {
        await files.writeFile(TAXONOMY_PATH, value);
        result.taxonomyWritten = true;
      }
      lib.taxonomyBase = value;
    } catch (error) {
      result.warnings.push(`分类标签写入失败：${errorText(error)}`);
    }
  }

  let existingById: Map<string, string[]> | null = null;
  if (shouldScanAliases) {
    try {
      existingById = await files.listMetadataPathsById();
    } catch (error) {
      result.warnings.push(`扫描本地元数据目录失败：${errorText(error)}`);
    }
  }

  for (const id of deletedIds) {
    if (lib.entries[id]) continue;
    const paths = existingById?.get(id) ?? [];
    let allRemoved = true;
    for (const p of paths) {
      try {
        await files.removeFile(p);
        result.deletedPages++;
      } catch (error) {
        allRemoved = false;
        result.warnings.push(`删除本地文件 ${p} 失败：${errorText(error)}`);
      }
    }
    if (allRemoved) options.onPageDeleted?.(id);
  }

  const targetIds = isFull ? Object.keys(lib.entries) : [...options.pageIds!];
  const total = targetIds.length;
  const concurrency = Math.max(1, options.concurrency ?? 8);
  let cursor = 0;
  let completed = 0;

  async function processPage(id: string) {
    const entry = lib.entries[id];
    if (!entry) return;
    try {
      const page = entry.page;
      const targetPath = metadataFilePath(page.title, page.id, page.createdAt);
      const value = JSON.stringify(page, null, 2) + "\n";
      const current = await files.readFile(targetPath);
      const unchanged =
        current !== null &&
        (current === value || (skipIfSameUpdatedAt && sameUpdatedAt(current, page.updatedAt)));

      if (unchanged) {
        result.skippedPages++;
        entry.baseJson = current;
      } else {
        await files.writeFile(targetPath, value);
        result.writtenPages++;
        entry.baseJson = value;
      }

      if (existingById) {
        const aliases = existingById.get(id) ?? [];
        for (const alias of aliases) {
          if (alias === targetPath) continue;
          try {
            await files.removeFile(alias);
          } catch (error) {
            result.warnings.push(`清理旧元数据文件 ${alias} 失败：${errorText(error)}`);
          }
        }
      }

      if (lib.autoGenerateMarkdown === true && !unchanged) {
        const needsMarkdown =
          page.annotations.length > 0 ||
          !!page.videoMarks?.length ||
          !!page.comment?.trim();
        const mdTarget = page.markdownFile ?? markdownFileName(page.title);
        if (needsMarkdown) {
          const intended = markdown(page);
          const existingMd = await files.readFile(mdTarget);
          if (
            existingMd !== null &&
            existingMd !== entry.baseMd &&
            !isGeneratedMarkdown(existingMd, page)
          ) {
            result.skippedMarkdown++;
            result.warnings.push(`${mdTarget} 有手工改动，已跳过覆盖`);
          } else if (existingMd !== intended) {
            await files.writeFile(mdTarget, intended);
            entry.baseMd = intended;
            result.writtenMarkdown++;
          } else {
            entry.baseMd = intended;
          }
        } else if (page.markdownFile) {
          const existingMd = await files.readFile(page.markdownFile);
          if (
            existingMd !== null &&
            (existingMd === entry.baseMd || isGeneratedMarkdown(existingMd, page))
          ) {
            await files.removeFile(page.markdownFile);
            entry.baseMd = null;
          }
        }
      }

      if (options.loadMediaBlob && (!unchanged || !skipIfSameUpdatedAt)) {
        for (const mediaPath of collectPageMediaPaths(page)) {
          const existingBlob = await files.readBlob(mediaPath);
          if (existingBlob) continue;
          try {
            const blob = await options.loadMediaBlob(mediaPath);
            if (blob) {
              await files.writeBlob(mediaPath, blob);
              result.writtenMedia++;
            }
          } catch (error) {
            result.warnings.push(`下载图片 ${mediaPath} 失败：${errorText(error)}`);
          }
        }
      }

      options.onPageMirrored?.(id);
    } catch (error) {
      result.warnings.push(`写入网页 ${id} 失败：${errorText(error)}`);
    } finally {
      completed++;
      options.onProgress?.(completed, total, result.writtenPages);
    }
  }

  async function worker() {
    while (cursor < targetIds.length) {
      const idx = cursor++;
      await processPage(targetIds[idx]);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, targetIds.length) }, () => worker());
  await Promise.all(workers);

  return result;
}
