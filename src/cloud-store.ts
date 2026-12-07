import type { Page, PageThreadStats, Taxonomy } from "./model";

export type CloudThreadStatus = "note" | "open" | "pending_review" | "resolved";

export type CloudThreadReply = {
  id: string;
  threadId: string;
  parentReplyId: string | null;
  role: "user" | "assistant";
  bodyMarkdown: string;
  modelName: string;
  createdAt: number;
};

export type CloudAnnotationThread = {
  id: string;
  pageId: string;
  pageTitle: string;
  pageUrl: string;
  pageSourceType: string;
  pageSourcePath: string;
  annotationId: string;
  quoteText: string;
  headingContext: string;
  color: string;
  question: string;
  needAi: boolean;
  status: CloudThreadStatus;
  createdAt: number;
  updatedAt: number;
  replies: CloudThreadReply[];
};

export type CloudThreadStatsMap = Record<string, PageThreadStats>;

export const DEFAULT_CLOUD_SERVER = "https://localmark.humensmoc.com";
export const CLOUD_AUTH_STORAGE_KEY = "cloudAuth";

export type CloudAuth = {
  serverUrl: string;
  token: string;
  expiresAt: number;
  user: {
    id: number;
    email: string;
    displayName: string;
  };
};

export type RemotePageResponse = {
  pageId: string;
  title: string;
  url: string;
  categoryId: string;
  tags: string[];
  data: Page | null;
  revision: number;
  syncSeq: number;
  createdAt?: number;
  updatedAt: number;
  deletedAt: number | null;
};

export type RemoteChangesResponse = {
  changes: RemotePageResponse[];
  nextSeq: number;
  hasMore: boolean;
  minRetainedSeq: number;
  taxonomyRevision: number;
};

export type RemoteTaxonomyResponse = {
  data: Taxonomy | null;
  revision: number;
  updatedAt: number | null;
};

export class CloudApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly payload: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "CloudApiError";
  }
}

export interface PageStore {
  pullChanges(sinceSeq: number, limit?: number): Promise<RemoteChangesResponse>;
  createPage(pageId: string, data: Page): Promise<RemotePageResponse>;
  updatePage(pageId: string, data: Page, expectedRevision: number): Promise<RemotePageResponse>;
  deletePage(pageId: string, expectedRevision?: number): Promise<{ pageId: string; revision: number; syncSeq: number; deletedAt: number }>;
  getTaxonomy(): Promise<RemoteTaxonomyResponse>;
  updateTaxonomy(data: Taxonomy, expectedRevision: number): Promise<RemoteTaxonomyResponse>;
  uploadMedia(pageId: string, imageId: string, blob: Blob): Promise<{ path: string; sha256: string }>;
  downloadMedia(pageId: string, imageId: string): Promise<Blob | null>;
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^/\s]+/i.test(trimmed)) {
    throw Error("服务器地址无效，请以 http:// 或 https:// 开头");
  }
  return trimmed;
}

export async function loadCloudAuth(): Promise<CloudAuth | null> {
  try {
    const res = await chrome.storage.local.get(CLOUD_AUTH_STORAGE_KEY);
    const val = res?.[CLOUD_AUTH_STORAGE_KEY] as CloudAuth | undefined;
    if (!val || !val.token || !val.serverUrl) return null;
    return val;
  } catch {
    return null;
  }
}

export async function saveCloudAuth(auth: CloudAuth | null): Promise<void> {
  if (!auth) {
    await chrome.storage.local.remove(CLOUD_AUTH_STORAGE_KEY);
    return;
  }
  await chrome.storage.local.set({ [CLOUD_AUTH_STORAGE_KEY]: auth });
}

const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);
const timeoutSignal = (ms = 20000): AbortSignal | undefined =>
  typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(ms) : undefined;

export async function cloudLogin(
  serverUrl: string,
  email: string,
  password: string,
  fetchImpl: typeof fetch = defaultFetch,
): Promise<CloudAuth> {
  const base = normalizeServerUrl(serverUrl);
  const resp = await fetchImpl(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(20000) : undefined,
    body: JSON.stringify({
      email: email.trim(),
      password,
      client_type: "extension",
      device_desc: "LocalMark Chrome Extension",
    }),
  });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok || typeof body.token !== "string") {
    throw new CloudApiError(resp.status, body.error || `登录失败（HTTP ${resp.status}）`, body);
  }
  return {
    serverUrl: base,
    token: body.token,
    expiresAt: Number(body.expiresAt || 0),
    user: {
      id: Number(body.user?.id || 0),
      email: String(body.user?.email || email.trim()),
      displayName: String(body.user?.displayName || ""),
    },
  };
}

export async function cloudLogout(
  auth: CloudAuth,
  fetchImpl: typeof fetch = defaultFetch,
): Promise<void> {
  try {
    await fetchImpl(`${auth.serverUrl}/api/auth/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${auth.token}` },
    });
  } catch {
    // Ignore network errors on logout; local token will still be cleared.
  }
}

export class RemoteApiStore implements PageStore {
  private readonly doFetch: typeof fetch;
  constructor(
    private readonly auth: CloudAuth,
    fetchImpl?: typeof fetch,
  ) {
    this.doFetch = fetchImpl ? (input, init) => fetchImpl(input, init) : defaultFetch;
  }

