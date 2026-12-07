import type { ContentStage, MarkAnchor, Page, Taxonomy, VideoCueRef } from "../../src/model";

export type UserInfo = {
  id: number;
  email: string;
  displayName: string;
  createdAt?: number;
};

export type RatingFilter = 1 | 2 | 3 | 4 | 5 | "unrated";

export type SourceType = "web" | "video_transcript" | "podcast_transcript" | "markdown_doc";
export type ThreadStatus = "note" | "open" | "pending_review" | "resolved";

export type PageSummary = {
  pageId: string;
  title: string;
  url: string;
  categoryId: string;
  tags: string[];
  sourceType?: SourceType;
  docOrigin?: string;
  sourcePath?: string;
  favicon?: string;
  rating?: number;
  comment?: string;
  annotationCount?: number;
  videoMarkCount?: number;
  noteCount?: number;
  webNoteCount?: number;
  hasArticle?: boolean;
  contentStage?: ContentStage;
  openThreadCount?: number;
  pendingReviewThreadCount?: number;
  resolvedThreadCount?: number;
  totalThreadReplyCount?: number;
  webHighlightCount?: number;
  revision: number;
  syncSeq: number;
  createdAt: number;
  updatedAt: number;
};

export type FilterFacets = {
  categories: Record<string, number>;
  tags: Record<string, number>;
  ratings: Record<string, number>;
  sourceTypes?: Record<string, number>;
  docOrigins?: Record<string, number>;
  threadStatuses?: Record<string, number>;
};

export type PageListResponse = {
  pages: PageSummary[];
  total: number;
  limit: number;
  offset: number;
  facets?: FilterFacets;
};

export type PageDetailResponse = {
  pageId: string;
  title: string;
  url: string;
  categoryId: string;
  tags: string[];
  sourceType?: SourceType;
  docOrigin?: string;
  sourcePath?: string;
  contentSha256?: string;
  markdownBody?: string;
  contentStage?: ContentStage;
  data: Page;
  revision: number;
  syncSeq: number;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
};

export type ThreadReply = {
  id: string;
  threadId: string;
  parentReplyId: string | null;
  role: "user" | "assistant";
  bodyMarkdown: string;
  modelName: string;
  createdAt: number;
};

export type AnnotationThread = {
  id: string;
  pageId: string;
  pageTitle: string;
  pageUrl: string;
  pageSourceType: SourceType;
  pageSourcePath: string;
  annotationId: string;
  quoteText: string;
  headingContext: string;
  color: string;
  question: string;
  needAi: boolean;
  status: ThreadStatus;
  createdAt: number;
  updatedAt: number;
  replies: ThreadReply[];
};

export type ApiTokenItem = {
  id: string;
  name: string;
  tokenPrefix: string;
  createdAt: number;
  lastUsedAt: number | null;
  expiresAt: number | null;
};

export type PodcastPhase = "queued" | "fetching" | "asr" | "cleaning" | "saving" | "done" | "error";

export type PodcastJobStatus = {
  jobId: string;
  url: string;
  status: "queued" | "running" | "done" | "error";
  phase?: PodcastPhase;
  stage: string;
  provider: string;
  asrCuesCount?: number;
  cleanDoneChunks?: number;
  cleanTotalChunks?: number;
  cleanUsed?: boolean;
  alreadyExists?: boolean;
  createdAt?: number;
  updatedAt?: number;
  episode?: {
    eid: string;
    url: string;
    title: string;
    podcastName: string;
    platform?: string;
    audioUrl: string;
    durationSec: number;
    published: string;
    timelineCount?: number;
  };
  pageId?: string;
  error?: string;
};

export type PodcastConfigSummary = {
  hasDeepseekKey: boolean;
  asrProvider: string;
};

export type DocVersionSummary = {
  id: string;
  pageId: string;
  versionNo: number;
  parentVersionId: string;
  stage: string;
  stepLabel: string;
  instruction: string;
  contentSha256: string;
  charCount: number;
  annotationsCount: number;
  createdAt: number;
  isCurrent: boolean;
};

export type DocVersionDetail = DocVersionSummary & {
  markdownBody: string;
  annotationsSnapshot: {
    id: string;
    kind?: string;
    quote: string;
    heading?: string;
    color?: string;
    status?: string;
  }[];
};

export type DocVersionsResponse = {
  pageId: string;
  currentVersionId: string;
  versions: DocVersionSummary[];
};

