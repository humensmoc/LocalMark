import React, { useEffect, useMemo, useState } from "react";
import { colorInfo, type Page, type Taxonomy } from "../../src/model";
import {
  webApi,
  type CreatedShareResponse,
  type MyShareItem,
  type PageSummary,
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
  return d.toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" });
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

type WebTheme = "light" | "dark";

function detectInitialTheme(): WebTheme {
  try {
    const saved = window.localStorage.getItem("localmark-web-theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {}
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches) {
    return "dark";
  }
  return "light";
}

export function App() {
  const [theme, setTheme] = useState<WebTheme>(detectInitialTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem("localmark-web-theme", theme);
    } catch {}
  }, [theme]);
  const toggleTheme = () => setTheme((t) => (t === "dark" ? "light" : "dark"));
  const themeLabel = theme === "dark" ? "浅色" : "深色";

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
  const [tagId, setTagId] = useState("");
  const [showTags, setShowTags] = useState(false);

  const [pages, setPages] = useState<PageSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState("");

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Page | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [readerTab, setReaderTab] = useState<"excerpts" | "article">("article");
  const [copiedArticleNotice, setCopiedArticleNotice] = useState("");
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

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
      .listPages({ q: debouncedQuery, categoryId, tagId, limit: 30, offset: 0 })
      .then((res) => {
        if (!active) return;
        setPages(res.pages);
        setTotal(res.total);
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
  }, [user, debouncedQuery, categoryId, tagId]);

  useEffect(() => {
    if (!user || !selectedId) {
      setDetail(null);
      setDetailError("");
      return;
    }
    let active = true;
    setLoadingDetail(true);
    setDetailError("");
    void webApi
      .getPage(selectedId)
      .then((res) => {
        if (active) {
          setDetail(res.data);
          setReaderTab(res.data.article ? "article" : "excerpts");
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
    await webApi.logout().catch(() => {});
    setUser(null);
    setPages([]);
    setDetail(null);
    setSelectedId(null);
  }

  async function loadMore() {
    if (loadingList || pages.length >= total) return;
    setLoadingList(true);
    try {
      const res = await webApi.listPages({
        q: debouncedQuery,
        categoryId,
        tagId,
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
        <header className="topbar">
          <button className="btn ghost" onClick={() => setShowMyShares(false)}>
            返回列表
          </button>
          <span className="topbar-title">我的分享</span>
          <div className="topbar-actions">
            <button className="btn ghost" onClick={toggleTheme}>
              {themeLabel}
            </button>
            <button className="btn ghost" onClick={() => void handleLogout()}>
              退出
            </button>
          </div>
        </header>
        <main className="content">
          {loadingShares && <p className="muted">加载中...</p>}
          {sharesError && <p className="error">{sharesError}</p>}
          {!loadingShares && myShares.length === 0 && (
            <p className="muted">尚未创建任何分享链接。进入任意文章详情页点击「分享」即可生成。</p>
          )}
          <div className="page-list">
            {myShares.map((s) => (
              <div key={s.id} className="page-card">
                <div className="share-panel-row">
                  <h2 className="card-title">{s.title || "未命名网页"}</h2>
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
      </div>
    );
  }

  if (selectedId) {
    return (
      <div className="shell detail-view">
        <header className="topbar">
          <button className="btn ghost" onClick={() => setSelectedId(null)}>
            返回列表
          </button>
          <span className="topbar-title">摘录详情</span>
          <div className="topbar-actions">
            {detail && (
              <button
                className={`btn ${shareMode ? "primary" : "ghost"}`}
                onClick={() => {
                  setShareMode((v) => !v);
                  setShareError("");
                  setCreatedShare(null);
                }}
              >
                {shareMode ? "取消分享" : "分享"}
              </button>
            )}
            <button className="btn ghost" onClick={toggleTheme}>
              {themeLabel}
            </button>
            <button className="btn ghost" onClick={() => void handleLogout()}>
              退出
            </button>
          </div>
        </header>

        <main className="content">
          {loadingDetail && <p className="muted">加载中...</p>}
          {detailError && <p className="error">{detailError}</p>}
          {detail && (
            <div className={`reader-layout ${!shareMode && readerTab === "article" && (detail.annotations.length > 0 || (detail.videoMarks?.length ?? 0) > 0) ? "has-aside" : ""}`}>
            <article className="reader">
              <h1 className="reader-title">{detail.title}</h1>
              <div className="reader-meta">
                <a href={detail.url} target="_blank" rel="noopener noreferrer" className="origin-link">
                  {formatHost(detail.url)} · 打开原网页
                </a>
                <span className="muted">{formatDate(detail.updatedAt)}</span>
              </div>
              <div className="pill-row">
                <span className="pill cat">
                  {categoryNameMap.get(detail.categoryId ?? "") || detail.category || "未分类"}
                </span>
                {(detail.tagIds ?? []).map((tid) => (
                  <span className="pill" key={tid}>
                    #{tagNameMap.get(tid) || tid}
                  </span>
                ))}
                {detail.rating && <span className="pill rating">评分 {detail.rating}/5</span>}
              </div>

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

              {!shareMode && (
                <div className="reader-tabs" role="tablist" aria-label="阅读模式切换">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={readerTab === "article"}
                    className={`reader-tab ${readerTab === "article" ? "active" : ""}`}
                    onClick={() => setReaderTab("article")}
                  >
                    {detail.article ? "全文" : "全文（未保存）"}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={readerTab === "excerpts"}
                    className={`reader-tab ${readerTab === "excerpts" ? "active" : ""}`}
                    onClick={() => setReaderTab("excerpts")}
                  >
                    摘录（{detail.annotations.length + (detail.videoMarks?.length ?? 0)}）
                  </button>
                </div>
              )}

              {(shareMode || readerTab === "excerpts") ? (
                <>
                  {detail.comment && (
                    <section className="comment-box">
                      <h2>网页评论</h2>
                      <p className="prewrap">{detail.comment}</p>
                    </section>
                  )}

                  <section className="marks-section">
                    <h2>高亮与批注（{detail.annotations.length}）</h2>
                    {detail.annotations.length === 0 && <p className="muted">暂无文字或图片批注。</p>}
                    {detail.annotations.map((m) => {
                      const info = colorInfo(m.color);
                      const img = mediaUrl(m.imagePath);
                      return (
                        <div
                          className="mark-card"
                          key={m.id}
                          style={{ borderLeftColor: info.hex }}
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
                          {m.note && <p className="mark-note prewrap">{m.note}</p>}
                        </div>
                      );
                    })}
                  </section>

                  {(detail.videoMarks?.length ?? 0) > 0 && (
                    <section className="marks-section">
                      <h2>视频标注（{detail.videoMarks!.length}）</h2>
                      {detail.videoMarks!.map((vm) => {
                        const info = colorInfo(vm.color);
                        const img = mediaUrl(vm.imagePath);
                        return (
                          <div
                            className="mark-card"
                            key={vm.id}
                            style={{ borderLeftColor: info.hex }}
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
                            {vm.note && <p className="mark-note prewrap">{vm.note}</p>}
                          </div>
                        );
                      })}
                    </section>
                  )}
                </>
              ) : detail.article ? (
                <section className="article-section">
                  <div className="article-meta-bar">
                    <div className="article-meta-info">
                      {detail.article.author && <span>作者：{detail.article.author}</span>}
                      {detail.article.published && <span>发布：{detail.article.published}</span>}
                      <span>保存于 {formatDate(detail.article.savedAt)}</span>
                      {typeof detail.article.wordCount === "number" && detail.article.wordCount > 0 && (
                        <span>约 {detail.article.wordCount} 字</span>
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn ghost"
                      onClick={() => {
                        const md = `# ${detail.title}\n\n来源：${detail.url}\n\n${detail.article!.markdown}\n`;
                        void navigator.clipboard
                          .writeText(md)
                          .then(() => {
                            setCopiedArticleNotice("已复制 Markdown");
                            setTimeout(() => setCopiedArticleNotice(""), 2500);
                          })
                          .catch(() => setCopiedArticleNotice("复制失败"));
                      }}
                    >
                      {copiedArticleNotice || "复制 Markdown"}
                    </button>
                  </div>
                  {detail.comment && (
                    <section className="comment-box">
                      <h2>网页评论</h2>
                      <p className="prewrap">{detail.comment}</p>
                    </section>
                  )}
                  <ArticleMarkdown
                    markdown={detail.article.markdown}
                    onImageClick={(src) => setLightboxSrc(src)}
                  />
                </section>
              ) : (
                <section className="article-empty">
                  <p>此网页尚未保存全文快照。</p>
                  <p className="muted small">
                    在电脑浏览器打开原网页后，点击插件侧边栏的「保存全文」按钮，即可将正文与当前高亮、批注同步到此处离线阅读。
                  </p>
                </section>
              )}
            </article>
            {!shareMode && readerTab === "article" && (detail.annotations.length > 0 || (detail.videoMarks?.length ?? 0) > 0) && (
              <aside className="reader-aside" aria-label="摘录速览">
                <div className="reader-aside-head">
                  <h2>摘录速览（{detail.annotations.length + (detail.videoMarks?.length ?? 0)}）</h2>
                  <button type="button" className="link-btn" onClick={() => setReaderTab("excerpts")}>
                    全部摘录
                  </button>
                </div>
                <div className="reader-aside-list">
                  {detail.annotations.map((m) => {
                    const info = colorInfo(m.color);
                    return (
                      <div className="mark-card compact-card" key={m.id} style={{ borderLeftColor: info.hex }}>
                        <blockquote className="mark-quote prewrap">{m.text}</blockquote>
                        {m.note && <p className="mark-note prewrap">{m.note}</p>}
                      </div>
                    );
                  })}
                  {(detail.videoMarks ?? []).map((vm) => {
                    const info = colorInfo(vm.color);
                    return (
                      <div className="mark-card compact-card" key={vm.id} style={{ borderLeftColor: info.hex }}>
                        <div className="video-meta">
                          <span className="pill">{formatTime(vm.time)}</span>
                          <span className="muted">{vm.kind}</span>
                        </div>
                        {vm.text && <blockquote className="mark-quote prewrap">{vm.text}</blockquote>}
                        {vm.note && <p className="mark-note prewrap">{vm.note}</p>}
                      </div>
                    );
                  })}
                </div>
              </aside>
            )}
            </div>
          )}
        </main>

        {lightboxSrc && (
          <div className="lightbox" onClick={() => setLightboxSrc(null)} role="dialog" aria-label="图片预览">
            <img src={lightboxSrc} alt="放大预览" />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand-inline">
          <strong>LocalMark</strong>
          <span className="muted small">{user.displayName || user.email}</span>
        </div>
        <div className="topbar-actions">
          <button className="btn ghost" onClick={toggleTheme}>
            {themeLabel}
          </button>
          <button className="btn ghost" onClick={() => void openMyShares()}>
            我的分享
          </button>
          <button className="btn ghost" onClick={() => void handleLogout()}>
            退出
          </button>
        </div>
      </header>

      <div className="search-bar-wrap">
        <input
          className="search-input"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索标题、网址、高亮原文或批注..."
          aria-label="搜索摘录"
        />
        {(query || categoryId || tagId) && (
          <button
            className="btn ghost"
            onClick={() => {
              setQuery("");
              setCategoryId("");
              setTagId("");
            }}
          >
            重置
          </button>
        )}
      </div>

      {taxonomy && (
        <div className="filter-area">
          <div className="chip-scroll" role="tablist" aria-label="分类筛选">
            <button
              className={`chip ${categoryId === "" ? "active" : ""}`}
              onClick={() => setCategoryId("")}
            >
              全部分类
            </button>
            {taxonomy.categories.map((c) => (
              <button
                key={c.id}
                className={`chip ${categoryId === c.id ? "active" : ""}`}
                onClick={() => setCategoryId(categoryId === c.id ? "" : c.id)}
              >
                {c.name}
              </button>
            ))}
          </div>
          {taxonomy.tags.length > 0 && (
            <div className="tag-toggle-row">
              <button className="link-btn" onClick={() => setShowTags((v) => !v)}>
                {showTags ? "收起标签筛选" : `按标签筛选（${taxonomy.tags.length}）`}
              </button>
              {tagId && (
                <span className="pill">
                  当前标签：#{tagNameMap.get(tagId) || tagId}
                </span>
              )}
            </div>
          )}
          {showTags && (
            <div className="chip-wrap">
              {taxonomy.tags.map((t) => (
                <button
                  key={t.id}
                  className={`chip small-chip ${tagId === t.id ? "active" : ""}`}
                  onClick={() => setTagId(tagId === t.id ? "" : t.id)}
                >
                  #{t.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <main className="content">
        <div className="list-status">
          <span className="muted small">
            {loadingList && pages.length === 0 ? "正在加载..." : `共 ${total} 篇摘录`}
          </span>
        </div>
        {listError && <p className="error">{listError}</p>}
        <div className="page-list">
          {pages.map((p) => (
            <button key={p.pageId} className="page-card" onClick={() => setSelectedId(p.pageId)}>
              <h2 className="card-title">{p.title || "未命名网页"}</h2>
              <div className="card-meta">
                <span>{formatHost(p.url)}</span>
                <span>{formatDate(p.updatedAt)}</span>
              </div>
              <div className="pill-row">
                {p.categoryId && (
                  <span className="pill cat">
                    {categoryNameMap.get(p.categoryId) || p.categoryId}
                  </span>
                )}
                {p.tags.slice(0, 4).map((tid) => (
                  <span className="pill" key={tid}>
                    #{tagNameMap.get(tid) || tid}
                  </span>
                ))}
                {p.tags.length > 4 && <span className="muted small">+{p.tags.length - 4}</span>}
              </div>
            </button>
          ))}
        </div>
        {pages.length < total && (
          <div className="load-more">
            <button className="btn" disabled={loadingList} onClick={() => void loadMore()}>
              {loadingList ? "加载中..." : `加载更多（${pages.length}/${total}）`}
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
