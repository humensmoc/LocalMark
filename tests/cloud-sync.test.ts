import { describe, expect, it, vi } from "vitest";
import { emptyLibrary, type Page, type Taxonomy } from "../src/model";
import { CloudApiError, type PageStore } from "../src/cloud-store";
import {
  emptyCloudSyncState,
  enqueueOp,
  HybridCloudSync,
  mergeTaxonomyById,
} from "../src/cloud-sync";

function makePage(id: string, title: string, imagePath?: string): Page {
  return {
    schemaVersion: 5,
    id,
    url: `https://example.com/${id}`,
    originalUrl: `https://example.com/${id}`,
    title,
    favicon: "",
    folderName: `${title}--${id}`,
    createdAt: "2026-11-30T10:00:00.000Z",
    updatedAt: "2026-11-30T10:00:00.000Z",
    category: "未分类",
    categoryId: "category:uncategorized",
    tagIds: [],
    tags: [],
    annotations: imagePath
      ? [
          {
            id: "11111111-1111-1111-1111-111111111111",
            text: "示例图片",
            note: "批注",
            tags: [],
            color: "yellow",
            anchor: { kind: "element", tag: "img", selector: "img", label: "示例图片" },
            imagePath,
            createdAt: "2026-11-30T10:00:00.000Z",
            updatedAt: "2026-11-30T10:00:00.000Z",
          },
        ]
      : [],
  };
}

function makeMockStore(overrides: Partial<PageStore> = {}): PageStore {
  return {
    pullChanges: vi.fn(async () => ({
      changes: [],
      nextSeq: 0,
      hasMore: false,
      minRetainedSeq: 0,
      taxonomyRevision: 0,
    })),
    createPage: vi.fn(async (pageId, data) => ({
      pageId,
      title: data.title,
      url: data.url,
      categoryId: data.categoryId ?? "",
      tags: data.tagIds ?? [],
      data,
      revision: 1,
      syncSeq: 1,
      updatedAt: 1000,
      deletedAt: null,
    })),
    updatePage: vi.fn(async (pageId, data, rev) => ({
      pageId,
      title: data.title,
      url: data.url,
      categoryId: data.categoryId ?? "",
      tags: data.tagIds ?? [],
      data,
      revision: rev + 1,
      syncSeq: rev + 1,
      updatedAt: 2000,
      deletedAt: null,
    })),
    deletePage: vi.fn(async (pageId, rev = 1) => ({
      pageId,
      revision: rev + 1,
      syncSeq: rev + 1,
      deletedAt: 3000,
    })),
    getTaxonomy: vi.fn(async () => ({ data: null, revision: 0, updatedAt: null })),
    updateTaxonomy: vi.fn(async (data, rev) => ({ data, revision: rev + 1, updatedAt: 1000 })),
    uploadMedia: vi.fn(async (pageId, imageId) => ({
      path: `media/${pageId}/${imageId}`,
      sha256: "abc",
    })),
    downloadMedia: vi.fn(async () => null),
    ...overrides,
  };
}