export type DocCleanJob = {
  jobId: string;
  pageId: string;
  sourceVersionId: string;
  targetVersionId: string;
  status: "queued" | "running" | "done" | "error";
  phase: "queued" | "cleaning" | "migrating_marks" | "verifying" | "saving" | "done" | "error";
  stage: string;
  instruction: string;
  doneChunks: number;
  totalChunks: number;
  marksTotal: number;
  marksMatched: number;
  retryCount: number;
  warning: string;
  error: string;
  createdAt: number;
  updatedAt: number;
};

export type TaxonomyResponse = {
  data: Taxonomy | null;
  revision: number;
  updatedAt: number | null;
};

export type PublicShareAnnotation = {
  text: string;
  note: string;
  color: string;
  anchor?: MarkAnchor;
  imageUrl?: string;
};

export type PublicShareVideoMark = {
  kind: string;
  time: number;
  videoKey?: string;
  trackId?: string;
  from?: VideoCueRef;
  to?: VideoCueRef;
  text: string;
  note: string;
  color: string;
  imageUrl?: string;
};

export type PublicShareSnapshot = {
  ownerName: string;
  title: string;
  url: string;
  comment?: string;
  annotations: PublicShareAnnotation[];
  videoMarks: PublicShareVideoMark[];
  createdAt: number;
  expiresAt: number | null;
};

export type CreatedShareResponse = {
  id: string;
  token: string;
  sharePath: string;
  shareUrl: string;
  pageId: string;
  title: string;
  annotationCount: number;
  videoMarkCount: number;
  mediaCount: number;
  createdAt: number;
  expiresAt: number | null;
};

export type MyShareItem = {
  id: string;
  pageId: string;
  title: string;
  url: string;
  annotationCount: number;
  videoMarkCount: number;
  mediaCount: number;
  status: "active" | "revoked" | "expired";
  createdAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
};

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(path, {
    credentials: "include",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(body.error || `请求失败（HTTP ${resp.status}）`);
  }
  return body as T;
}

