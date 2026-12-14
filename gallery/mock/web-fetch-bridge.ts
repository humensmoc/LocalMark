import { createInitialPages, createInitialTaxonomy, createInitialThreads } from "./fixtures";
import type { Page } from "../../src/model";
import type { AnnotationThread, PageDetailResponse, PageSummary } from "../../web/src/api";

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function installWebFetchMock() {
  const taxonomy = createInitialTaxonomy();
  const pages: Page[] = createInitialPages();
  const threads: AnnotationThread[] = createInitialThreads().map((t) => {
    const p = pages.find((x) => x.id === t.pageId);
    return {
      ...t,
      pageTitle: p?.title || "",
      pageUrl: p?.url || "",
      pageSourceType: (p?.sourceType as any) || "web",
      pageSourcePath: "",
    };
  });

  const shares = [
    {
      id: "share-1",
      token: "demo-share-token",
      pageId: "page-ai-context",
      pageTitle: pages[0].title,
      pageUrl: pages[0].url,
      annotationCount: pages[0].annotations.length,
      videoMarkCount: 0,
      includeComment: true,
      createdAt: Date.now() - 86400_000,
      expiresAt: null,
      revokedAt: null,
      viewCount: 12,
    },
  ];

  function toSummary(p: Page): PageSummary {
    const pThreads = threads.filter((t) => t.pageId === p.id);
    return {
      pageId: p.id,
      title: p.title,
      url: p.url,
      categoryId: p.categoryId || "",
      tags: p.tagIds || [],
      sourceType: (p.sourceType as any) || "web",
      favicon: p.favicon,
      rating: p.rating,
      comment: p.comment,
      annotationCount: p.annotations.length,
      videoMarkCount: p.videoMarks?.length || 0,
      noteCount: p.annotations.filter((a) => a.note?.trim()).length,
      webNoteCount: pThreads.filter((t) => t.status === "note").length,
      hasArticle: Boolean(p.article?.markdown),
      contentStage: p.contentStage,
      openThreadCount: pThreads.filter((t) => t.status === "open").length,
      pendingReviewThreadCount: pThreads.filter((t) => t.status === "pending_review").length,
      resolvedThreadCount: pThreads.filter((t) => t.status === "resolved").length,
      totalThreadReplyCount: pThreads.reduce((acc, t) => acc + t.replies.length, 0),
      webHighlightCount: pThreads.length,
      revision: 3,
      syncSeq: 12,
      createdAt: Date.parse(p.createdAt),
      updatedAt: Date.parse(p.updatedAt),
    };
  }

  function toDetail(p: Page): PageDetailResponse {
    return {
      pageId: p.id,
      title: p.title,
      url: p.url,
      categoryId: p.categoryId || "",
      tags: p.tagIds || [],
      sourceType: (p.sourceType as any) || "web",
      markdownBody: p.article?.markdown || "",
      contentStage: p.contentStage,
      data: p,
      revision: 3,
      syncSeq: 12,
      createdAt: Date.parse(p.createdAt),
      updatedAt: Date.parse(p.updatedAt),
      deletedAt: null,
    };
  }

  const nativeFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(rawUrl, location.origin);
    if (!url.pathname.startsWith("/api/")) {
      return nativeFetch(input, init);
    }

    const method = (init?.method || "GET").toUpperCase();
    const body = init?.body && typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    const path = url.pathname;

    if (path === "/api/me") {
      return jsonResponse({ id: 1, email: "demo@localmark.local", displayName: "Demo User" });
    }
    if (path === "/api/taxonomy") {
      return jsonResponse({ taxonomy, revision: 1 });
    }
    if (path === "/api/pages" && method === "GET") {
      const q = (url.searchParams.get("q") || "").trim().toLowerCase();
      const categoryId = url.searchParams.get("category_id") || "";
      const sourceType = url.searchParams.get("source_type") || "";
      const threadStatus = url.searchParams.get("thread_status") || "";

      const filtered = pages.filter((p) => {
        if (q && !`${p.title} ${p.comment || ""} ${p.tags.join(" ")}`.toLowerCase().includes(q)) return false;
        if (categoryId && p.categoryId !== categoryId) return false;
        if (sourceType && (p.sourceType || "web") !== sourceType) return false;
        if (threadStatus && !threads.some((t) => t.pageId === p.id && t.status === threadStatus)) return false;
        return true;
      });

      const categories: Record<string, number> = {};
      const tags: Record<string, number> = {};
      const ratings: Record<string, number> = {};
      const sourceTypes: Record<string, number> = {};
      for (const p of pages) {
        if (p.categoryId) categories[p.categoryId] = (categories[p.categoryId] || 0) + 1;
        for (const tid of p.tagIds || []) tags[tid] = (tags[tid] || 0) + 1;
        const rk = p.rating ? String(p.rating) : "unrated";
        ratings[rk] = (ratings[rk] || 0) + 1;
        const st = p.sourceType || "web";
        sourceTypes[st] = (sourceTypes[st] || 0) + 1;
      }

      return jsonResponse({
        pages: filtered.map(toSummary),
        total: filtered.length,
        limit: 30,
        offset: 0,
        facets: { categories, tags, ratings, sourceTypes },
      });
    }

    const pageMatch = path.match(/^\/api\/pages\/([^/]+)$/);
    if (pageMatch && method === "GET") {
      const id = decodeURIComponent(pageMatch[1]);
      const p = pages.find((x) => x.id === id) || pages[0];
      return jsonResponse(toDetail(p));
    }

    if (path === "/api/v1/threads" && method === "GET") {
      const pageId = url.searchParams.get("page_id") || "";
      const status = url.searchParams.get("status") || "";
      const list = threads.filter(
        (t) => (!pageId || t.pageId === pageId) && (!status || t.status === status),
      );
      return jsonResponse({ threads: list, total: list.length, limit: 50, offset: 0 });
    }

    if (path === "/api/v1/threads" && method === "POST" && body) {
      const p = pages.find((x) => x.id === body.pageId) || pages[0];
      const now = Date.now();
      const created: AnnotationThread = {
        id: `thread-${now}`,
        pageId: p.id,
        pageTitle: p.title,
        pageUrl: p.url,
        pageSourceType: (p.sourceType as any) || "web",
        pageSourcePath: "",
        annotationId: body.annotationId || "",
        quoteText: body.quoteText || "",
        headingContext: body.headingContext || "",
        color: body.color || "amber",
        question: body.question || "",
        needAi: Boolean(body.needAi),
        status: body.needAi ? "open" : "note",
        createdAt: now,
        updatedAt: now,
        replies: [],
      };
      threads.unshift(created);
      return jsonResponse(created, 201);
    }

    const threadReplyMatch = path.match(/^\/api\/v1\/threads\/([^/]+)\/replies$/);
    if (threadReplyMatch && method === "POST" && body) {
      const tid = decodeURIComponent(threadReplyMatch[1]);
      const t = threads.find((x) => x.id === tid);
      if (!t) return jsonResponse({ detail: "Not found" }, 404);
      const reply = {
        id: `reply-${Date.now()}`,
        threadId: t.id,
        parentReplyId: body.parentReplyId || null,
        role: body.role || "user",
        bodyMarkdown: body.bodyMarkdown || "",
        modelName: body.role === "assistant" ? "deepseek-chat" : "",
        createdAt: Date.now(),
      };
      t.replies.push(reply);
      if (body.role === "user") t.status = "open";
      t.updatedAt = Date.now();
      return jsonResponse({ reply, thread: t });
    }

    const threadMatch = path.match(/^\/api\/v1\/threads\/([^/]+)$/);
    if (threadMatch && method === "PATCH" && body) {
      const tid = decodeURIComponent(threadMatch[1]);
      const t = threads.find((x) => x.id === tid);
      if (!t) return jsonResponse({ detail: "Not found" }, 404);
      if (body.status) t.status = body.status;
      if (typeof body.question === "string") t.question = body.question;
      if (typeof body.color === "string") t.color = body.color;
      if (typeof body.needAi === "boolean") t.needAi = body.needAi;
      t.updatedAt = Date.now();
      return jsonResponse(t);
    }
    if (threadMatch && method === "DELETE") {
      const tid = decodeURIComponent(threadMatch[1]);
      const idx = threads.findIndex((x) => x.id === tid);
      if (idx >= 0) threads.splice(idx, 1);
      return jsonResponse({ ok: true, id: tid });
    }

    const docVersionsMatch = path.match(/^\/api\/v1\/docs\/([^/]+)\/versions$/);
    if (docVersionsMatch) {
      const pid = decodeURIComponent(docVersionsMatch[1]);
      const p = pages.find((x) => x.id === pid) || pages[0];
      return jsonResponse({
        pageId: p.id,
        activeVersionId: "ver-2",
        versions: [
          {
            id: "ver-2",
            pageId: p.id,
            versionNo: 2,
            stage: "cleaned",
            source: "ai_clean",
            instruction: "精炼结构并保留关键引文",
            modelName: "deepseek-chat",
            charCount: p.article?.markdown.length || 0,
            isActive: true,
            createdAt: Date.now() - 3600_000,
          },
          {
            id: "ver-1",
            pageId: p.id,
            versionNo: 1,
            stage: "original",
            source: "capture",
            instruction: "",
            modelName: "",
            charCount: p.article?.markdown.length || 0,
            isActive: false,
            createdAt: Date.now() - 86400_000,
          },
        ],
      });
    }

    if (path.match(/^\/api\/v1\/docs\/[^/]+\/clean-jobs$/)) {
      return jsonResponse({ items: [] });
    }

    if (path === "/api/me/shares") {
      return jsonResponse({ shares });
    }

    if (path === "/api/shares" && method === "POST") {
      return jsonResponse({
        id: "share-new",
        token: "demo-share-token",
        url: `${location.origin}/s/demo-share-token`,
        expiresAt: null,
      });
    }

    const publicShareMatch = path.match(/^\/api\/shares\/([^/]+)$/);
    if (publicShareMatch && method === "GET") {
      const p = pages[0];
      return jsonResponse({
        token: decodeURIComponent(publicShareMatch[1]),
        title: p.title,
        url: p.url,
        category: p.category,
        tags: p.tags,
        comment: p.comment,
        authorDisplayName: "Demo User",
        createdAt: Date.now() - 86400_000,
        expiresAt: null,
        annotations: p.annotations,
        videoMarks: [],
      });
    }

    if (path === "/api/me/tokens") {
      return jsonResponse({
        tokens: [
          {
            id: "tok-1",
            name: "Obsidian Sync CLI",
            tokenPrefix: "lm_live_9a2f",
            createdAt: Date.now() - 86400_000 * 7,
            lastUsedAt: Date.now() - 600_000,
            expiresAt: null,
          },
        ],
      });
    }

    if (path === "/api/v1/podcasts/config") {
      return jsonResponse({
        asrProviders: [{ id: "auto", label: "自动选择", available: true }],
        deepseekConfigured: true,
        defaultAsrProvider: "auto",
      });
    }

    if (path === "/api/v1/podcasts/jobs") {
      return jsonResponse({ jobs: [] });
    }

    return jsonResponse({ ok: true });
  };
}
