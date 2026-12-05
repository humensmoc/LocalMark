import type { MarkAnchor, Page, Taxonomy, VideoCueRef } from "../../src/model";

export type UserInfo = {
  id: number;
  email: string;
  displayName: string;
  createdAt?: number;
};

export type RatingFilter = 1 | 2 | 3 | 4 | 5 | "unrated";

export type PageSummary = {
  pageId: string;
  title: string;
  url: string;
  categoryId: string;
  tags: string[];
  favicon?: string;
  rating?: number;
  comment?: string;
  annotationCount?: number;
  videoMarkCount?: number;
  noteCount?: number;
  hasArticle?: boolean;
  revision: number;
  syncSeq: number;
  createdAt: number;
  updatedAt: number;
};

export type FilterFacets = {
  categories: Record<string, number>;
  tags: Record<string, number>;
  ratings: Record<string, number>;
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
  data: Page;
  revision: number;
  syncSeq: number;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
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
    qs.set("limit", String(params.limit ?? 30));
    qs.set("offset", String(params.offset ?? 0));
    return apiJson<PageListResponse>(`/api/pages?${qs.toString()}`);
  },
  getPage: (pageId: string) =>
    apiJson<PageDetailResponse>(`/api/pages/${encodeURIComponent(pageId)}`),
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
