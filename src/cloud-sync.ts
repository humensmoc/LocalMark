import { PageSchema, serializePage, type Entry, type Library, type Page, type Taxon, type Taxonomy } from "./model";
import { CloudApiError, type PageStore } from "./cloud-store";

export type PendingOp =
  | { kind: "upsert-page"; pageId: string; queuedAt: number }
  | { kind: "delete-page"; pageId: string; queuedAt: number }
  | { kind: "upsert-taxonomy"; queuedAt: number };

export type CloudSyncState = {
  lastSyncSeq: number;
  pageRevisions: Record<string, number>;
  taxonomyRevision: number;
  pendingOps: PendingOp[];
  uploadedMedia: Record<string, true>;
  localMirroredPageRevisions?: Record<string, number>;
  localMirroredTaxonomyRevision?: number;
  localPendingDeletes?: string[];
  lastSyncedAt?: string;
  lastError?: string;
};

export function emptyCloudSyncState(): CloudSyncState {
  return {
    lastSyncSeq: 0,
    pageRevisions: {},
    taxonomyRevision: 0,
    pendingOps: [],
    uploadedMedia: {},
    localMirroredPageRevisions: {},
    localPendingDeletes: [],
  };
}

export function enqueueOp(state: CloudSyncState, op: PendingOp): void {
  if (op.kind === "upsert-taxonomy") {
    if (!state.pendingOps.some((o) => o.kind === "upsert-taxonomy")) {
      state.pendingOps.push(op);
    }
    return;
  }
  // Collapse redundant ops for the same pageId while preserving latest intent
  state.pendingOps = state.pendingOps.filter(
    (o) => !("pageId" in o && o.pageId === op.pageId),
  );
  state.pendingOps.push(op);
}

export function collectPageMediaPaths(page: Page): string[] {
  const paths = new Set<string>();
  for (const ann of page.annotations) {
    if (ann.imagePath) paths.add(ann.imagePath);
  }
  for (const vm of page.videoMarks ?? []) {
    if (vm.imagePath) paths.add(vm.imagePath);
  }
  return [...paths];
}

export function parseMediaPath(mediaPath: string): { pageId: string; imageId: string } | null {
  const match = /^media\/([A-Za-z0-9_-]+)\/([A-Za-z0-9._-]+)$/.exec(mediaPath);
  if (!match) return null;
  return { pageId: match[1], imageId: match[2] };
}

function mergeTaxonList(
  localList: Taxon[],
  remoteList: Taxon[],
): { merged: Taxon[]; conflict: boolean } {
  const byId = new Map<string, Taxon>();
  let conflict = false;
  for (const item of remoteList) byId.set(item.id, { ...item });
  for (const item of localList) {
    const existing = byId.get(item.id);
    if (!existing) {
      byId.set(item.id, { ...item });
    } else if (
      existing.name !== item.name ||
      (existing.description || "") !== (item.description || "")
    ) {
      conflict = true;
    }
  }
  return { merged: [...byId.values()], conflict };
}

export function mergeTaxonomyById(
  local: Taxonomy,
  remote: Taxonomy,
): { merged: Taxonomy; conflict: boolean } {
  const cats = mergeTaxonList(local.categories, remote.categories);
  const tags = mergeTaxonList(local.tags, remote.tags);
  return {
    merged: {
      version: 1,
      revision: crypto.randomUUID(),
      categories: cats.merged,
      tags: tags.merged,
      colorDescriptions: { ...(remote.colorDescriptions ?? {}), ...(local.colorDescriptions ?? {}) },
    },
    conflict: cats.conflict || tags.conflict,
  };
}

export type MediaBlobLoader = (mediaPath: string) => Promise<Blob | null>;

export type CloudSyncReport = {
  touchedPageIds: Set<string>;
  deletedPageIds: Set<string>;
  taxonomyChanged: boolean;
};

function emptySyncReport(): CloudSyncReport {
  return {
    touchedPageIds: new Set<string>(),
    deletedPageIds: new Set<string>(),
    taxonomyChanged: false,
  };
}

export class HybridCloudSync {
  constructor(
    private readonly store: PageStore,
    private readonly loadMediaBlob: MediaBlobLoader,
  ) {}

