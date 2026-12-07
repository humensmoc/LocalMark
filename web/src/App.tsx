import React, { useEffect, useMemo, useRef, useState } from "react";
import { colorInfo, formatThreadStatsBadge, inferPageContentStage, type Color, type ContentStage, type Page, type Taxonomy } from "../../src/model";
import { StageChevron } from "../../src/StageChevron";
import { MediaBadge } from "../../src/MediaBadge";
import {
  webApi,
  type AnnotationThread,
  type ApiTokenItem,
  type CreatedShareResponse,
  type FilterFacets,
  type MyShareItem,
  type PageDetailResponse,
  type PageSummary,
  type PodcastConfigSummary,
  type PodcastJobStatus,
  type PodcastPhase,
  type RatingFilter,
  type SourceType,
  type ThreadStatus,
  type UserInfo,
} from "./api";
import { SharePublicView } from "./SharePublicView";
import { ArticleMarkdown } from "./ArticleMarkdown";
import { DocumentReader } from "./DocumentReader";

declare const __LOCALMARK_VERSION__: string;
const WEB_VERSION = typeof __LOCALMARK_VERSION__ === "string" ? __LOCALMARK_VERSION__ : "dev";

function formatHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function formatDate(ts: number | string): string {
  const d = typeof ts === "number" ? new Date(ts * 1000) : new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function mediaUrl(imagePath?: string): string | null {
  if (!imagePath || !imagePath.startsWith("media/")) return null;
  return `/api/${imagePath}`;
}

function safeColorHex(raw?: Color | string): string {
  try {
    return colorInfo((raw || "yellow") as Color).hex;
  } catch {
    return "#ffe68b";
  }
}

type WebTheme = "light" | "dark";

function detectInitialTheme(): WebTheme {
  try {
    const saved = window.localStorage.getItem("localmark-web-theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {}
  return "dark";
}

function RatingDotsView({ rating }: { rating?: number }) {
  const filled = typeof rating === "number" ? Math.max(0, Math.min(5, Math.round(rating))) : 0;
  return (
    <span className="lm-rating-dots" aria-label={filled ? `评分 ${filled}/5` : "未评分"}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className={`lm-rating-dot${i <= filled ? " filled" : ""}`} />
      ))}
    </span>
  );
}