describe("HybridCloudSync", () => {
  it("uploads referenced media BEFORE submitting page JSON (two-phase order)", async () => {
    const order: string[] = [];
    const pid = "0123456789abcdef";
    const imgId = "550e8400-e29b-41d4-a716-446655440000.png";
    const mediaPath = `media/${pid}/${imgId}`;

    const store = makeMockStore({
      uploadMedia: vi.fn(async () => {
        order.push("uploadMedia");
        return { path: mediaPath, sha256: "deadbeef" };
      }),
      createPage: vi.fn(async (pageId, data) => {
        order.push("createPage");
        return {
          pageId,
          title: data.title,
          url: data.url,
          categoryId: "",
          tags: [],
          data,
          revision: 1,
          syncSeq: 1,
          updatedAt: 1000,
          deletedAt: null,
        };
      }),
    });

    const lib = emptyLibrary();
    lib.entries[pid] = {
      page: makePage(pid, "带图网页", mediaPath),
      baseJson: null,
      baseMd: null,
      dirty: true,
      mdDirty: false,
    };
    const state = emptyCloudSyncState();
    const sync = new HybridCloudSync(store, async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }));

    await sync.syncAll(lib, state);

    expect(order).toEqual(["uploadMedia", "createPage"]);
    expect(lib.entries[pid].dirty).toBe(false);
    expect(state.uploadedMedia[mediaPath]).toBe(true);
    expect(state.pendingOps).toHaveLength(0);
  });

  it("keeps op in outbox on network failure and flushes when online", async () => {
    const pid = "aaaa1111bbbb2222";
    let fail = true;
    const store = makeMockStore({
      createPage: vi.fn(async (pageId, data) => {
        if (fail) throw new Error("Failed to fetch");
        return {
          pageId,
          title: data.title,
          url: data.url,
          categoryId: "",
          tags: [],
          data,
          revision: 1,
          syncSeq: 1,
          updatedAt: 1000,
          deletedAt: null,
        };
      }),
    });
    const lib = emptyLibrary();
    lib.entries[pid] = {
      page: makePage(pid, "离线编辑"),
      baseJson: null,
      baseMd: null,
      dirty: true,
      mdDirty: false,
    };
    const state = emptyCloudSyncState();
    const sync = new HybridCloudSync(store, async () => null);

    await sync.syncAll(lib, state);
    expect(state.pendingOps).toHaveLength(1);
    expect(lib.entries[pid].dirty).toBe(true);

    fail = false;
    await sync.syncAll(lib, state);
    expect(state.pendingOps).toHaveLength(0);
    expect(lib.entries[pid].dirty).toBe(false);
  });

  it("handles 409 conflict and resolves by choosing remote or local", async () => {
    const pid = "cccc3333dddd4444";
    const remotePage = makePage(pid, "远端标题");
    const store = makeMockStore({
      updatePage: vi.fn(async (_pageId, data, rev) => {
        if (rev === 1) {
          throw new CloudApiError(409, "conflict", {
            serverData: remotePage,
            serverRevision: 2,
            deleted: false,
          });
        }
        return {
          pageId: pid,
          title: data.title,
          url: data.url,
          categoryId: "",
          tags: [],
          data,
          revision: rev + 1,
          syncSeq: 5,
          updatedAt: 2000,
          deletedAt: null,
        };
      }),
    });
    const lib = emptyLibrary();
    lib.entries[pid] = {
      page: makePage(pid, "本地标题"),
      baseJson: null,
      baseMd: null,
      dirty: true,
      mdDirty: false,
    };
    const state = emptyCloudSyncState();
    state.pageRevisions[pid] = 1;
    const sync = new HybridCloudSync(store, async () => null);

    await sync.syncAll(lib, state);
    expect(lib.entries[pid].issue?.kind).toBe("json");
    expect(state.pageRevisions[pid]).toBe(2);

    await sync.resolvePageConflict(lib, state, pid, "local");
    expect(lib.entries[pid].issue).toBeUndefined();
    expect(lib.entries[pid].dirty).toBe(false);
    expect(state.pageRevisions[pid]).toBe(3);
  });

  it("applies remote tombstone deletion and flags conflict when local is dirty", async () => {
    const cleanId = "1111222233334444";
    const dirtyId = "5555666677778888";
    const store = makeMockStore({
      pullChanges: vi.fn(async () => ({
        changes: [
          {
            pageId: cleanId,
            title: "",
            url: "",
            categoryId: "",
            tags: [],
            data: null,
            revision: 2,
            syncSeq: 10,
            updatedAt: 2000,
            deletedAt: 2000,
          },
          {
            pageId: dirtyId,
            title: "",
            url: "",
            categoryId: "",
            tags: [],
            data: null,
            revision: 2,
            syncSeq: 11,
            updatedAt: 2000,
            deletedAt: 2000,
          },
        ],
        nextSeq: 11,
        hasMore: false,
        minRetainedSeq: 0,
        taxonomyRevision: 0,
      })),
    });

    const lib = emptyLibrary();
    lib.entries[cleanId] = {
      page: makePage(cleanId, "Clean"),
      baseJson: null,
      baseMd: null,
      dirty: false,
      mdDirty: false,
    };
    lib.entries[dirtyId] = {
      page: makePage(dirtyId, "Dirty"),
      baseJson: null,
      baseMd: null,
      dirty: true,
      mdDirty: false,
    };
    const state = emptyCloudSyncState();
    const sync = new HybridCloudSync(store, async () => null);

    await sync.pullIncremental(lib, state);
    expect(lib.entries[cleanId]).toBeUndefined();
    expect(lib.entries[dirtyId].issue?.kind).toBe("missing");
    expect(state.lastSyncSeq).toBe(11);
  });

  it("merges taxonomy additions by stable ID without conflict and flags rename conflict", () => {
    const local: Taxonomy = {
      version: 1,
      revision: "r1",
      categories: [
        { id: "c1", name: "游戏设计" },
        { id: "c-local", name: "本地新增" },
      ],
      tags: [{ id: "t1", name: "标签1" }],
    };
    const remote: Taxonomy = {
      version: 1,
      revision: "r2",
      categories: [
        { id: "c1", name: "游戏设计" },
        { id: "c-remote", name: "远端新增" },
      ],
      tags: [{ id: "t1", name: "标签1" }],
    };
    const res1 = mergeTaxonomyById(local, remote);
    expect(res1.conflict).toBe(false);
    expect(res1.merged.categories.map((c) => c.id).sort()).toEqual(["c-local", "c-remote", "c1"]);

    const remoteRenamed: Taxonomy = {
      ...remote,
      categories: [{ id: "c1", name: "改名后的游戏设计" }],
    };
    const res2 = mergeTaxonomyById(local, remoteRenamed);
    expect(res2.conflict).toBe(true);
  });

  it("collapses duplicate page ops in outbox", () => {
    const state = emptyCloudSyncState();
    enqueueOp(state, { kind: "upsert-page", pageId: "abc", queuedAt: 1 });
    enqueueOp(state, { kind: "delete-page", pageId: "abc", queuedAt: 2 });
    expect(state.pendingOps).toHaveLength(1);
    expect(state.pendingOps[0].kind).toBe("delete-page");
  });
});