  async syncAll(lib: Library, state: CloudSyncState): Promise<CloudSyncReport> {
    state.lastError = undefined;
    const report = emptySyncReport();
    // 1. Pull remote incremental changes first so local cache is fresh
    await this.pullIncremental(lib, state, report);
    // 2. Enqueue any dirty entries / taxonomy not yet in pendingOps
    for (const [id, entry] of Object.entries(lib.entries)) {
      if (entry.dirty && !entry.issue) {
        enqueueOp(state, { kind: "upsert-page", pageId: id, queuedAt: Date.now() });
      }
    }
    if (lib.taxonomyDirty && lib.taxonomy && !lib.taxonomyIssue) {
      enqueueOp(state, { kind: "upsert-taxonomy", queuedAt: Date.now() });
    }
    // 3. Flush Outbox (media first, then page JSON)
    await this.flushOutbox(lib, state, report);
    state.lastSyncedAt = new Date().toISOString();
    const issueCount = Object.values(lib.entries).filter((e) => e.issue).length;
    lib.status = issueCount
      ? `云端同步完成，有 ${issueCount} 项冲突待处理`
      : state.pendingOps.length
        ? `云端部分待重试（剩余 ${state.pendingOps.length} 项）`
        : "已与云端服务器同步";
    return report;
  }

  async pullIncremental(
    lib: Library,
    state: CloudSyncState,
    report: CloudSyncReport = emptySyncReport(),
  ): Promise<CloudSyncReport> {
    let since = state.lastSyncSeq;
    let remoteTaxRev = state.taxonomyRevision;
    for (let guard = 0; guard < 100; guard++) {
      const resp = await this.store.pullChanges(since, 200);
      if (since > 0 && resp.minRetainedSeq > since) {
        // Fallback to full sync if tombstones were pruned
        since = 0;
        continue;
      }
      remoteTaxRev = resp.taxonomyRevision;
      for (const item of resp.changes) {
        const local = lib.entries[item.pageId];
        state.pageRevisions[item.pageId] = item.revision;
        if (item.deletedAt !== null) {
          if (local && local.dirty) {
            local.issue = {
              kind: "missing",
              message: "此网页已在云端删除，但本地有未同步修改。请选择接受删除或以本地内容重建。",
            };
          } else {
            if (local) delete lib.entries[item.pageId];
            report.deletedPageIds.add(item.pageId);
            report.touchedPageIds.delete(item.pageId);
          }
          continue;
        }
        if (!item.data) continue;
        const parsed = PageSchema.safeParse(item.data);
        if (!parsed.success) continue;
        const remotePage = parsed.data;
        const remoteJson = serializePage(remotePage);
        if (local && local.dirty) {
          if (serializePage(local.page) !== remoteJson) {
            local.issue = {
              kind: "json",
              message: "云端已有其他设备的新修改，请选择保留浏览器版本或采用云端版本。",
              external: remoteJson,
            };
          } else {
            local.dirty = false;
            local.baseJson = remoteJson;
            delete local.issue;
            report.touchedPageIds.add(item.pageId);
          }
        } else {
          lib.entries[item.pageId] = {
            page: remotePage,
            baseJson: remoteJson,
            baseMd: local?.baseMd ?? null,
            dirty: false,
            mdDirty: false,
          };
          report.touchedPageIds.add(item.pageId);
          report.deletedPageIds.delete(item.pageId);
        }
      }
      since = resp.nextSeq;
      state.lastSyncSeq = since;
      if (!resp.hasMore) break;
    }

    if (remoteTaxRev > state.taxonomyRevision || (!lib.taxonomy && remoteTaxRev > 0)) {
      const remoteTax = await this.store.getTaxonomy();
      state.taxonomyRevision = remoteTax.revision;
      if (remoteTax.data) {
        if (lib.taxonomy && lib.taxonomyDirty) {
          const { merged, conflict } = mergeTaxonomyById(lib.taxonomy, remoteTax.data);
          if (conflict) {
            lib.taxonomyIssue = "分类标签在云端与本地存在同名/改名冲突，请在设置中处理。";
          } else {
            lib.taxonomy = merged;
            lib.taxonomyDirty = true;
            enqueueOp(state, { kind: "upsert-taxonomy", queuedAt: Date.now() });
          }
        } else {
          lib.taxonomy = remoteTax.data;
          lib.taxonomyBase = JSON.stringify(remoteTax.data, null, 2);
          lib.taxonomyDirty = false;
          delete lib.taxonomyIssue;
          report.taxonomyChanged = true;
        }
      }
    }
    return report;
  }