export const webApi = {
  me: () => apiJson<UserInfo>("/api/me"),
  login: (email: string, password: string) =>
    apiJson<{ expiresAt: number; user: UserInfo }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: email.trim(),
        password,
        client_type: "web",
        device_desc: navigator.userAgent.slice(0, 120),
      }),
    }),
  logout: () => apiJson<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  taxonomy: () => apiJson<TaxonomyResponse>("/api/taxonomy"),
  listPages: (params: {
    q?: string;
    categoryId?: string;
    tagId?: string;
    tagIds?: string[];
    ratings?: RatingFilter[];
    sourceType?: SourceType | "";
    docOrigin?: string;
    threadStatus?: ThreadStatus | "";
    limit?: number;
    offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.q?.trim()) qs.set("q", params.q.trim());
    if (params.categoryId) qs.set("category_id", params.categoryId);
    const activeTags = params.tagIds?.length ? params.tagIds : params.tagId ? [params.tagId] : [];
    if (activeTags.length === 1) qs.set("tag_id", activeTags[0]);
    if (activeTags.length > 0) qs.set("tag_ids", activeTags.join(","));
    if (params.ratings && params.ratings.length > 0) {
      qs.set("ratings", params.ratings.join(","));
    }
    if (params.sourceType) qs.set("source_type", params.sourceType);
    if (params.docOrigin) qs.set("doc_origin", params.docOrigin);
    if (params.threadStatus) qs.set("thread_status", params.threadStatus);
    qs.set("limit", String(params.limit ?? 30));
    qs.set("offset", String(params.offset ?? 0));
    return apiJson<PageListResponse>(`/api/pages?${qs.toString()}`);
  },
  getPage: (pageId: string) =>
    apiJson<PageDetailResponse>(`/api/pages/${encodeURIComponent(pageId)}`),
  listThreads: (params?: { status?: ThreadStatus | ""; pageId?: string; limit?: number; offset?: number }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.pageId) qs.set("page_id", params.pageId);
    if (params?.limit) qs.set("limit", String(params.limit));
    if (params?.offset) qs.set("offset", String(params.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiJson<{ threads: AnnotationThread[]; total: number; limit: number; offset: number }>(
      `/api/v1/threads${suffix}`,
    );
  },
  createThread: (payload: {
    pageId: string;
    annotationId?: string;
    quoteText: string;
    headingContext?: string;
    color?: string;
    question: string;
    needAi: boolean;
  }) =>
    apiJson<AnnotationThread>("/api/v1/threads", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  addThreadReply: (
    threadId: string,
    payload: {
      role: "user" | "assistant";
      bodyMarkdown: string;
      modelName?: string;
      parentReplyId?: string | null;
    },
  ) =>
    apiJson<{ reply: ThreadReply; thread: AnnotationThread }>(
      `/api/v1/threads/${encodeURIComponent(threadId)}/replies`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),
  patchThread: (
    threadId: string,
    payload: { status?: ThreadStatus; question?: string; color?: string; needAi?: boolean },
  ) =>
    apiJson<AnnotationThread>(`/api/v1/threads/${encodeURIComponent(threadId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteThread: (threadId: string) =>
    apiJson<{ ok: boolean; id: string }>(`/api/v1/threads/${encodeURIComponent(threadId)}`, {
      method: "DELETE",
    }),
  upsertMarkdownDoc: (payload: {
    source_path: string;
    title?: string;
    markdown_body: string;
    tags?: string[];
    category?: string;
    doc_origin?: string;
    force?: boolean;
  }) =>
    apiJson<{
      status: "created" | "updated" | "unchanged";
      pageId: string;
      sourcePath: string;
      contentSha256: string;
      revision: number;
    }>("/api/v1/docs/markdown", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  listTokens: () => apiJson<{ tokens: ApiTokenItem[] }>("/api/me/tokens"),
  createToken: (name: string, expiresInDays?: number | null) =>
    apiJson<ApiTokenItem & { token: string }>("/api/me/tokens", {
      method: "POST",
      body: JSON.stringify({ name, expiresInDays: expiresInDays ?? null }),
    }),
  revokeToken: (tokenId: string) =>
    apiJson<{ ok: boolean }>(`/api/me/tokens/${encodeURIComponent(tokenId)}`, {
      method: "DELETE",
    }),
  getPodcastConfig: () => apiJson<PodcastConfigSummary>("/api/v1/podcasts/config"),
  listPodcastJobs: () => apiJson<{ jobs: PodcastJobStatus[] }>("/api/v1/podcasts/jobs"),
  submitPodcastBatch: (payload: {
    urls: string[];
    category?: string;
    tags?: string[];
    asrProvider?: "auto" | "volcengine" | "dashscope" | "local";
    deepseekApiKey?: string;
    skipClean?: boolean;
    force?: boolean;
  }) =>
    apiJson<{ jobs: PodcastJobStatus[]; errors: { url: string; error: string }[] }>(
      "/api/v1/podcasts/batch",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),
  submitXiaoyuzhouPodcast: (payload: {
    url: string;
    category?: string;
    tags?: string[];
    asrProvider?: "auto" | "volcengine" | "dashscope" | "local";
    deepseekApiKey?: string;
    skipClean?: boolean;
  }) =>
    apiJson<PodcastJobStatus>("/api/v1/podcasts/xiaoyuzhou", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getPodcastJob: (jobId: string) =>
    apiJson<PodcastJobStatus>(`/api/v1/podcasts/jobs/${encodeURIComponent(jobId)}`),
  listDocVersions: (pageId: string) =>
    apiJson<DocVersionsResponse>(`/api/v1/docs/${encodeURIComponent(pageId)}/versions`),
  getDocVersion: (pageId: string, versionId: string) =>
    apiJson<DocVersionDetail>(
      `/api/v1/docs/${encodeURIComponent(pageId)}/versions/${encodeURIComponent(versionId)}`,
    ),
  activateDocVersion: (pageId: string, versionId: string) =>
    apiJson<DocVersionsResponse>(
      `/api/v1/docs/${encodeURIComponent(pageId)}/versions/${encodeURIComponent(versionId)}/activate`,
      { method: "POST" },
    ),
  startDocClean: (
    pageId: string,
    payload: { instruction?: string; baseVersionId?: string },
  ) =>
    apiJson<DocCleanJob>(`/api/v1/docs/${encodeURIComponent(pageId)}/clean`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  listDocCleanJobs: (pageId: string) =>
    apiJson<{ items: DocCleanJob[] }>(`/api/v1/docs/${encodeURIComponent(pageId)}/clean-jobs`),
  getDocCleanJob: (jobId: string) =>
    apiJson<DocCleanJob>(`/api/v1/docs/clean-jobs/${encodeURIComponent(jobId)}`),
  createShare: (payload: {
    pageId: string;
    annotationIds?: string[];
    videoMarkIds?: string[];
    includeComment?: boolean;
    expiresInDays?: number | null;
  }) =>
    apiJson<CreatedShareResponse>("/api/shares", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  listMyShares: () => apiJson<{ shares: MyShareItem[] }>("/api/me/shares"),
  revokeShare: (shareId: string) =>
    apiJson<{ ok: boolean; id: string }>(`/api/shares/${encodeURIComponent(shareId)}`, {
      method: "DELETE",
    }),
  getPublicShare: (token: string) =>
    apiJson<PublicShareSnapshot>(`/api/shares/${encodeURIComponent(token)}`),
};
