import { describe, expect, it, vi } from "vitest";
import { emptyLibrary, markdown, PageSchema, serializePage, type Library, type Page } from "../src/model";
import { initialTaxonomy, TAXONOMY_PATH } from "../src/taxonomy";
import { metadataFilePath } from "../src/metadata-names";
import { safeIsSameEntry, safeQueryPermission, safeRequestPermission } from "../src/safe-handle";
import { mirrorLibraryToLocal, type LocalMirrorFiles } from "../src/cloud-local-mirror";

class MemoryMirrorFiles implements LocalMirrorFiles {
  texts = new Map<string, string>();
  blobs = new Map<string, Blob>();

  async readFile(path: string): Promise<string | null> {
    return this.texts.get(path) ?? null;
  }

  async writeFile(path: string, value: string): Promise<void> {
    this.texts.set(path, value);
  }

  async removeFile(path: string): Promise<void> {
    this.texts.delete(path);
  }

  async readBlob(path: string): Promise<Blob | null> {
    return this.blobs.get(path) ?? null;
  }

  async writeBlob(path: string, value: Blob): Promise<void> {
    this.blobs.set(path, value);
  }

  async listMetadataPathsById(): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    for (const path of this.texts.keys()) {
      const m = /(?:^|\/)(?:[^/]+--)?([a-f0-9]{16})\.json$/.exec(path);
      if (!m) continue;
      const id = m[1];
      map.set(id, [...(map.get(id) ?? []), path]);
    }
    return map;
  }
}

function makePage(id: string, title = "测试文章", overrides: Partial<Page> = {}): Page {
  return {
    schemaVersion: 3,
    id,
    url: `https://example.com/${id}`,
    originalUrl: `https://example.com/${id}`,
    title,
    favicon: "",
    folderName: `${title}--${id}`,
    createdAt: "2026-12-01T08:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    annotations: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        text: "重要摘录内容",
        note: "一条批注",
        color: "yellow",
        anchor: {
          kind: "text",
          exact: "重要摘录内容",
          prefix: "",
          suffix: "",
          start: 0,
          end: 6,
          path: "p:0",
        },
        createdAt: "2026-12-01T08:30:00.000Z",
        updatedAt: "2026-12-01T08:30:00.000Z",
        tags: [],
      },
    ],
    tags: [],
    category: "未分类",
    categoryId: "category:uncategorized",
    tagIds: [],
    ...overrides,
  };
}

function makeLib(pages: Page[], autoGenerateMarkdown = false): Library {
  const lib = emptyLibrary();
  lib.autoGenerateMarkdown = autoGenerateMarkdown;
  lib.taxonomy = initialTaxonomy();
  for (const page of pages) {
    lib.entries[page.id] = {
      page,
      baseJson: null,
      baseMd: null,
      dirty: false,
      mdDirty: false,
    };
  }
  return lib;
}