  async flushOutbox(
    lib: Library,
    state: CloudSyncState,
    report: CloudSyncReport = emptySyncReport(),
  ): Promise<CloudSyncReport> {
    const remaining: PendingOp[] = [];
    for (const op of state.pendingOps) {
      if (op.kind === "upsert-page") {
        const entry = lib.entries[op.pageId];
        if (!entry || entry.issue) continue;
        try {
          // Two-phase: upload referenced media FIRST before saving page JSON
          await this.ensurePageMediaUploaded(entry.page, state);
          const knownRev = state.pageRevisions[op.pageId];
          const saved =
            knownRev !== undefined
              ? await this.store.updatePage(op.pageId, entry.page, knownRev)
              : await this.store.createPage(op.pageId, entry.page);
          state.pageRevisions[op.pageId] = saved.revision;
          if (saved.syncSeq > state.lastSyncSeq) state.lastSyncSeq = saved.syncSeq;
          entry.dirty = false;
          entry.baseJson = serializePage(entry.page);
          delete entry.issue;
          report.touchedPageIds.add(op.pageId);
          report.deletedPageIds.delete(op.pageId);
        } catch (err) {
          if (err instanceof CloudApiError && err.status === 409) {
            const deleted = Boolean(err.payload.deleted);
            const serverRev = Number(err.payload.serverRevision ?? state.pageRevisions[op.pageId] ?? 0);
            if (serverRev > 0) state.pageRevisions[op.pageId] = serverRev;
            entry.issue = deleted
              ? {
                  kind: "missing",
                  message: "此网页已在云端删除，请选择接受删除或以本地内容重建。",
                }
              : {
                  kind: "json",
                  message: "网页已在其他设备修改（409 冲突），请选择保留本地或采用云端版本。",
                  external: err.payload.serverData
                    ? (() => {
                        const parsed = PageSchema.safeParse(err.payload.serverData);
                        return parsed.success
                          ? serializePage(parsed.data)
                          : JSON.stringify(err.payload.serverData, null, 2) + "\n";
                      })()
                    : undefined,
                };
          } else {
            // Transient network/offline error: keep in outbox for retry
            state.lastError = err instanceof Error ? err.message : String(err);
            remaining.push(op);
          }
        }
      } else if (op.kind === "delete-page") {
        try {
          const knownRev = state.pageRevisions[op.pageId];
          const res = await this.store.deletePage(op.pageId, knownRev);
          state.pageRevisions[op.pageId] = res.revision;
          if (res.syncSeq > state.lastSyncSeq) state.lastSyncSeq = res.syncSeq;
          report.deletedPageIds.add(op.pageId);
          report.touchedPageIds.delete(op.pageId);
        } catch (err) {
          if (err instanceof CloudApiError && err.status === 404) {
            // Already absent on server
            report.deletedPageIds.add(op.pageId);
          } else if (err instanceof CloudApiError && err.status === 409) {
            // Server has newer version; pull on next cycle
            const serverRev = Number(err.payload.serverRevision ?? 0);
            if (serverRev > 0) state.pageRevisions[op.pageId] = serverRev;
          } else {
            state.lastError = err instanceof Error ? err.message : String(err);
            remaining.push(op);
          }
        }
      } else if (op.kind === "upsert-taxonomy") {
        if (!lib.taxonomy || lib.taxonomyIssue) continue;
        try {
          const saved = await this.store.updateTaxonomy(lib.taxonomy, state.taxonomyRevision);
          state.taxonomyRevision = saved.revision;
          lib.taxonomyDirty = false;
          lib.taxonomyBase = JSON.stringify(lib.taxonomy, null, 2);
          delete lib.taxonomyIssue;
          report.taxonomyChanged = true;
        } catch (err) {
          if (err instanceof CloudApiError && err.status === 409) {
            const serverData = err.payload.serverData as Taxonomy | null | undefined;
            const serverRev = Number(err.payload.serverRevision ?? state.taxonomyRevision);
            state.taxonomyRevision = serverRev;
            if (serverData) {
              const { merged, conflict } = mergeTaxonomyById(lib.taxonomy, serverData);
              if (!conflict) {
                // Auto-merged cleanly: retry immediately with updated revision
                const retried = await this.store.updateTaxonomy(merged, serverRev);
                lib.taxonomy = merged;
                state.taxonomyRevision = retried.revision;
                lib.taxonomyDirty = false;
                lib.taxonomyBase = JSON.stringify(merged, null, 2);
                delete lib.taxonomyIssue;
                report.taxonomyChanged = true;
                continue;
              }
            }
            lib.taxonomyIssue = "分类标签在云端与其他设备冲突，请在设置中处理。";
          } else {
            state.lastError = err instanceof Error ? err.message : String(err);
            remaining.push(op);
          }
        }
      }
    }
    state.pendingOps = remaining;
    return report;
  }