  private async requestJson<T>(
    method: string,
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.auth.token}`,
      ...extraHeaders,
    };
    const init: RequestInit = { method, headers, signal: timeoutSignal(20000) };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    const doFetch = this.doFetch;
    const resp = await doFetch(`${this.auth.serverUrl}${path}`, init);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new CloudApiError(resp.status, data.error || `云端请求失败（HTTP ${resp.status}）`, data);
    }
    return data as T;
  }

  pullChanges(sinceSeq: number, limit = 200): Promise<RemoteChangesResponse> {
    return this.requestJson<RemoteChangesResponse>(
      "GET",
      `/api/sync/changes?since_seq=${Math.max(0, sinceSeq)}&limit=${limit}`,
    );
  }

  createPage(pageId: string, data: Page): Promise<RemotePageResponse> {
    return this.requestJson<RemotePageResponse>("POST", "/api/pages", { pageId, data });
  }

  updatePage(pageId: string, data: Page, expectedRevision: number): Promise<RemotePageResponse> {
    return this.requestJson<RemotePageResponse>(
      "PUT",
      `/api/pages/${encodeURIComponent(pageId)}`,
      { data },
      { "If-Match": String(expectedRevision) },
    );
  }

  deletePage(
    pageId: string,
    expectedRevision?: number,
  ): Promise<{ pageId: string; revision: number; syncSeq: number; deletedAt: number }> {
    const headers: Record<string, string> = {};
    if (expectedRevision !== undefined) headers["If-Match"] = String(expectedRevision);
    return this.requestJson(
      "DELETE",
      `/api/pages/${encodeURIComponent(pageId)}`,
      undefined,
      headers,
    );
  }

  getTaxonomy(): Promise<RemoteTaxonomyResponse> {
    return this.requestJson<RemoteTaxonomyResponse>("GET", "/api/taxonomy");
  }

  updateTaxonomy(data: Taxonomy, expectedRevision: number): Promise<RemoteTaxonomyResponse> {
    return this.requestJson<RemoteTaxonomyResponse>(
      "PUT",
      "/api/taxonomy",
      { data },
      { "If-Match": String(expectedRevision) },
    );
  }

  async uploadMedia(pageId: string, imageId: string, blob: Blob): Promise<{ path: string; sha256: string }> {
    const doFetch = this.doFetch;
    const resp = await doFetch(
      `${this.auth.serverUrl}/api/media/${encodeURIComponent(pageId)}/${encodeURIComponent(imageId)}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${this.auth.token}`,
          "Content-Type": blob.type || "application/octet-stream",
        },
        signal: timeoutSignal(30000),
        body: blob,
      },
    );
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new CloudApiError(resp.status, data.error || `图片上传失败（HTTP ${resp.status}）`, data);
    }
    return data as { path: string; sha256: string };
  }

  async downloadMedia(pageId: string, imageId: string): Promise<Blob | null> {
    const doFetch = this.doFetch;
    const resp = await doFetch(
      `${this.auth.serverUrl}/api/media/${encodeURIComponent(pageId)}/${encodeURIComponent(imageId)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${this.auth.token}` },
        signal: timeoutSignal(20000),
      },
    );
    if (resp.status === 404) return null;
    if (!resp.ok) {
      throw new CloudApiError(resp.status, `图片下载失败（HTTP ${resp.status}）`);
    }
    return resp.blob();
  }

  createShare(
    pageId: string,
    options: {
      annotationIds?: string[];
      videoMarkIds?: string[];
      includeComment?: boolean;
      expiresInDays?: number | null;
    } = {},
  ): Promise<{ id: string; token: string; sharePath: string; shareUrl: string }> {
    return this.requestJson("POST", "/api/shares", { pageId, ...options });
  }

  listThreads(params?: {
    pageId?: string;
    status?: string;
    limit?: number;
  }): Promise<{ threads: CloudAnnotationThread[]; total: number; limit: number; offset: number }> {
    const qs = new URLSearchParams();
    if (params?.pageId) qs.set("page_id", params.pageId);
    if (params?.status) qs.set("status", params.status);
    if (params?.limit) qs.set("limit", String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.requestJson("GET", `/api/v1/threads${suffix}`);
  }

  getThreadStats(): Promise<{ stats: CloudThreadStatsMap }> {
    return this.requestJson("GET", "/api/v1/threads/stats");
  }

  createThread(payload: {
    pageId: string;
    annotationId?: string;
    quoteText: string;
    headingContext?: string;
    color?: string;
    question: string;
    needAi: boolean;
  }): Promise<CloudAnnotationThread> {
    return this.requestJson("POST", "/api/v1/threads", payload);
  }

  addThreadReply(
    threadId: string,
    payload: { role: "user" | "assistant"; bodyMarkdown: string; modelName?: string },
  ): Promise<{ reply: CloudThreadReply; thread: CloudAnnotationThread }> {
    return this.requestJson("POST", `/api/v1/threads/${encodeURIComponent(threadId)}/replies`, payload);
  }

  patchThread(
    threadId: string,
    payload: { status?: CloudThreadStatus; question?: string; color?: string; needAi?: boolean },
  ): Promise<CloudAnnotationThread> {
    return this.requestJson("PATCH", `/api/v1/threads/${encodeURIComponent(threadId)}`, payload);
  }

  deleteThread(threadId: string): Promise<{ ok: boolean; id: string }> {
    return this.requestJson("DELETE", `/api/v1/threads/${encodeURIComponent(threadId)}`);
  }
}