describe("mirrorLibraryToLocal", () => {
  it("writes all pages and taxonomy on full mirror, skips unchanged on second run, and cleans stale aliases", async () => {
    const page1 = makePage("aaaaaaaaaaaaaaaa", "新标题");
    const page2 = makePage("bbbbbbbbbbbbbbbb", "第二篇");
    const lib = makeLib([page1, page2]);
    const files = new MemoryMirrorFiles();

    // Seed a stale renamed alias for page1
    const staleAlias = "data/2026-12/01/旧标题--aaaaaaaaaaaaaaaa.json";
    files.texts.set(staleAlias, '{"stale":true}\n');

    const first = await mirrorLibraryToLocal(lib, files, {
      includeTaxonomy: true,
      scanAliases: true,
    });
    expect(first.writtenPages).toBe(2);
    expect(first.skippedPages).toBe(0);
    expect(first.taxonomyWritten).toBe(true);
    expect(first.warnings).toEqual([]);

    const path1 = metadataFilePath(page1.title, page1.id, page1.createdAt);
    const path2 = metadataFilePath(page2.title, page2.id, page2.createdAt);
    expect(files.texts.has(path1)).toBe(true);
    expect(files.texts.has(path2)).toBe(true);
    expect(files.texts.has(staleAlias)).toBe(false);
    expect(files.texts.has(TAXONOMY_PATH)).toBe(true);

    // Second full run should skip unchanged files
    const second = await mirrorLibraryToLocal(lib, files, { includeTaxonomy: true });
    expect(second.writtenPages).toBe(0);
    expect(second.skippedPages).toBe(2);
    expect(second.taxonomyWritten).toBe(false);
  });

  it("mirrors only touched pages and removes deleted pages on incremental mirror", async () => {
    const page1 = makePage("aaaaaaaaaaaaaaaa", "文章一");
    const page2 = makePage("bbbbbbbbbbbbbbbb", "文章二");
    const lib = makeLib([page1, page2]);
    const files = new MemoryMirrorFiles();

    const deletedPath = "data/2026-12/01/已删文章--cccccccccccccccc.json";
    files.texts.set(deletedPath, '{"deleted":true}\n');

    const res = await mirrorLibraryToLocal(lib, files, {
      pageIds: new Set(["aaaaaaaaaaaaaaaa"]),
      deletedPageIds: new Set(["cccccccccccccccc"]),
      includeTaxonomy: false,
    });

    expect(res.writtenPages).toBe(1);
    expect(res.deletedPages).toBe(1);
    expect(res.taxonomyWritten).toBe(false);
    expect(files.texts.has(metadataFilePath(page1.title, page1.id, page1.createdAt))).toBe(true);
    expect(files.texts.has(metadataFilePath(page2.title, page2.id, page2.createdAt))).toBe(false);
    expect(files.texts.has(deletedPath)).toBe(false);
    expect(files.texts.has(TAXONOMY_PATH)).toBe(false);
  });

  it("generates Markdown when enabled and protects manually edited Markdown files", async () => {
    const page1 = makePage("aaaaaaaaaaaaaaaa", "自动MD", { markdownFile: "自动MD.md" });
    const page2 = makePage("bbbbbbbbbbbbbbbb", "手工MD", { markdownFile: "手工MD.md" });
    const lib = makeLib([page1, page2], true);
    const files = new MemoryMirrorFiles();

    // Hand-edited markdown without LocalMark generated header
    files.texts.set("手工MD.md", "# 我自己手写的笔记\n不要覆盖我\n");

    const res = await mirrorLibraryToLocal(lib, files);
    expect(res.writtenMarkdown).toBe(1);
    expect(res.skippedMarkdown).toBe(1);
    expect(res.warnings.some((w) => w.includes("手工MD.md"))).toBe(true);
    expect(files.texts.get("自动MD.md")).toBe(markdown(page1));
    expect(files.texts.get("手工MD.md")).toBe("# 我自己手写的笔记\n不要覆盖我\n");
  });

  it("downloads missing media blobs and skips media already present locally", async () => {
    const existingMediaPath = "media/aaaaaaaaaaaaaaaa/existing.png";
    const missingMediaPath = "media/aaaaaaaaaaaaaaaa/missing.png";
    const page = makePage("aaaaaaaaaaaaaaaa", "带图文章", {
      annotations: [
        {
          id: "22222222-2222-4222-8222-222222222222",
          text: "图一",
          note: "",
          color: "blue",
          imagePath: existingMediaPath,
          anchor: {
            kind: "element",
            tag: "img",
            selector: "img#a",
            fingerprint: "fp1",
            text: "",
            resources: [],
          },
          createdAt: "2026-12-01T08:30:00.000Z",
          updatedAt: "2026-12-01T08:30:00.000Z",
          tags: [],
        },
        {
          id: "33333333-3333-4333-8333-333333333333",
          text: "图二",
          note: "",
          color: "blue",
          imagePath: missingMediaPath,
          anchor: {
            kind: "element",
            tag: "img",
            selector: "img#b",
            fingerprint: "fp2",
            text: "",
            resources: [],
          },
          createdAt: "2026-12-01T08:31:00.000Z",
          updatedAt: "2026-12-01T08:31:00.000Z",
          tags: [],
        },
      ],
    });

    const lib = makeLib([page]);
    const files = new MemoryMirrorFiles();
    files.blobs.set(existingMediaPath, new Blob(["local"], { type: "image/png" }));

    const loader = vi.fn(async (path: string) =>
      path === missingMediaPath ? new Blob(["remote"], { type: "image/png" }) : null,
    );

    const res = await mirrorLibraryToLocal(lib, files, { loadMediaBlob: loader });
    expect(res.writtenMedia).toBe(1);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(loader).toHaveBeenCalledWith(missingMediaPath);
    expect(files.blobs.has(missingMediaPath)).toBe(true);
  });

  it("skips rewriting existing local JSON when updatedAt matches in baseline incremental mode", async () => {
    const existing = makePage("aaaaaaaaaaaaaaaa", "旧文章");
    const added = makePage("bbbbbbbbbbbbbbbb", "新文章");
    const lib = makeLib([existing, added]);
    const files = new MemoryMirrorFiles();

    // Seed an existing local file with different whitespace/key order but identical updatedAt
    const existingPath = metadataFilePath(existing.title, existing.id, existing.createdAt);
    files.texts.set(existingPath, JSON.stringify({ updatedAt: existing.updatedAt, id: existing.id }));

    const mirrored: string[] = [];
    const res = await mirrorLibraryToLocal(lib, files, {
      skipIfSameUpdatedAt: true,
      scanAliases: false,
      onPageMirrored: (id) => mirrored.push(id),
    });

    expect(res.writtenPages).toBe(1);
    expect(res.skippedPages).toBe(1);
    expect(mirrored.sort()).toEqual(["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"]);
    expect(files.texts.has(metadataFilePath(added.title, added.id, added.createdAt))).toBe(true);
  });

  it("writes byte-identical JSON regardless of in-memory property insertion order", async () => {
    const id = "6ca32c0df5805d48";
    const editedLocally: Page = {
      schemaVersion: 2,
      id,
      url: "https://antfu.me/projects",
      originalUrl: "https://antfu.me/projects",
      title: "Projects - Anthony Fu",
      favicon: "https://antfu.me/favicon.svg",
      folderName: `Projects - Anthony Fu--${id}`,
      createdAt: "2026-12-04T16:35:34.418Z",
      updatedAt: "2026-12-04T16:36:07.835Z",
      annotations: [],
      tags: [],
      category: "前端设计",
      categoryId: "1d5cde6a-f515-44dd-9dac-aa1673e71340",
      tagIds: [],
      rating: 5,
      comment: "列出很多做过的东西的方法",
    };
    const parsedFromCloud = PageSchema.parse(editedLocally);

    expect(JSON.stringify(editedLocally)).not.toBe(JSON.stringify(parsedFromCloud));
    expect(serializePage(editedLocally)).toBe(serializePage(parsedFromCloud));

    const filesA = new MemoryMirrorFiles();
    const filesB = new MemoryMirrorFiles();
    await mirrorLibraryToLocal(makeLib([editedLocally]), filesA);
    await mirrorLibraryToLocal(makeLib([parsedFromCloud]), filesB);

    const path = metadataFilePath(editedLocally.title, editedLocally.id, editedLocally.createdAt);
    expect(filesA.texts.get(path)).toBe(filesB.texts.get(path));
  });
});