  async resolvePageConflict(
    lib: Library,
    state: CloudSyncState,
    pageId: string,
    choice: "local" | "disk",
  ): Promise<void> {
    const entry = lib.entries[pageId];
    if (!entry) return;
    if (choice === "disk") {
      if (entry.issue?.kind === "missing") {
        delete lib.entries[pageId];
      } else if (entry.issue?.external) {
        const parsed = PageSchema.parse(JSON.parse(entry.issue.external));
        lib.entries[pageId] = {
          page: parsed,
          baseJson: entry.issue.external,
          baseMd: entry.baseMd,
          dirty: false,
          mdDirty: false,
        };
      }
      state.pendingOps = state.pendingOps.filter((o) => !("pageId" in o && o.pageId === pageId));
      return;
    }
    // choice === "local": upload media first, then force-push with latest revision (or POST recreate if deleted)
    await this.ensurePageMediaUploaded(entry.page, state);
    const wasDeleted = entry.issue?.kind === "missing";
    const saved = wasDeleted
      ? await this.store.createPage(pageId, entry.page)
      : await this.store.updatePage(pageId, entry.page, state.pageRevisions[pageId] ?? 1);
    state.pageRevisions[pageId] = saved.revision;
    if (saved.syncSeq > state.lastSyncSeq) state.lastSyncSeq = saved.syncSeq;
    entry.dirty = false;
    entry.baseJson = serializePage(entry.page);
    delete entry.issue;
    state.pendingOps = state.pendingOps.filter((o) => !("pageId" in o && o.pageId === pageId));
  }

  async resolveTaxonomyConflict(
    lib: Library,
    state: CloudSyncState,
    choice: "local" | "disk",
  ): Promise<void> {
    const remote = await this.store.getTaxonomy();
    state.taxonomyRevision = remote.revision;
    if (choice === "disk") {
      if (remote.data) {
        lib.taxonomy = remote.data;
        lib.taxonomyBase = JSON.stringify(remote.data, null, 2);
      }
      lib.taxonomyDirty = false;
      delete lib.taxonomyIssue;
      state.pendingOps = state.pendingOps.filter((o) => o.kind !== "upsert-taxonomy");
      return;
    }
    if (!lib.taxonomy) return;
    const saved = await this.store.updateTaxonomy(lib.taxonomy, remote.revision);
    state.taxonomyRevision = saved.revision;
    lib.taxonomyDirty = false;
    lib.taxonomyBase = JSON.stringify(lib.taxonomy, null, 2);
    delete lib.taxonomyIssue;
    state.pendingOps = state.pendingOps.filter((o) => o.kind !== "upsert-taxonomy");
  }

  private async ensurePageMediaUploaded(page: Page, state: CloudSyncState): Promise<void> {
    for (const mediaPath of collectPageMediaPaths(page)) {
      if (state.uploadedMedia[mediaPath]) continue;
      const parsed = parseMediaPath(mediaPath);
      if (!parsed) continue;
      const blob = await this.loadMediaBlob(mediaPath);
      if (!blob) continue;
      await this.store.uploadMedia(parsed.pageId, parsed.imageId, blob);
      state.uploadedMedia[mediaPath] = true;
    }
  }
}