function SiteBadge({ url, favicon, backdrop = false }: { url: string; favicon?: string; backdrop?: boolean }) {
  const [failed, setFailed] = useState(false);
  const host = formatHost(url);
  const letter = (host[0] || "W").toUpperCase();
  if (backdrop) {
    return (
      <span className="lm-site-backdrop" aria-hidden="true">
        {favicon && !failed ? (
          <img
            src={favicon}
            alt=""
            loading="lazy"
            onError={() => setFailed(true)}
          />
        ) : (
          <span className="lm-site-monogram">{letter}</span>
        )}
      </span>
    );
  }
  return (
    <span className="lm-site-icon-wrap" aria-hidden="true">
      {favicon && !failed ? (
        <img
          className="lm-site-icon"
          src={favicon}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="lm-site-monogram">{letter}</span>
      )}
    </span>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      className={`lm-chevron${open ? " open" : ""}`}
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M6 3.5 10.5 8 6 12.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const RATING_STEPS: readonly RatingFilter[] = [1, 2, 3, 4, 5];

export function App() {
  const [theme, setTheme] = useState<WebTheme>(detectInitialTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem("localmark-web-theme", theme);
    } catch {}
  }, [theme]);
  const toggleTheme = () => setTheme((t) => (t === "dark" ? "light" : "dark"));
  const themeLabel = theme === "dark" ? "浅色模式" : "深色模式";

  const publicShareMatch = /^\/share\/([^/]+)$/.exec(window.location.pathname);
  if (publicShareMatch) {
    return <SharePublicView token={decodeURIComponent(publicShareMatch[1])} />;
  }

  const [user, setUser] = useState<UserInfo | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [authBusy, setAuthBusy] = useState(false);

  const [taxonomy, setTaxonomy] = useState<Taxonomy | null>(null);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [selectedRatings, setSelectedRatings] = useState<RatingFilter[]>([]);
  const [sourceFilter, setSourceFilter] = useState<
    "" | "web" | "video_transcript" | "podcast_transcript" | "markdown_doc" | "markdown_ai" | "markdown_handwritten"
  >("");
  const [threadStatusFilter, setThreadStatusFilter] = useState<"" | ThreadStatus>("");
  const [facets, setFacets] = useState<FilterFacets | undefined>(undefined);

  // Collapsible states inside FAB search & filter drawer (show categories & multi-select tags by default)
  const [searchCollapsed, setSearchCollapsed] = useState(false);
  const [catCollapsed, setCatCollapsed] = useState(false);
  const [ratingCollapsed, setRatingCollapsed] = useState(true);
  const [tagCollapsed, setTagCollapsed] = useState(false);

  const [pages, setPages] = useState<PageSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState("");

  const initialDocMatch = /^\/doc\/([^/]+)$/.exec(window.location.pathname);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialDocMatch ? decodeURIComponent(initialDocMatch[1]) : null,
  );
  const [detail, setDetail] = useState<Page | null>(null);
  const [detailMeta, setDetailMeta] = useState<PageDetailResponse | null>(null);
  const [forceReaderMode, setForceReaderMode] = useState<boolean>(Boolean(initialDocMatch));
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [copiedArticleNotice, setCopiedArticleNotice] = useState("");
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  // Floating Action Ball (FAB) state: "closed" | "menu" | "highlights" | "filters"
  const [fabView, setFabView] = useState<"closed" | "menu" | "highlights" | "filters">("closed");
  const fabRef = useRef<HTMLDivElement>(null);

  // Share creation state
  const [shareMode, setShareMode] = useState(false);
  const [pickedAnnIds, setPickedAnnIds] = useState<Set<string>>(new Set());
  const [pickedVmIds, setPickedVmIds] = useState<Set<string>>(new Set());
  const [shareComment, setShareComment] = useState(false);
  const [shareExpireDays, setShareExpireDays] = useState<string>("");
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState("");
  const [createdShare, setCreatedShare] = useState<CreatedShareResponse | null>(null);
  const [copiedNotice, setCopiedNotice] = useState("");

  // My shares manager state
  const [showMyShares, setShowMyShares] = useState(false);
  const [myShares, setMyShares] = useState<MyShareItem[]>([]);
  const [loadingShares, setLoadingShares] = useState(false);
  const [sharesError, setSharesError] = useState("");

  // Podcast import & API Token modals
  const [showPodcastModal, setShowPodcastModal] = useState(false);
  const [podcastUrlsText, setPodcastUrlsText] = useState("");
  const [podcastDeepseekKey, setPodcastDeepseekKey] = useState("");
  const [showCustomKeyInput, setShowCustomKeyInput] = useState(false);
  const [podcastConfig, setPodcastConfig] = useState<PodcastConfigSummary | null>(null);
  const [podcastBusy, setPodcastBusy] = useState(false);
  const [podcastError, setPodcastError] = useState("");
  const [podcastBatchErrors, setPodcastBatchErrors] = useState<{ url: string; error: string }[]>([]);
  const [podcastJobs, setPodcastJobs] = useState<PodcastJobStatus[]>([]);
  const [podcastLogFilter, setPodcastLogFilter] = useState<"all" | "active" | "done" | "error">("all");

  const [showTokensModal, setShowTokensModal] = useState(false);
  const [apiTokens, setApiTokens] = useState<ApiTokenItem[]>([]);
  const [newTokenName, setNewTokenName] = useState("Mac Vault & Agent");
  const [createdToken, setCreatedToken] = useState("");
  const [tokensBusy, setTokensBusy] = useState(false);
  const [tokensError, setTokensError] = useState("");

  // Manual Markdown upload page state
  const [showUploadMdModal, setShowUploadMdModal] = useState(false);
  const [uploadMdTitle, setUploadMdTitle] = useState("");
  const [uploadMdBody, setUploadMdBody] = useState("");
  const [uploadMdOrigin, setUploadMdOrigin] = useState<"ai_generated" | "handwritten">("handwritten");
  const [uploadMdCategory, setUploadMdCategory] = useState("未分类");
  const [uploadMdTags, setUploadMdTags] = useState("");
  const [uploadMdDragging, setUploadMdDragging] = useState(false);
  const [uploadMdBusy, setUploadMdBusy] = useState(false);
  const [uploadMdError, setUploadMdError] = useState("");
  const [uploadMdResults, setUploadMdResults] = useState<
    Array<{ title: string; pageId: string; status: string; sourcePath: string }>
  >([]);
  const uploadMdInputRef = useRef<HTMLInputElement | null>(null);

  // Threads for non-reader web detail view (pages without article snapshot)
  const [detailThreads, setDetailThreads] = useState<AnnotationThread[]>([]);
  const [detailFollowUps, setDetailFollowUps] = useState<Record<string, string>>({});
  const [detailThreadBusyId, setDetailThreadBusyId] = useState<string | null>(null);

  useEffect(() => {
    void webApi
      .me()
      .then((u) => setUser(u))
      .catch(() => setUser(null))
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), 250);
    return () => clearTimeout(t);
  }, [query]);

  // Close FAB menu when clicking outside
  useEffect(() => {
    if (fabView === "closed") return;
    function onDocClick(e: MouseEvent) {
      if (fabRef.current && !fabRef.current.contains(e.target as Node)) {
        setFabView("closed");
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [fabView]);

  useEffect(() => {
    if (!user) return;
    void webApi
      .taxonomy()
      .then((res) => setTaxonomy(res.data))
      .catch(() => {});
  }, [user]);

  const resolvedSourceParams = useMemo((): {
    sourceType?: SourceType | "";
    docOrigin?: string;
  } => {
    if (sourceFilter === "markdown_ai") {
      return { sourceType: "markdown_doc", docOrigin: "ai_generated" };
    }
    if (sourceFilter === "markdown_handwritten") {
      return { sourceType: "markdown_doc", docOrigin: "handwritten" };
    }
    if (sourceFilter) {
      return { sourceType: sourceFilter };
    }
    return {};
  }, [sourceFilter]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoadingList(true);
    setListError("");
    void webApi
      .listPages({
        q: debouncedQuery,
        categoryId,
        tagIds: selectedTagIds,
        ratings: selectedRatings,
        sourceType: resolvedSourceParams.sourceType,
        docOrigin: resolvedSourceParams.docOrigin,
        threadStatus: threadStatusFilter,
        limit: 30,
        offset: 0,
      })
      .then((res) => {
        if (!active) return;
        setPages(res.pages);
        setTotal(res.total);
        if (res.facets) setFacets(res.facets);
      })
      .catch((e) => {
        if (active) setListError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (active) setLoadingList(false);
      });
    return () => {
      active = false;
    };
  }, [user, debouncedQuery, categoryId, selectedTagIds, selectedRatings, resolvedSourceParams, threadStatusFilter]);

  useEffect(() => {
    if (!user || !selectedId) {
      setDetail(null);
      setDetailMeta(null);
      setDetailThreads([]);
      setForceReaderMode(false);
      setDetailError("");
      setFabView("closed");
      return;
    }
    let active = true;
    setLoadingDetail(true);
    setDetailError("");
    setFabView("closed");
    void Promise.all([
      webApi.getPage(selectedId),
      webApi.listThreads({ pageId: selectedId, limit: 200 }).catch(() => ({ threads: [] as AnnotationThread[] })),
    ])
      .then(([res, thRes]) => {
        if (active) {
          setDetail(res.data);
          setDetailMeta(res);
          setDetailThreads(thRes.threads || []);
          setCopiedArticleNotice("");
          setShareMode(false);
          setCreatedShare(null);
          setShareError("");
          setCopiedNotice("");
          setPickedAnnIds(new Set(res.data.annotations.map((m) => m.id)));
          setPickedVmIds(new Set((res.data.videoMarks ?? []).map((vm) => vm.id)));
          setShareComment(Boolean(res.data.comment));
        }
      })
      .catch((e) => {
        if (active) setDetailError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (active) setLoadingDetail(false);
      });
    return () => {
      active = false;
    };
  }, [user, selectedId]);

  const categoryNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of taxonomy?.categories ?? []) map.set(c.id, c.name);
    return map;
  }, [taxonomy]);

  const tagNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of taxonomy?.tags ?? []) map.set(t.id, t.name);
    return map;
  }, [taxonomy]);

  // Sorted categories by count descending
  const sortedCategories = useMemo(() => {
    const list = (taxonomy?.categories ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      count: facets?.categories?.[c.id],
    }));
    const filtered = facets
      ? list.filter((c) => (c.count ?? 0) > 0 || c.id === categoryId)
      : list;
    return filtered.sort((a, b) => (b.count ?? 0) - (a.count ?? 0));
  }, [taxonomy, facets, categoryId]);

  // Sorted tags: selected tags first, then by count descending (matching TagFilters multi-select AND logic)
  const sortedTags = useMemo(() => {
    const list = (taxonomy?.tags ?? []).map((t) => ({
      id: t.id,
      name: t.name,
      count: facets?.tags?.[t.id],
    }));
    const filtered = facets
      ? list.filter((t) => (t.count ?? 0) > 0 || selectedTagIds.includes(t.id))
      : list;
    return filtered.sort((a, b) => {
      const aSel = selectedTagIds.includes(a.id) ? 1 : 0;
      const bSel = selectedTagIds.includes(b.id) ? 1 : 0;
      if (aSel !== bSel) return bSel - aSel;
      return (b.count ?? 0) - (a.count ?? 0);
    });
  }, [taxonomy, facets, selectedTagIds]);

  const activeFilterCount =
    Number(Boolean(categoryId)) +
    selectedTagIds.length +
    selectedRatings.length +
    Number(Boolean(sourceFilter)) +
    Number(Boolean(threadStatusFilter));

  function toggleTag(tid: string) {
    setSelectedTagIds((prev) =>
      prev.includes(tid) ? prev.filter((x) => x !== tid) : [...prev, tid],
    );
  }

  function toggleRating(r: RatingFilter) {
    setSelectedRatings((prev) =>
      prev.includes(r) ? prev.filter((x) => x !== r) : [...prev, r],
    );
  }

  function clearAllFilters() {
    setCategoryId("");
    setSelectedTagIds([]);
    setSelectedRatings([]);
    setSourceFilter("");
    setThreadStatusFilter("");
  }

  function openDocument(pageId: string, fullscreenReader = false) {
    setSelectedId(pageId);
    setForceReaderMode(fullscreenReader);
    if (window.location.pathname !== `/doc/${pageId}`) {
      window.history.replaceState(null, "", `/doc/${pageId}`);
    }
  }

  function closeDocument() {
    setSelectedId(null);
    setForceReaderMode(false);
    if (window.location.pathname.startsWith("/doc/")) {
      window.history.replaceState(null, "", "/");
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError("");
    try {
      const res = await webApi.login(email, password);
      setUser(res.user);
      setPassword("");
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    setFabView("closed");
    await webApi.logout().catch(() => {});
    setUser(null);
    setPages([]);
    setDetail(null);
    setSelectedId(null);
    setShowMyShares(false);
  }

  async function loadMore() {
    if (loadingList || pages.length >= total) return;
    setLoadingList(true);
    try {
      const res = await webApi.listPages({
        q: debouncedQuery,
        categoryId,
        tagIds: selectedTagIds,
        ratings: selectedRatings,
        sourceType: resolvedSourceParams.sourceType,
        docOrigin: resolvedSourceParams.docOrigin,
        threadStatus: threadStatusFilter,
        limit: 30,
        offset: pages.length,
      });
      setPages((prev) => [...prev, ...res.pages]);
      setTotal(res.total);
    } catch (e) {
      setListError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingList(false);
    }
  }

  async function openMyShares() {
    setFabView("closed");
    setShowPodcastModal(false);
    setShowTokensModal(false);
    setShowMyShares(true);
    setSelectedId(null);
    setLoadingShares(true);
    setSharesError("");
    try {
      const res = await webApi.listMyShares();
      setMyShares(res.shares);
    } catch (e) {
      setSharesError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingShares(false);
    }
  }

  async function handleRevokeShare(shareId: string) {
    try {
      await webApi.revokeShare(shareId);
      setMyShares((prev) =>
        prev.map((s) => (s.id === shareId ? { ...s, status: "revoked" } : s)),
      );
    } catch (e) {
      setSharesError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleCreateShare() {
    if (!detail) return;
    setShareBusy(true);
    setShareError("");
    setCopiedNotice("");
    try {
      const res = await webApi.createShare({
        pageId: detail.id,
        annotationIds: [...pickedAnnIds],
        videoMarkIds: [...pickedVmIds],
        includeComment: shareComment,
        expiresInDays: shareExpireDays ? Number(shareExpireDays) : null,
      });
      setCreatedShare(res);
      try {
        await navigator.clipboard.writeText(res.shareUrl);
        setCopiedNotice("分享链接已复制到剪贴板");
      } catch {
        setCopiedNotice("分享链接已生成，请点击下方复制");
      }
    } catch (e) {
      setShareError(e instanceof Error ? e.message : String(e));
    } finally {
      setShareBusy(false);
    }
  }

  function toggleSet(setter: React.Dispatch<React.SetStateAction<Set<string>>>, id: string) {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function jumpToMark(markId: string, fallbackText?: string) {
    let target = document.getElementById(`lm-mark-${markId}`);
    if (!target && fallbackText) {
      const needle = fallbackText.replace(/\s+/g, " ").trim().slice(0, 24).toLowerCase();
      if (needle) {
        const marks = document.querySelectorAll<HTMLElement>(".article-highlight, .article-callout, .mark-card");
        for (const el of marks) {
          const content = (el.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
          if (content.includes(needle)) {
            target = el;
            break;
          }
        }
      }
    }
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.classList.remove("lm-jump-flash");
      void target.offsetWidth;
      target.classList.add("lm-jump-flash");
      setTimeout(() => target?.classList.remove("lm-jump-flash"), 1600);
    }
  }

  function copyArticleMarkdown() {
    if (!detail?.article) return;
    const md = `# ${detail.title}\n\n来源：${detail.url}\n\n${detail.article.markdown}\n`;
    void navigator.clipboard
      .writeText(md)
      .then(() => {
        setCopiedArticleNotice("已复制");
        setTimeout(() => setCopiedArticleNotice(""), 2000);
      })
      .catch(() => setCopiedArticleNotice("复制失败"));
  }

  // Reusable Floating Action Ball rendered across list, detail, and my-shares views
  async function openTokensModal() {
    setFabView("closed");
    setShowMyShares(false);
    setShowPodcastModal(false);
    setShowTokensModal(true);
    setTokensBusy(true);
    setTokensError("");
    setCreatedToken("");
    try {
      const res = await webApi.listTokens();
      setApiTokens(res.tokens);
    } catch (e) {
      setTokensError(e instanceof Error ? e.message : String(e));
    } finally {
      setTokensBusy(false);
    }
  }

  async function handleCreateToken(e: React.FormEvent) {
    e.preventDefault();
    if (tokensBusy) return;
    setTokensBusy(true);
    setTokensError("");
    try {
      const created = await webApi.createToken(newTokenName.trim() || "Personal API Token");
      setCreatedToken(created.token);
      const res = await webApi.listTokens();
      setApiTokens(res.tokens);
    } catch (err) {
      setTokensError(err instanceof Error ? err.message : String(err));
    } finally {
      setTokensBusy(false);
    }
  }

  async function handleRevokeToken(tokenId: string) {
    try {
      await webApi.revokeToken(tokenId);
      setApiTokens((prev) => prev.filter((t) => t.id !== tokenId));
    } catch (err) {
      setTokensError(err instanceof Error ? err.message : String(err));
    }
  }

  const refreshPodcastJobs = async () => {
    try {
      const res = await webApi.listPodcastJobs();
      setPodcastJobs(res.jobs);
    } catch {}
  };

  useEffect(() => {
    if (!showPodcastModal || !user) return;
    void webApi.getPodcastConfig().then(setPodcastConfig).catch(() => {});
    void refreshPodcastJobs();
    const timer = window.setInterval(() => {
      void refreshPodcastJobs();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [showPodcastModal, user]);

  function parseSimpleMarkdownMeta(filename: string, raw: string): {
    title: string;
    tags: string[];
    category: string;
  } {
    let title = "";
    let category = "";
    const tags: string[] = [];
    const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
    if (fmMatch) {
      const fm = fmMatch[1];
      const tMatch = /^title:\s*(.+)$/m.exec(fm);
      if (tMatch) title = tMatch[1].trim().replace(/^["']|["']$/g, "");
      const cMatch = /^category:\s*(.+)$/m.exec(fm);
      if (cMatch) category = cMatch[1].trim().replace(/^["']|["']$/g, "");
      const inlineTags = /^tags:\s*\[([^\]]*)\]/m.exec(fm);
      if (inlineTags) {
        for (const t of inlineTags[1].split(",")) {
          const clean = t.trim().replace(/^["'#]|["']$/g, "");
          if (clean) tags.push(clean);
        }
      }
    }
    if (!title) {
      const h1 = /^#\s+(.+)$/m.exec(raw);
      if (h1) title = h1[1].trim();
    }
    if (!title) {
      title = filename.replace(/\.md$/i, "").trim() || "未命名文档";
    }
    return { title, tags, category };
  }

  async function uploadMarkdownFiles(files: FileList | File[]) {
    const list = Array.from(files).filter((f) => f.size > 0);
    if (!list.length || uploadMdBusy) return;
    setUploadMdBusy(true);
    setUploadMdError("");
    const extraTags = uploadMdTags
      .split(/[,，\s]+/)
      .map((s) => s.trim().replace(/^#/, ""))
      .filter(Boolean);
    const out: Array<{ title: string; pageId: string; status: string; sourcePath: string }> = [];
    try {
      for (const file of list) {
        const text = await file.text();
        if (!text.trim()) continue;
        const parsed = parseSimpleMarkdownMeta(file.name, text);
        const safeName = file.name.endsWith(".md") ? file.name : `${file.name}.md`;
        const prefix = uploadMdOrigin === "ai_generated" ? "_AI生成/手动上传" : "手动上传";
        const res = await webApi.upsertMarkdownDoc({
          source_path: `${prefix}/${safeName}`,
          title: parsed.title,
          markdown_body: text,
          category: parsed.category || uploadMdCategory || "未分类",
          tags: [...new Set([...parsed.tags, ...extraTags])],
          doc_origin: uploadMdOrigin,
          force: true,
        });
        out.push({
          title: parsed.title,
          pageId: res.pageId,
          status: res.status,
          sourcePath: res.sourcePath,
        });
      }
      if (out.length) {
        setUploadMdResults((prev) => [...out, ...prev]);
      }
    } catch (err) {
      setUploadMdError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploadMdBusy(false);
    }
  }

  async function handleSubmitPastedMarkdown(e: React.FormEvent) {
    e.preventDefault();
    if (!uploadMdBody.trim() || uploadMdBusy) return;
    setUploadMdBusy(true);
    setUploadMdError("");
    try {
      const parsed = parseSimpleMarkdownMeta(uploadMdTitle || "未命名文档.md", uploadMdBody);
      const finalTitle = uploadMdTitle.trim() || parsed.title;
      const safeFile = finalTitle.replace(/[\\/:*?"<>|]+/g, "_").slice(0, 80) || "未命名文档";
      const prefix = uploadMdOrigin === "ai_generated" ? "_AI生成/手动上传" : "手动上传";
      const extraTags = uploadMdTags
        .split(/[,，\s]+/)
        .map((s) => s.trim().replace(/^#/, ""))
        .filter(Boolean);
      const res = await webApi.upsertMarkdownDoc({
        source_path: `${prefix}/${safeFile}.md`,
        title: finalTitle,
        markdown_body: uploadMdBody,
        category: parsed.category || uploadMdCategory || "未分类",
        tags: [...new Set([...parsed.tags, ...extraTags])],
        doc_origin: uploadMdOrigin,
        force: true,
      });
      setUploadMdResults((prev) => [
        { title: finalTitle, pageId: res.pageId, status: res.status, sourcePath: res.sourcePath },
        ...prev,
      ]);
      setUploadMdTitle("");
      setUploadMdBody("");
    } catch (err) {
      setUploadMdError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploadMdBusy(false);
    }
  }

  async function handleDetailPromoteMark(
    pageId: string,
    mark: { id: string; text: string; note: string; color: string; headingContext?: string },
  ) {
    if (detailThreadBusyId) return;
    setDetailThreadBusyId(mark.id);
    try {
      const created = await webApi.createThread({
        pageId,
        annotationId: mark.id,
        quoteText: mark.text.slice(0, 4000),
        headingContext: mark.headingContext || "网页摘录",
        color: mark.color || "yellow",
        question: mark.note.trim(),
        needAi: true,
      });
      setDetailThreads((prev) => [created, ...prev.filter((t) => t.id !== created.id)]);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "提交待处理失败");
    } finally {
      setDetailThreadBusyId(null);
    }
  }

  async function handleDetailFollowUp(threadId: string) {
    const text = (detailFollowUps[threadId] || "").trim();
    if (!text || detailThreadBusyId) return;
    setDetailThreadBusyId(threadId);
    try {
      const res = await webApi.addThreadReply(threadId, { role: "user", bodyMarkdown: text });
      setDetailThreads((prev) => prev.map((t) => (t.id === threadId ? res.thread : t)));
      setDetailFollowUps((prev) => ({ ...prev, [threadId]: "" }));
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "发送追问失败");
    } finally {
      setDetailThreadBusyId(null);
    }
  }

  async function handleDetailPatchThread(threadId: string, status: ThreadStatus) {
    if (detailThreadBusyId) return;
    setDetailThreadBusyId(threadId);
    try {
      const updated = await webApi.patchThread(threadId, { status });
      setDetailThreads((prev) => prev.map((t) => (t.id === threadId ? updated : t)));
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "更新状态失败");
    } finally {
      setDetailThreadBusyId(null);
    }
  }

  async function handleSubmitPodcast(e: React.FormEvent) {
    e.preventDefault();
    const urls = podcastUrlsText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (urls.length === 0 || podcastBusy) return;
    setPodcastBusy(true);
    setPodcastError("");
    setPodcastBatchErrors([]);
    try {
      const res = await webApi.submitPodcastBatch({
        urls,
        ...(podcastDeepseekKey.trim() ? { deepseekApiKey: podcastDeepseekKey.trim() } : {}),
      });
      if (res.errors?.length) {
        setPodcastBatchErrors(res.errors);
      }
      if (res.jobs?.length) {
        setPodcastUrlsText("");
      }
      await refreshPodcastJobs();
    } catch (err) {
      setPodcastError(err instanceof Error ? err.message : String(err));
    } finally {
      setPodcastBusy(false);
    }
  }

  function renderFab() {
    const totalMarks = detail ? detail.annotations.length + (detail.videoMarks?.length ?? 0) : 0;
    const inDetail = Boolean(selectedId && detail);
    const inHome = !inDetail && !showMyShares;
    const totalActiveCriteria = activeFilterCount + (query.trim() ? 1 : 0);

    return (
      <div className="fab-root" ref={fabRef}>
        {fabView === "filters" && inHome && (
          <div className="fab-drawer fab-filter-drawer" role="dialog" aria-label="搜索与筛选">
            <div className="fab-drawer-head">
              <button
                type="button"
                className="fab-back-btn"
                onClick={() => setFabView("menu")}
              >
                ← 返回
              </button>
              <span className="fab-drawer-title">搜索与筛选</span>
              <div className="fab-drawer-head-right">
                {totalActiveCriteria > 0 && (
                  <button
                    type="button"
                    className="lm-text-action"
                    onClick={() => {
                      setQuery("");
                      clearAllFilters();
                    }}
                  >
                    清空
                  </button>
                )}
                <button
                  type="button"
                  className="fab-close-btn"
                  aria-label="关闭"
                  onClick={() => setFabView("closed")}
                >
                  ×
                </button>
              </div>
            </div>
            <div className="fab-drawer-list fab-filter-body">
              {/* 搜索（可折叠） */}
              <div className="lm-filter-section">
                <button
                  type="button"
                  className="lm-section-toggle"
                  aria-expanded={!searchCollapsed}
                  onClick={() => setSearchCollapsed((v) => !v)}
                >
                  <Chevron open={!searchCollapsed} />
                  <span className="lm-section-title">搜索</span>
                  {query.trim() && <span className="lm-section-badge">已输入</span>}
                </button>
                {!searchCollapsed && (
                  <input
                    className="search-input"
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜索网页、摘录、评论、批注或标签..."
                    aria-label="搜索摘录"
                  />
                )}
              </div>

              {/* 来源类型筛选 */}
              <div className="lm-filter-section">
                <div className="lm-section-toggle" style={{ cursor: "default" }}>
                  <span className="lm-section-title">来源类型</span>
                  <span className="lm-section-hint">单选</span>
                </div>
                <div className="lm-chip-grid" role="group" aria-label="来源类型筛选">
                  {(
                    [
                      ["", "全部"],
                      ["web", "网页"],
                      ["video_transcript", "视频"],
                      ["podcast_transcript", "播客"],
                      ["markdown_ai", "本地 AI 稿"],
                      ["markdown_handwritten", "本地手写稿"],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val || "all"}
                      type="button"
                      className={`lm-chip${sourceFilter === val ? " active" : ""}`}
                      onClick={() => setSourceFilter(val)}
                    >
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* AI 追问状态筛选 */}
              <div className="lm-filter-section">
                <div className="lm-section-toggle" style={{ cursor: "default" }}>
                  <span className="lm-section-title">AI 追问状态</span>
                  <span className="lm-section-hint">单选</span>
                </div>
                <div className="lm-chip-grid" role="group" aria-label="AI 追问状态筛选">
                  {(
                    [
                      ["", "全部"],
                      ["open", "待 AI 回复"],
                      ["pending_review", "待我验收"],
                      ["resolved", "已解决"],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val || "all"}
                      type="button"
                      className={`lm-chip${threadStatusFilter === val ? " active" : ""}`}
                      onClick={() => setThreadStatusFilter(val)}
                    >
                      <span>{label}</span>
                      {val && facets?.threadStatuses?.[val] !== undefined && (
                        <span className="lm-chip-count">{facets.threadStatuses[val]}</span>
                      )}
                    </button>
                  ))}
                </div>
              </div>

              {taxonomy && (
                <>
                  {/* 主分类（单选，按数量降序，可折叠） */}
                  <div className="lm-filter-section">
                    <button
                      type="button"
                      className="lm-section-toggle"
                      aria-expanded={!catCollapsed}
                      onClick={() => setCatCollapsed((v) => !v)}
                    >
                      <Chevron open={!catCollapsed} />
                      <span className="lm-section-title">主分类</span>
                      <span className="lm-section-hint">单选</span>
                      {categoryId && (
                        <span className="lm-section-badge">
                          {categoryNameMap.get(categoryId) || categoryId}
                        </span>
                      )}
                    </button>
                    {!catCollapsed && (
                      <div className="lm-chip-grid" role="group" aria-label="主分类筛选">
                        <button
                          type="button"
                          className={`lm-chip${categoryId === "" ? " active" : ""}`}
                          onClick={() => setCategoryId("")}
                        >
                          <span>全部</span>
                        </button>
                        {sortedCategories.map((c) => (
                          <button
                            type="button"
                            key={c.id}
                            className={`lm-chip${categoryId === c.id ? " active" : ""}`}
                            onClick={() => setCategoryId(categoryId === c.id ? "" : c.id)}
                          >
                            <span>{c.name}</span>
                            {typeof c.count === "number" && <small>{c.count}</small>}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 评分（多选，可折叠） */}
                  <div className="lm-filter-section">
                    <button
                      type="button"
                      className="lm-section-toggle"
                      aria-expanded={!ratingCollapsed}
                      onClick={() => setRatingCollapsed((v) => !v)}
                    >
                      <Chevron open={!ratingCollapsed} />
                      <span className="lm-section-title">评分</span>
                      <span className="lm-section-hint">多选</span>
                      {selectedRatings.length > 0 && (
                        <span className="lm-section-badge">已选 {selectedRatings.length}</span>
                      )}
                    </button>
                    {!ratingCollapsed && (
                      <div className="lm-chip-grid" role="group" aria-label="评分筛选">
                        <button
                          type="button"
                          className={`lm-chip${selectedRatings.length === 0 ? " active" : ""}`}
                          onClick={() => setSelectedRatings([])}
                        >
                          <span>全部</span>
                        </button>
                        <button
                          type="button"
                          className={`lm-chip${selectedRatings.includes("unrated") ? " active" : ""}`}
                          onClick={() => toggleRating("unrated")}
                        >
                          <RatingDotsView rating={0} />
                          {typeof facets?.ratings?.unrated === "number" && (
                            <small>{facets.ratings.unrated}</small>
                          )}
                        </button>
                        {RATING_STEPS.map((r) => (
                          <button
                            type="button"
                            key={r}
                            className={`lm-chip${selectedRatings.includes(r) ? " active" : ""}`}
                            onClick={() => toggleRating(r)}
                          >
                            <RatingDotsView rating={r as number} />
                            {typeof facets?.ratings?.[String(r)] === "number" && (
                              <small>{facets.ratings[String(r)]}</small>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 小标签（多选，按数量降序，可折叠） */}
                  <div className="lm-filter-section">
                    <button
                      type="button"
                      className="lm-section-toggle"
                      aria-expanded={!tagCollapsed}
                      onClick={() => setTagCollapsed((v) => !v)}
                    >
                      <Chevron open={!tagCollapsed} />
                      <span className="lm-section-title">小标签</span>
                      <span className="lm-section-hint">多选</span>
                      {selectedTagIds.length > 0 && (
                        <span className="lm-section-badge">已选 {selectedTagIds.length}</span>
                      )}
                    </button>
                    {!tagCollapsed && (
                      <div className="lm-chip-grid" role="group" aria-label="小标签筛选">
                        {sortedTags.map((t) => (
                          <button
                            type="button"
                            key={t.id}
                            aria-pressed={selectedTagIds.includes(t.id)}
                            className={`lm-chip${selectedTagIds.includes(t.id) ? " active" : ""}`}
                            onClick={() => toggleTag(t.id)}
                          >
                            <span>{t.name}</span>
                            {typeof t.count === "number" && <small>{t.count}</small>}
                          </button>
                        ))}
                        {sortedTags.length === 0 && (
                          <span className="muted small">当前条件下没有可用标签</span>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {fabView === "highlights" && inDetail && detail && (
          <div className="fab-drawer" role="dialog" aria-label="高亮与批注列表">
            <div className="fab-drawer-head">
              <button
                type="button"
                className="fab-back-btn"
                onClick={() => setFabView("menu")}
              >
                ← 返回
              </button>
              <span className="fab-drawer-title">高亮与批注（{totalMarks}）</span>
              <button
                type="button"
                className="fab-close-btn"
                aria-label="关闭"
                onClick={() => setFabView("closed")}
              >
                ×
              </button>
            </div>
            <div className="fab-drawer-list">
              {totalMarks === 0 && <p className="muted small">当前页面暂无高亮或批注。</p>}
              {detail.annotations.map((m) => {
                const hex = safeColorHex(m.color);
                return (
                  <button
                    type="button"
                    key={m.id}
                    className="fab-mark-item"
                    style={{ ["--mark-color" as string]: hex }}
                    onClick={() => jumpToMark(m.id, m.text)}
                  >
                    {m.text && <div className="fab-mark-quote">{m.text}</div>}
                    {m.note && <div className="fab-mark-note">{m.note}</div>}
                  </button>
                );
              })}
              {(detail.videoMarks ?? []).map((vm) => {
                const hex = safeColorHex(vm.color);
                return (
                  <button
                    type="button"
                    key={vm.id}
                    className="fab-mark-item"
                    style={{ ["--mark-color" as string]: hex }}
                    onClick={() => jumpToMark(vm.id, vm.text || vm.note)}
                  >
                    <div className="fab-mark-meta">
                      <span className="pill">{formatTime(vm.time)}</span>
                    </div>
                    {vm.text && <div className="fab-mark-quote">{vm.text}</div>}
                    {vm.note && <div className="fab-mark-note">{vm.note}</div>}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {fabView === "menu" && (
          <div className="fab-menu" role="menu" aria-label="快捷操作">
            {inHome && (
              <button
                type="button"
                className="fab-menu-item highlight-entry"
                onClick={() => setFabView("filters")}
              >
                <span>搜索与筛选</span>
                {totalActiveCriteria > 0 && (
                  <span className="fab-badge">{totalActiveCriteria}</span>
                )}
              </button>
            )}
            {inDetail && totalMarks > 0 && (
              <button
                type="button"
                className="fab-menu-item highlight-entry"
                onClick={() => setFabView("highlights")}
              >
                <span>高亮与批注</span>
                <span className="fab-badge">{totalMarks}</span>
              </button>
            )}
            {inDetail && (
              <button
                type="button"
                className="fab-menu-item"
                onClick={() => {
                  setShareMode((v) => !v);
                  setShareError("");
                  setCreatedShare(null);
                  setFabView("closed");
                }}
              >
                <span>{shareMode ? "取消分享" : "分享此页"}</span>
              </button>
            )}
            {inDetail && detail?.article && (
              <button
                type="button"
                className="fab-menu-item"
                onClick={() => copyArticleMarkdown()}
              >
                <span>{copiedArticleNotice || "复制 Markdown"}</span>
              </button>
            )}
            {inHome && (
              <>
                <button
                  type="button"
                  className="fab-menu-item"
                  onClick={() => {
                    setFabView("closed");
                    setShowMyShares(false);
                    setShowTokensModal(false);
                    setShowPodcastModal(true);
                    setPodcastError("");
                  }}
                >
                  <span>导入小宇宙播客</span>
                </button>
                <button
                  type="button"
                  className="fab-menu-item"
                  onClick={() => void openTokensModal()}
                >
                  <span>API Token 管理</span>
                </button>
                <button
                  type="button"
                  className="fab-menu-item"
                  onClick={() => void openMyShares()}
                >
                  <span>我的分享</span>
                </button>
              </>
            )}
            {(inDetail || showMyShares) && (
              <button
                type="button"
                className="fab-menu-item"
                onClick={() => {
                  setSelectedId(null);
                  setShowMyShares(false);
                  setFabView("closed");
                }}
              >
                <span>返回列表</span>
              </button>
            )}
            <button
              type="button"
              className="fab-menu-item"
              onClick={() => toggleTheme()}
            >
              <span>{themeLabel}</span>
            </button>
            <button
              type="button"
              className="fab-menu-item danger-item"
              onClick={() => void handleLogout()}
            >
              <span>退出登录</span>
            </button>
            <div className="muted small" style={{ padding: "4px 10px 2px", opacity: 0.7, textAlign: "right" }}>
              Web v{WEB_VERSION}
            </div>
          </div>
        )}

        <button
          type="button"
          className={`fab-ball${fabView !== "closed" ? " active" : ""}`}
          aria-label="打开菜单"
          aria-expanded={fabView !== "closed"}
          onClick={() => setFabView((v) => (v === "closed" ? "menu" : "closed"))}
        >
          {fabView !== "closed" ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <circle cx="5" cy="12" r="1.5" fill="currentColor" />
              <circle cx="12" cy="12" r="1.5" fill="currentColor" />
              <circle cx="19" cy="12" r="1.5" fill="currentColor" />
            </svg>
          )}
          {inHome && fabView === "closed" && totalActiveCriteria > 0 && (
            <span className="fab-dot-badge">{totalActiveCriteria}</span>
          )}
        </button>
      </div>
    );
  }

  if (!authChecked) {
    return (
      <div className="shell center-box">
        <p className="muted">正在检查登录状态...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="shell center-box">
        <form className="login-card" onSubmit={(e) => void handleLogin(e)}>
          <h1>LocalMark</h1>
          <p className="muted">登录以浏览、搜索和阅读你的网页摘录与批注。</p>
          <label>
            <span>邮箱</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              autoComplete="username"
              required
            />
          </label>
          <label>
            <span>密码</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="请输入密码"
              autoComplete="current-password"
              required
            />
          </label>
          {authError && <p className="error">{authError}</p>}
          <button className="btn primary" type="submit" disabled={authBusy}>
            {authBusy ? "登录中..." : "登录"}
          </button>
        </form>
      </div>
    );
  }

  if (showPodcastModal) {
    const PHASE_STEPS: { key: PodcastPhase; label: string }[] = [
      { key: "fetching", label: "1. 解析链接" },
      { key: "asr", label: "2. 语音识别" },
      { key: "cleaning", label: "3. AI 分段整理" },
      { key: "done", label: "4. 入库完成" },
    ];
    const phaseRank = (p?: PodcastPhase): number => {
      switch (p) {
        case "fetching":
          return 1;
        case "asr":
          return 2;
        case "cleaning":
          return 3;
        case "saving":
          return 3.5;
        case "done":
          return 4;
        default:
          return 0;
      }
    };
    const runningCount = podcastJobs.filter((j) => j.status === "queued" || j.status === "running").length;
    const doneCount = podcastJobs.filter((j) => j.status === "done").length;
    const errorCount = podcastJobs.filter((j) => j.status === "error").length;
    const visiblePodcastJobs = podcastJobs.filter((j) => {
      if (podcastLogFilter === "active") return j.status === "queued" || j.status === "running";
      if (podcastLogFilter === "done") return j.status === "done";
      if (podcastLogFilter === "error") return j.status === "error";
      return true;
    });

    return (
      <div className="shell">
        <main className="content">
          <div className="compact-back-row">
            <button
              type="button"
              className="back-inline"
              onClick={() => setShowPodcastModal(false)}
            >
              ← 返回
            </button>
            <h1 className="inline-page-title">导入播客（小宇宙 / 机核 / Apple Podcasts）</h1>
          </div>
          <form className="lm-page-card" style={{ gap: "12px", marginBottom: "16px" }} onSubmit={(e) => void handleSubmitPodcast(e)}>
            <p className="muted small" style={{ margin: 0 }}>
              支持一次粘贴 1 条或多条链接（每行一条）：小宇宙（xiaoyuzhoufm.com/episode/...）、机核电台（gcores.com/radios/...）或 Apple Podcasts（podcasts.apple.com/.../id...?i=...）。服务端自动去重排队串行处理，并实时显示当前处于语音识别还是 AI 分段整理阶段。
            </p>
            <textarea
              className="podcast-batch-textarea"
              rows={4}
              placeholder={"https://www.gcores.com/radios/183674\nhttps://www.xiaoyuzhoufm.com/episode/...\nhttps://podcasts.apple.com/cn/podcast/.../id...?i=..."}
              value={podcastUrlsText}
              onChange={(e) => setPodcastUrlsText(e.target.value)}
            />
            <div style={{ display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <button type="submit" className="lm-reader-btn primary" disabled={podcastBusy || !podcastUrlsText.trim()}>
                  {podcastBusy ? "提交中…" : "加入转写队列"}
                </button>
                <span className="muted small">
                  {podcastConfig?.hasDeepseekKey
                    ? `已自动使用服务端 DeepSeek Key（ASR 引擎：${podcastConfig.asrProvider}）`
                    : `服务端未配置 DeepSeek Key（当前仅产出未精校逐字稿，ASR 引擎：${podcastConfig?.asrProvider || "local"}）`}
                </span>
              </div>
              {!podcastConfig?.hasDeepseekKey && (
                <button
                  type="button"
                  className="lm-text-action"
                  onClick={() => setShowCustomKeyInput((v) => !v)}
                >
                  {showCustomKeyInput ? "收起临时 Key" : "临时填写 DeepSeek Key"}
                </button>
              )}
            </div>
            {showCustomKeyInput && !podcastConfig?.hasDeepseekKey && (
              <input
                className="search-input"
                type="password"
                placeholder="临时 DeepSeek API Key（若已配到服务器环境变量则无需填写）"
                value={podcastDeepseekKey}
                onChange={(e) => setPodcastDeepseekKey(e.target.value)}
              />
            )}
            {podcastError && <p className="error">{podcastError}</p>}
            {podcastBatchErrors.length > 0 && (
              <div className="podcast-batch-errors">
                {podcastBatchErrors.map((item, idx) => (
                  <p className="error" key={idx} style={{ margin: "2px 0" }}>
                    {item.url}：{item.error}
                  </p>
                ))}
              </div>
            )}
          </form>

          <div className="list-status" style={{ marginBottom: "10px", flexWrap: "wrap", gap: "8px" }}>
            <div className="quick-filter-row" role="group" aria-label="任务日志筛选">
              {(
                [
                  ["all", `全部记录 (${podcastJobs.length})`],
                  ["active", `进行中 (${runningCount})`],
                  ["done", `已完成 (${doneCount})`],
                  ["error", `失败/中断 (${errorCount})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`lm-chip compact${podcastLogFilter === key ? " active" : ""}`}
                  onClick={() => setPodcastLogFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            <button type="button" className="lm-text-action" onClick={() => void refreshPodcastJobs()}>
              立即刷新
            </button>
          </div>

          <div className="page-list">
            {visiblePodcastJobs.length === 0 ? (
              <p className="muted small">当前筛选下暂无播客识别记录。</p>
            ) : (
              visiblePodcastJobs.map((job) => {
                const rank = phaseRank(job.phase);
                const hasChunkProg = (job.cleanTotalChunks ?? 0) > 0;
                const chunkPct = hasChunkProg
                  ? Math.min(100, Math.round(((job.cleanDoneChunks ?? 0) / (job.cleanTotalChunks || 1)) * 100))
                  : 0;
                return (
                  <article key={job.jobId} className="lm-page-card podcast-job-card">
                    <div className="podcast-job-head">
                      <div>
                        <strong className="podcast-job-title">
                          {job.episode?.title || job.url}
                        </strong>
                        <div className="muted small">
                          {job.episode ? `${job.episode.podcastName} · ` : ""}
                          引擎：{job.provider || "local"}
                          {job.episode?.durationSec ? ` · 时长 ${formatTime(job.episode.durationSec)}` : ""}
                          {(job.episode?.timelineCount ?? 0) > 0 ? ` · 官方时间轴 ${job.episode?.timelineCount} 条` : ""}
                          {(job.asrCuesCount ?? 0) > 0 ? ` · 识别 ${job.asrCuesCount} 句` : ""}
                        </div>
                      </div>
                      <span className={`podcast-status-pill status-${job.status}`}>
                        {job.alreadyExists
                          ? "已转写过"
                          : job.status === "queued"
                            ? "排队中"
                            : job.status === "running"
                              ? "处理中"
                              : job.status === "done"
                                ? "已完成"
                                : "失败"}
                      </span>
                    </div>

                    <div className="podcast-stepper">
                      {PHASE_STEPS.map((st, idx) => {
                        const stepNum = idx + 1;
                        const isCleanSkipped =
                          st.key === "cleaning" &&
                          (job.status === "done" || rank > stepNum) &&
                          job.cleanUsed === false;
                        const isDone = !isCleanSkipped && (job.status === "done" || rank > stepNum);
                        const isCurrent = job.status === "running" && Math.floor(rank) === stepNum;
                        return (
                          <span
                            key={st.key}
                            className={`podcast-step${isDone ? " done" : ""}${isCurrent ? " current" : ""}${isCleanSkipped ? " skipped" : ""}`}
                          >
                            {isCleanSkipped ? "3. AI 分段整理（未执行）" : st.label}
                          </span>
                        );
                      })}
                    </div>

                    <div className="podcast-stage-line">
                      <span>{job.stage}</span>
                      {hasChunkProg && (
                        <span className="muted small">
                          分段整理：{job.cleanDoneChunks}/{job.cleanTotalChunks}（{chunkPct}%）
                        </span>
                      )}
                    </div>

                    {hasChunkProg && job.status === "running" && (
                      <div className="podcast-progress-track">
                        <div className="podcast-progress-fill" style={{ width: `${chunkPct}%` }} />
                      </div>
                    )}

                    {job.error && (
                      <div style={{ display: "grid", gap: "8px" }}>
                        <p className="error" style={{ margin: 0 }}>{job.error}</p>
                        <div>
                          <button
                            type="button"
                            className="lm-reader-btn"
                            onClick={() => {
                              void webApi
                                .submitPodcastBatch({
                                  urls: [job.url],
                                  force: true,
                                  ...(podcastDeepseekKey.trim()
                                    ? { deepseekApiKey: podcastDeepseekKey.trim() }
                                    : {}),
                                })
                                .then(() => refreshPodcastJobs());
                            }}
                          >
                            重新识别
                          </button>
                        </div>
                      </div>
                    )}

                    {job.status === "done" && job.pageId && (
                      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="lm-reader-btn primary"
                          onClick={() => {
                            const pid = job.pageId!;
                            setShowPodcastModal(false);
                            openDocument(pid, true);
                          }}
                        >
                          立即全屏阅读与标注
                        </button>
                        {job.alreadyExists && (
                          <button
                            type="button"
                            className="lm-reader-btn"
                            onClick={() => {
                              void webApi
                                .submitPodcastBatch({
                                  urls: [job.url],
                                  force: true,
                                  ...(podcastDeepseekKey.trim()
                                    ? { deepseekApiKey: podcastDeepseekKey.trim() }
                                    : {}),
                                })
                                .then(() => refreshPodcastJobs());
                            }}
                          >
                            强制重新识别
                          </button>
                        )}
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </main>
        {renderFab()}
      </div>
    );
  }

  if (showUploadMdModal) {
    return (
      <div className="shell">
        <main className="content">
          <div className="compact-back-row">
            <button
              type="button"
              className="back-inline"
              onClick={() => setShowUploadMdModal(false)}
            >
              ← 返回
            </button>
            <h1 className="inline-page-title">上传 Markdown 文档</h1>
          </div>

          <div className="lm-page-card" style={{ gap: "12px", marginBottom: "16px" }}>
            <div
              className={`md-upload-dropzone${uploadMdDragging ? " dragging" : ""}`}
              onClick={() => uploadMdInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setUploadMdDragging(true);
              }}
              onDragLeave={() => setUploadMdDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setUploadMdDragging(false);
                if (e.dataTransfer.files?.length) {
                  void uploadMarkdownFiles(e.dataTransfer.files);
                }
              }}
            >
              <input
                ref={uploadMdInputRef}
                type="file"
                accept=".md,.markdown,text/markdown,text/plain"
                multiple
                style={{ display: "none" }}
                onChange={(e) => {
                  if (e.target.files?.length) {
                    void uploadMarkdownFiles(e.target.files);
                    e.target.value = "";
                  }
                }}
              />
              <strong>点击选择或拖拽 `.md` 文件到此处上传</strong>
              <p className="muted small" style={{ margin: "6px 0 0" }}>
                支持一次选择多个文件，自动解析 YAML frontmatter 中的标题、分类和标签。
              </p>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" }}>
              <label className="muted small" style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                文档类型
                <select
                  className="btn"
                  value={uploadMdOrigin}
                  onChange={(e) =>
                    setUploadMdOrigin(e.target.value === "ai_generated" ? "ai_generated" : "handwritten")
                  }
                >
                  <option value="handwritten">手写稿</option>
                  <option value="ai_generated">AI 稿</option>
                </select>
              </label>
              <input
                className="search-input"
                style={{ flex: "1 1 120px" }}
                type="text"
                placeholder="分类（默认：未分类）"
                value={uploadMdCategory}
                onChange={(e) => setUploadMdCategory(e.target.value)}
              />
              <input
                className="search-input"
                style={{ flex: "1 1 160px" }}
                type="text"
                placeholder="附加标签（逗号分隔，可选）"
                value={uploadMdTags}
                onChange={(e) => setUploadMdTags(e.target.value)}
              />
            </div>

            <form onSubmit={(e) => void handleSubmitPastedMarkdown(e)} style={{ display: "grid", gap: "8px" }}>
              <input
                className="search-input"
                type="text"
                placeholder="或直接粘贴：文档标题（留空则自动从正文一级标题提取）"
                value={uploadMdTitle}
                onChange={(e) => setUploadMdTitle(e.target.value)}
              />
              <textarea
                className="podcast-batch-textarea"
                rows={8}
                placeholder="在此粘贴 Markdown 正文…"
                value={uploadMdBody}
                onChange={(e) => setUploadMdBody(e.target.value)}
              />
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="submit"
                  className="lm-reader-btn primary"
                  disabled={uploadMdBusy || !uploadMdBody.trim()}
                >
                  {uploadMdBusy ? "上传中…" : "上传并入库"}
                </button>
              </div>
            </form>
            {uploadMdError && <p className="error" style={{ margin: 0 }}>{uploadMdError}</p>}
          </div>

          {uploadMdResults.length > 0 && (
            <div className="page-list">
              {uploadMdResults.map((item, idx) => (
                <article key={`${item.pageId}-${idx}`} className="lm-page-card" style={{ gap: "8px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                    <strong>{item.title}</strong>
                    <span className="lm-source-pill">
                      {item.status === "created" ? "已新建" : item.status === "updated" ? "已更新" : "无变化"}
                    </span>
                  </div>
                  <div className="muted small">{item.sourcePath}</div>
                  <div>
                    <button
                      type="button"
                      className="lm-reader-btn primary"
                      onClick={() => {
                        setShowUploadMdModal(false);
                        openDocument(item.pageId, true);
                      }}
                    >
                      立即全屏阅读与标注
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </main>
        {renderFab()}
      </div>
    );
  }

  if (showTokensModal) {
    return (
      <div className="shell">
        <main className="content">
          <div className="compact-back-row">
            <button
              type="button"
              className="back-inline"
              onClick={() => setShowTokensModal(false)}
            >
              ← 返回
            </button>
            <h1 className="inline-page-title">API Token 管理</h1>
          </div>
          <form className="lm-page-card" style={{ gap: "10px", marginBottom: "14px" }} onSubmit={(e) => void handleCreateToken(e)}>
            <p className="muted small" style={{ margin: 0 }}>
              供本地 Markdown 同步脚本与外部 AI Agent Skill（obsidian-doc-creator / localmark-qa）使用。
            </p>
            <div style={{ display: "flex", gap: "8px" }}>
              <input
                className="search-input"
                type="text"
                value={newTokenName}
                onChange={(e) => setNewTokenName(e.target.value)}
                placeholder="Token 备注名（如 Mac Vault & Agent）"
              />
              <button type="submit" className="lm-reader-btn primary" disabled={tokensBusy}>
                生成 Token
              </button>
            </div>
            {tokensError && <p className="error">{tokensError}</p>}
            {createdToken && (
              <div style={{ display: "grid", gap: "6px", padding: "10px", borderRadius: "8px", background: "var(--surface-subtle)" }}>
                <span className="muted small">请立即复制保存（仅显示一次）：</span>
                <code style={{ wordBreak: "break-all", fontSize: "12px" }}>{createdToken}</code>
                <div>
                  <button
                    type="button"
                    className="lm-reader-btn"
                    onClick={() => void navigator.clipboard?.writeText(createdToken)}
                  >
                    复制 Token
                  </button>
                </div>
              </div>
            )}
          </form>
          <div className="page-list">
            {apiTokens.map((tok) => (
              <div key={tok.id} className="lm-page-card" style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <strong>{tok.name}</strong>
                  <div className="muted small">
                    {tok.tokenPrefix}… · 创建于 {formatDate(tok.createdAt)}
                    {tok.lastUsedAt ? ` · 最近使用 ${formatDate(tok.lastUsedAt)}` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  className="lm-reader-btn danger"
                  onClick={() => void handleRevokeToken(tok.id)}
                >
                  吊销
                </button>
              </div>
            ))}
          </div>
        </main>
        {renderFab()}
      </div>
    );
  }

  if (showMyShares) {
    return (
      <div className="shell detail-view">
        <main className="content">
          <div className="compact-back-row">
            <button type="button" className="back-inline" onClick={() => setShowMyShares(false)}>
              ← 返回列表
            </button>
            <span className="muted small">我的分享</span>
          </div>
          {loadingShares && <p className="muted">加载中...</p>}
          {sharesError && <p className="error">{sharesError}</p>}
          {!loadingShares && myShares.length === 0 && (
            <p className="muted">尚未创建任何分享链接。进入任意文章详情页点右下角悬浮球「分享此页」即可生成。</p>
          )}
          <div className="page-list">
            {myShares.map((s) => (
              <div key={s.id} className="lm-page-card">
                <div className="share-panel-row">
                  <h2 className="lm-card-title">{s.title || "未命名网页"}</h2>
                  <span
                    className={`pill ${s.status === "active" ? "active-share" : "revoked"}`}
                  >
                    {s.status === "active" ? "有效" : s.status === "revoked" ? "已撤销" : "已过期"}
                  </span>
                </div>
                <div className="card-meta">
                  <span>
                    高亮 {s.annotationCount} · 视频 {s.videoMarkCount} · 图片 {s.mediaCount}
                  </span>
                  <span>{formatDate(s.createdAt)}</span>
                </div>
                {s.status === "active" && (
                  <div className="topbar-actions">
                    <button className="btn" onClick={() => void handleRevokeShare(s.id)}>
                      撤销分享
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </main>
        {renderFab()}
      </div>
    );
  }

  if (selectedId) {
    const hasReaderMarkdown = Boolean(
      (detailMeta?.markdownBody && detailMeta.markdownBody.trim()) ||
        detailMeta?.data?.article?.markdown,
    );
    const isFullscreenDoc =
      !shareMode &&
      detailMeta &&
      (forceReaderMode ||
        detailMeta.sourceType === "markdown_doc" ||
        detailMeta.sourceType === "podcast_transcript" ||
        detailMeta.sourceType === "video_transcript" ||
        hasReaderMarkdown);

    if (isFullscreenDoc && detailMeta) {
      return (
        <>
          <DocumentReader
            detail={detailMeta}
            onBack={closeDocument}
            onImageClick={setLightboxSrc}
            onDocUpdated={() => {
              void webApi.getPage(detailMeta.pageId).then((res) => {
                setDetail(res.data);
                setDetailMeta(res);
              });
            }}
          />
          {lightboxSrc && (
            <div className="lightbox" onClick={() => setLightboxSrc(null)} role="dialog" aria-label="图片预览">
              <img src={lightboxSrc} alt="放大预览" />
            </div>
          )}
        </>
      );
    }

    const showArticle = !shareMode && Boolean(detail?.article);
    return (
      <div className="shell detail-view">
        <main className="content detail-content">
          <div className="compact-back-row">
            <button type="button" className="back-inline" onClick={closeDocument}>
              ← 返回
            </button>
            {detailMeta && (
              <button
                type="button"
                className="back-inline"
                onClick={() => setForceReaderMode(true)}
              >
                全屏精读与 AI 追问
              </button>
            )}
          </div>

          {loadingDetail && <p className="muted">加载中...</p>}
          {detailError && <p className="error">{detailError}</p>}
          {detail && (
            <article className="reader">
              <header className="reader-header">
                <h1 className="reader-title">{detail.title}</h1>
                <div className="reader-meta-compact">
                  <a
                    href={detail.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="origin-link"
                  >
                    {formatHost(detail.url)}
                  </a>
                  <span className="meta-dot">·</span>
                  <span>{formatDate(detail.updatedAt)}</span>
                  {detail.article?.author && (
                    <>
                      <span className="meta-dot">·</span>
                      <span>{detail.article.author}</span>
                    </>
                  )}
                  {detail.article?.savedAt && (
                    <>
                      <span className="meta-dot">·</span>
                      <span>保存于 {formatDate(detail.article.savedAt)}</span>
                    </>
                  )}
                  {typeof detail.article?.wordCount === "number" && detail.article.wordCount > 0 && (
                    <>
                      <span className="meta-dot">·</span>
                      <span>约 {detail.article.wordCount} 字</span>
                    </>
                  )}
                </div>

                <div className="reader-taxonomy-row">
                  <div className="pill-row">
                    <span className="lm-cat-badge">
                      {categoryNameMap.get(detail.categoryId ?? "") || detail.category || "未分类"}
                    </span>
                    {(detail.tagIds ?? []).map((tid) => (
                      <span className="lm-tag-badge" key={tid}>
                        {tagNameMap.get(tid) || tid}
                      </span>
                    ))}
                  </div>
                  {detail.rating !== undefined && <RatingDotsView rating={detail.rating} />}
                </div>
                <div className="reader-stage-row">
                  <StageChevron
                    stage={
                      detailMeta?.contentStage ??
                      inferPageContentStage(detail, { markdownBody: detailMeta?.markdownBody })
                    }
                    variant="expanded"
                  />
                </div>
              </header>

              {shareMode && (
                <section className="share-panel">
                  <div className="share-panel-row">
                    <strong>勾选下方要公开的内容（不暴露邮箱、私人标签与未勾选项）</strong>
                    <select
                      className="btn"
                      value={shareExpireDays}
                      onChange={(e) => setShareExpireDays(e.target.value)}
                      aria-label="分享有效期"
                    >
                      <option value="">永久有效</option>
                      <option value="7">7 天有效</option>
                      <option value="30">30 天有效</option>
                    </select>
                  </div>
                  {detail.comment && (
                    <label className="mark-select-label">
                      <input
                        type="checkbox"
                        checked={shareComment}
                        onChange={(e) => setShareComment(e.target.checked)}
                      />
                      包含网页评论
                    </label>
                  )}
                  <div className="share-panel-row">
                    <span className="muted small">
                      已选高亮 {pickedAnnIds.size}/{detail.annotations.length}
                      {(detail.videoMarks?.length ?? 0) > 0
                        ? ` · 视频标注 ${pickedVmIds.size}/${detail.videoMarks!.length}`
                        : ""}
                    </span>
                    <button
                      className="btn primary"
                      disabled={shareBusy}
                      onClick={() => void handleCreateShare()}
                    >
                      {shareBusy ? "生成中..." : "生成只读分享链接"}
                    </button>
                  </div>
                  {shareError && <p className="error">{shareError}</p>}
                  {createdShare && (
                    <div className="share-result-box">
                      {copiedNotice && <span className="muted small">{copiedNotice}</span>}
                      <span className="share-url-text">{createdShare.shareUrl}</span>
                      <div className="topbar-actions">
                        <button
                          className="btn"
                          onClick={() => {
                            void navigator.clipboard
                              .writeText(createdShare.shareUrl)
                              .then(() => setCopiedNotice("已复制"));
                          }}
                        >
                          复制链接
                        </button>
                        <a
                          className="btn primary"
                          href={createdShare.sharePath}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ textDecoration: "none" }}
                        >
                          打开预览
                        </a>
                      </div>
                    </div>
                  )}
                </section>
              )}

              {detail.comment && (
                <section className="comment-box">
                  <p className="prewrap">{detail.comment}</p>
                </section>
              )}

              {showArticle && detail.article ? (
                <section className="article-section">
                  <ArticleMarkdown
                    markdown={detail.article.markdown}
                    annotations={detail.annotations}
                    videoMarks={detail.videoMarks}
                    onImageClick={(src) => setLightboxSrc(src)}
                  />
                </section>
              ) : (
                <>
                  <section className="marks-section">
                    <h2>高亮与批注（{detail.annotations.length}）</h2>
                    {detail.annotations.length === 0 && <p className="muted">暂无文字或图片批注。</p>}
                    {detail.annotations.map((m) => {
                      const hex = safeColorHex(m.color);
                      const img = mediaUrl(m.imagePath);
                      return (
                        <div
                          className="mark-card"
                          key={m.id}
                          id={`lm-mark-${m.id}`}
                          style={{ ["--mark-color" as string]: hex }}
                        >
                          {shareMode && (
                            <label className="mark-select-label">
                              <input
                                type="checkbox"
                                checked={pickedAnnIds.has(m.id)}
                                onChange={() => toggleSet(setPickedAnnIds, m.id)}
                              />
                              包含此高亮
                            </label>
                          )}
                          {img && (
                            <img
                              className="mark-img"
                              src={img}
                              alt={m.text}
                              loading="lazy"
                              onClick={() => setLightboxSrc(img)}
                            />
                          )}
                          <blockquote className="mark-quote prewrap">{m.text}</blockquote>
                          {m.note && (
                            <div
                              className="mark-note-curved prewrap"
                              style={{ ["--callout-color" as string]: hex }}
                            >
                              {m.note}
                            </div>
                          )}
                          {!shareMode && (() => {
                            const linked = detailThreads.find((t) => t.annotationId === m.id);
                            if (!linked) {
                              return (
                                <div className="mark-thread-panel">
                                  <div>
                                    <button
                                      type="button"
                                      className="lm-composer-ai-btn"
                                      disabled={detailThreadBusyId === m.id}
                                      onClick={() =>
                                        void handleDetailPromoteMark(detail.id, {
                                          id: m.id,
                                          text: m.text,
                                          note: m.note,
                                          color: m.color,
                                        })
                                      }
                                    >
                                      {detailThreadBusyId === m.id ? "提交中…" : "待处理"}
                                    </button>
                                  </div>
                                </div>
                              );
                            }
                            const statusText =
                              linked.status === "open"
                                ? "待 AI 回复"
                                : linked.status === "pending_review"
                                  ? "待我验收"
                                  : linked.status === "resolved"
                                    ? "已解决"
                                    : "笔记";
                            return (
                              <div className="mark-thread-panel">
                                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                                  <span className={`lm-thread-status status-${linked.status}`}>{statusText}</span>
                                  <span className="muted small">{linked.replies.length} 条回复</span>
                                </div>
                                {linked.replies.length > 0 && (
                                  <div className="lm-thread-replies">
                                    {linked.replies.map((r) => (
                                      <div key={r.id} className={`lm-reply-item role-${r.role}`}>
                                        <div className="lm-reply-meta">
                                          <strong>{r.role === "assistant" ? "AI 解答" : "继续追问"}</strong>
                                          {r.modelName && <span className="lm-reply-model">{r.modelName}</span>}
                                        </div>
                                        <div className="lm-reply-md">
                                          <ArticleMarkdown markdown={r.bodyMarkdown} compact />
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                <div className="lm-thread-followup">
                                  <textarea
                                    rows={2}
                                    placeholder="继续追问（Cmd/Ctrl+Enter 发送）…"
                                    value={detailFollowUps[linked.id] || ""}
                                    onChange={(e) =>
                                      setDetailFollowUps((prev) => ({ ...prev, [linked.id]: e.target.value }))
                                    }
                                    onKeyDown={(e) => {
                                      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                                        e.preventDefault();
                                        void handleDetailFollowUp(linked.id);
                                      }
                                    }}
                                  />
                                  <div className="lm-thread-actions">
                                    <button
                                      type="button"
                                      className="lm-reader-btn primary"
                                      disabled={detailThreadBusyId === linked.id || !(detailFollowUps[linked.id] || "").trim()}
                                      onClick={() => void handleDetailFollowUp(linked.id)}
                                    >
                                      发送追问
                                    </button>
                                    {linked.status !== "resolved" ? (
                                      <button
                                        type="button"
                                        className="lm-reader-btn success"
                                        disabled={detailThreadBusyId === linked.id}
                                        onClick={() => void handleDetailPatchThread(linked.id, "resolved")}
                                      >
                                        确认验收
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        className="lm-reader-btn"
                                        disabled={detailThreadBusyId === linked.id}
                                        onClick={() => void handleDetailPatchThread(linked.id, "open")}
                                      >
                                        重新待处理
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })}
                  </section>

                  {(detail.videoMarks?.length ?? 0) > 0 && (
                    <section className="marks-section">
                      <h2>视频标注（{detail.videoMarks!.length}）</h2>
                      {detail.videoMarks!.map((vm) => {
                        const hex = safeColorHex(vm.color);
                        const img = mediaUrl(vm.imagePath);
                        return (
                          <div
                            className="mark-card"
                            key={vm.id}
                            id={`lm-mark-${vm.id}`}
                            style={{ ["--mark-color" as string]: hex }}
                          >
                            {shareMode && (
                              <label className="mark-select-label">
                                <input
                                  type="checkbox"
                                  checked={pickedVmIds.has(vm.id)}
                                  onChange={() => toggleSet(setPickedVmIds, vm.id)}
                                />
                                包含此视频标注
                              </label>
                            )}
                            <div className="video-meta">
                              <span className="pill">{formatTime(vm.time)}</span>
                              <span className="muted">{vm.kind}</span>
                            </div>
                            {img && (
                              <img
                                className="mark-img"
                                src={img}
                                alt="视频截图"
                                loading="lazy"
                                onClick={() => setLightboxSrc(img)}
                              />
                            )}
                            {vm.text && <blockquote className="mark-quote prewrap">{vm.text}</blockquote>}
                            {vm.note && (
                              <div
                                className="mark-note-curved prewrap"
                                style={{ ["--callout-color" as string]: hex }}
                              >
                                {vm.note}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </section>
                  )}
                </>
              )}
            </article>
          )}
        </main>

        {lightboxSrc && (
          <div className="lightbox" onClick={() => setLightboxSrc(null)} role="dialog" aria-label="图片预览">
            <img src={lightboxSrc} alt="放大预览" />
          </div>
        )}
        {renderFab()}
      </div>
    );
  }

  // Main list view (ultra-clean top; search & filters live inside the bottom-right FAB)
  const totalActiveCriteria = activeFilterCount + (query.trim() ? 1 : 0);
  return (
    <div className="shell">
      <main className="content">
        <div className="list-quick-filters">
          <div className="quick-filter-row" role="group" aria-label="快速来源筛选">
            {(
              [
                ["", "全部"],
                ["web", "网页"],
                ["video_transcript", "视频"],
                ["podcast_transcript", "播客"],
                ["markdown_doc", "文档"],
                ["markdown_ai", "AI 稿"],
                ["markdown_handwritten", "手写稿"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val || "all"}
                type="button"
                className={`lm-chip compact${sourceFilter === val ? " active" : ""}`}
                onClick={() => setSourceFilter(val)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="quick-filter-row" role="group" aria-label="快速 AI 追问筛选">
            {(
              [
                ["", "全部状态"],
                ["open", "待 AI 回复"],
                ["pending_review", "待我验收"],
                ["resolved", "已解决"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val || "all"}
                type="button"
                className={`lm-chip compact${threadStatusFilter === val ? " active" : ""}`}
                onClick={() => setThreadStatusFilter(val)}
              >
                <span>{label}</span>
                {val && (facets?.threadStatuses?.[val] ?? 0) > 0 && (
                  <span className="lm-chip-count">{facets?.threadStatuses?.[val]}</span>
                )}
              </button>
            ))}
          </div>
        </div>
        <div className="list-status">
          <span className="muted small">
            {loadingList && pages.length === 0 ? "正在加载..." : `${total} 篇内容`} · Web v{WEB_VERSION}
          </span>
          <div className="list-active-filters">
            {sourceFilter === "podcast_transcript" && (
              <button
                type="button"
                className="lm-text-action"
                onClick={() => {
                  setShowPodcastModal(true);
                  setPodcastError("");
                }}
              >
                + 导入播客
              </button>
            )}
            {(sourceFilter === "markdown_doc" ||
              sourceFilter === "markdown_ai" ||
              sourceFilter === "markdown_handwritten") && (
              <button
                type="button"
                className="lm-text-action"
                onClick={() => {
                  setShowUploadMdModal(true);
                  setUploadMdError("");
                }}
              >
                + 上传文档
              </button>
            )}
            <button
              type="button"
              className="lm-text-action"
              onClick={() => void openTokensModal()}
            >
              API Token
            </button>
            {totalActiveCriteria > 0 && (
              <>
                <button
                  type="button"
                  className="lm-text-action"
                  onClick={() => setFabView("filters")}
                >
                  已筛选 {totalActiveCriteria} 项
                </button>
                <button
                  type="button"
                  className="lm-text-action"
                  onClick={() => {
                    setQuery("");
                    clearAllFilters();
                  }}
                >
                  清空
                </button>
              </>
            )}
          </div>
        </div>
        {listError && <p className="error">{listError}</p>}
        <div className="page-list">
          {pages.map((p) => {
            const annCount = (p.annotationCount ?? 0) + (p.webHighlightCount ?? 0);
            const vidCount = p.videoMarkCount ?? 0;
            const noteCount = (p.noteCount ?? 0) + (p.webNoteCount ?? 0);
            const qaBadge = formatThreadStatsBadge({
              open: p.openThreadCount ?? 0,
              pendingReview: p.pendingReviewThreadCount ?? 0,
              resolved: p.resolvedThreadCount ?? 0,
              totalReplies: p.totalThreadReplyCount ?? 0,
            });
            const hasStats = annCount > 0 || vidCount > 0 || Boolean(qaBadge);
            const cardRawDate = p.createdAt || p.updatedAt;
            const cardDateObj = cardRawDate ? new Date(cardRawDate) : null;
            const cardDateShort =
              cardDateObj && !Number.isNaN(cardDateObj.getTime())
                ? cardDateObj.getFullYear() === new Date().getFullYear()
                  ? `${String(cardDateObj.getMonth() + 1).padStart(2, "0")}-${String(cardDateObj.getDate()).padStart(2, "0")}`
                  : `${cardDateObj.getFullYear()}-${String(cardDateObj.getMonth() + 1).padStart(2, "0")}-${String(cardDateObj.getDate()).padStart(2, "0")}`
                : formatDate(cardRawDate);
            return (
              <article
                key={p.pageId}
                className="lm-page-card"
                role="button"
                tabIndex={0}
                onClick={() => openDocument(p.pageId, Boolean((p.sourceType && p.sourceType !== "web") || p.hasArticle))}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openDocument(p.pageId, Boolean((p.sourceType && p.sourceType !== "web") || p.hasArticle));
                  }
                }}
              >
                <SiteBadge url={p.url} favicon={p.favicon} backdrop />
                <div className="lm-card-head">
                  <SiteBadge url={p.url} favicon={p.favicon} />
                  <h2 className="lm-card-title">{p.title || "未命名网页"}</h2>
                  <MediaBadge page={{ url: p.url, sourceType: p.sourceType, docOrigin: p.docOrigin }} />
                </div>

                <div className="lm-card-meta">
                  <div className="lm-card-taxonomy">
                    <span className="lm-cat-badge">
                      {categoryNameMap.get(p.categoryId) || "未分类"}
                    </span>
                    {p.tags.slice(0, 5).map((tid) => (
                      <span
                        className={`lm-tag-badge${selectedTagIds.includes(tid) ? " selected" : ""}`}
                        key={tid}
                      >
                        {tagNameMap.get(tid) || tid}
                      </span>
                    ))}
                    {p.tags.length > 5 && (
                      <span className="muted small">+{p.tags.length - 5}</span>
                    )}
                  </div>
                  <RatingDotsView rating={p.rating} />
                </div>

                {p.comment?.trim() && (
                  <div className="lm-card-comment">
                    <p>{p.comment.replace(/\s+/g, " ").trim()}</p>
                  </div>
                )}

                <div className={`lm-card-footer${hasStats ? " has-stats" : ""}`}>
                  {hasStats && (
                    <div className="lm-card-stats">
                      {annCount > 0 && (
                        <span className="stat-warm">
                          <strong>{annCount}</strong>
                          <span>高亮</span>
                        </span>
                      )}
                      {vidCount > 0 && (
                        <span className="stat-warm">
                          <strong>{vidCount}</strong>
                          <span>视频</span>
                        </span>
                      )}
                      {noteCount > 0 && (
                        <span className="stat-mint">
                          <strong>{noteCount}</strong>
                          <span>批注</span>
                        </span>
                      )}
                      {qaBadge && (
                        <span
                          className={
                            qaBadge.hasReview
                              ? "stat-qa-review"
                              : qaBadge.hasPending
                                ? "stat-qa-pending"
                                : "stat-qa-done"
                          }
                          title={qaBadge.title}
                        >
                          <strong>{qaBadge.text}</strong>
                          <span>{qaBadge.label}</span>
                        </span>
                      )}
                    </div>
                  )}
                  <div className="lm-card-footer-right">
                    <StageChevron
                      stage={(p.contentStage ?? (p.hasArticle ? 3 : 1)) as ContentStage}
                      variant="compact"
                    />
                    <time
                      className="lm-card-date"
                      dateTime={cardRawDate}
                      title={cardDateObj && !Number.isNaN(cardDateObj.getTime()) ? `创建时间：${cardDateObj.toLocaleString("zh-CN")}` : undefined}
                    >
                      {cardDateShort}
                    </time>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
        {pages.length < total && (
          <div className="load-more">
            <button className="btn" disabled={loadingList} onClick={() => void loadMore()}>
              {loadingList ? "加载中..." : `加载更多（${pages.length}/${total}）`}
            </button>
          </div>
        )}
      </main>
      {renderFab()}
    </div>
  );
}