describe("safe handle wrappers against zombie/aborted FileSystemDirectoryHandles", () => {
  it("resolves 'stale' when queryPermission or requestPermission hangs or rejects", async () => {
    const neverHandle = {
      name: "_WebCollection",
      queryPermission: () => new Promise<PermissionState>(() => {}),
      requestPermission: () => new Promise<PermissionState>(() => {}),
    } as unknown as FileSystemDirectoryHandle;

    expect(await safeQueryPermission(neverHandle, "readwrite", 25)).toBe("stale");
    expect(await safeRequestPermission(neverHandle, "readwrite", 25)).toBe("stale");

    const throwingHandle = {
      name: "_WebCollection",
      queryPermission: () => Promise.reject(new DOMException("Aborted", "AbortError")),
      requestPermission: () => {
        throw new DOMException("Aborted", "AbortError");
      },
    } as unknown as FileSystemDirectoryHandle;

    expect(await safeQueryPermission(throwingHandle, "readwrite", 25)).toBe("stale");
    expect(await safeRequestPermission(throwingHandle, "readwrite", 25)).toBe("stale");
  });

  it("falls back to directory name match when isSameEntry hangs or throws AbortError", async () => {
    const fresh = {
      name: "_WebCollection",
      isSameEntry: () => Promise.reject(new DOMException("The user aborted a request.", "AbortError")),
    } as unknown as FileSystemDirectoryHandle;
    const hung = {
      name: "_WebCollection",
      isSameEntry: () => new Promise<boolean>(() => {}),
    } as unknown as FileSystemDirectoryHandle;
    const oldSameName = { name: "_WebCollection" } as unknown as FileSystemDirectoryHandle;
    const oldDifferentName = { name: "OtherFolder" } as unknown as FileSystemDirectoryHandle;

    expect(await safeIsSameEntry(fresh, oldSameName, 25)).toBe(true);
    expect(await safeIsSameEntry(fresh, oldDifferentName, 25)).toBe(false);
    expect(await safeIsSameEntry(hung, oldSameName, 25)).toBe(true);
    expect(await safeIsSameEntry(hung, oldDifferentName, 25)).toBe(false);
  });
});
