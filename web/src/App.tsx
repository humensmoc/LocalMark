import React, { useEffect, useMemo, useRef, useState } from "react";
import { colorInfo, type Color, type Page, type Taxonomy } from "../../src/model";
import {
  webApi,
  type CreatedShareResponse,
  type FilterFacets,
  type MyShareItem,
  type PageSummary,
  type RatingFilter,
  type UserInfo,
} from "./api";
import { SharePublicView } from "./SharePublicView";
import { ArticleMarkdown } from "./ArticleMarkdown";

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

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Page | null>(null);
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
  }, [user, debouncedQuery, categoryId, selectedTagIds, selectedRatings]);

  useEffect(() => {
    if (!user || !selectedId) {
      setDetail(null);
      setDetailError("");
      setFabView("closed");
      return;
    }
    let active = true;
    setLoadingDetail(true);
    setDetailError("");
    setFabView("closed");
    void webApi
      .getPage(selectedId)
      .then((res) => {
        if (active) {
          setDetail(res.data);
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
    Number(Boolean(categoryId)) + selectedTagIds.length + selectedRatings.length;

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
              <button
                type="button"
                className="fab-menu-item"
                onClick={() => void openMyShares()}
              >
                <span>我的分享</span>
              </button>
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
    const showArticle = !shareMode && Boolean(detail?.article);
    return (
      <div className="shell detail-view">
        <main className="content detail-content">
          <div className="compact-back-row">
            <button type="button" className="back-inline" onClick={() => setSelectedId(null)}>
              ← 返回
            </button>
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
        <div className="list-status">
          <span className="muted small">
            {loadingList && pages.length === 0 ? "正在加载..." : `${total} 个网页`}
          </span>
          {totalActiveCriteria > 0 && (
            <div className="list-active-filters">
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
            </div>
          )}
        </div>
        {listError && <p className="error">{listError}</p>}
        <div className="page-list">
          {pages.map((p) => {
            const annCount = p.annotationCount ?? 0;
            const vidCount = p.videoMarkCount ?? 0;
            const noteCount = p.noteCount ?? 0;
            const hasStats = annCount > 0 || vidCount > 0;
            return (
              <article
                key={p.pageId}
                className="lm-page-card"
                role="button"
                tabIndex={0}
                onClick={() => setSelectedId(p.pageId)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedId(p.pageId);
                  }
                }}
              >
                <SiteBadge url={p.url} favicon={p.favicon} backdrop />
                <div className="lm-card-head">
                  <SiteBadge url={p.url} favicon={p.favicon} />
                  <h2 className="lm-card-title">{p.title || "未命名网页"}</h2>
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
                    </div>
                  )}
                  <time className="lm-card-date">{formatDate(p.createdAt || p.updatedAt)}</time>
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
