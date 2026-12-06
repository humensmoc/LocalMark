import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { colorInfo, type Color } from "../../src/model";
import {
  webApi,
  type AnnotationThread,
  type PageDetailResponse,
  type ThreadStatus,
} from "./api";
import {
  ArticleMarkdown,
  extractMarkdownOutline,
  formatOutlineNumber,
} from "./ArticleMarkdown";
import {
  buildReaderStyleVars,
  FONT_SCALE_MAX,
  FONT_SCALE_MIN,
  FONT_SCALE_STEP,
  loadReaderStyleSettings,
  loadReaderToggleSettings,
  normalizeReaderStyleSettings,
  READER_STYLE_DEFAULTS,
  READER_STYLE_GROUPS,
  saveReaderStyleSettings,
  saveReaderToggleSettings,
  type ReaderStyleSettings,
  type ReaderToggleSettings,
} from "./readerSettings";

type Props = {
  detail: PageDetailResponse;
  onBack: () => void;
  onImageClick?: (src: string) => void;
  onThreadsChanged?: () => void;
};

type SelectionDraft = {
  quoteText: string;
  headingContext: string;
  color: Color;
  question: string;
  needAi: boolean;
  top: number;
  left: number;
};

const PALETTE: Color[] = ["yellow", "green", "blue", "pink", "purple"];

const STATUS_LABELS: Record<ThreadStatus, string> = {
  note: "笔记",
  open: "待 AI 回复",
  pending_review: "待我验收",
  resolved: "已解决",
};

const SOURCE_LABELS: Record<string, string> = {
  web: "网页",
  video_transcript: "视频整理稿",
  podcast_transcript: "播客文字稿",
  markdown_doc: "本地 Markdown",
};

function safeHex(color?: string): string {
  try {
    return colorInfo((color || "yellow") as Color).hex;
  } catch {
    return "#ffe68b";
  }
}

function formatTimeShort(ts: number): string {
  const d = new Date(ts * 1000);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function readBoolStorage(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {}
  return fallback;
}

function findHeadingContextForNode(container: HTMLElement, node: Node | null): string {
  if (!node) return "";
  const headings = Array.from(container.querySelectorAll<HTMLElement>("[data-heading-text]"));
  if (headings.length === 0) return "";
  let last = "";
  for (const h of headings) {
    const pos = h.compareDocumentPosition(node);
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING || h.contains(node)) {
      last = h.dataset.headingText || h.textContent?.trim() || "";
    } else {
      break;
    }
  }
  return last;
}

export function DocumentReader({ detail, onBack, onImageClick, onThreadsChanged }: Props) {
  const markdown = useMemo(() => {
    if (detail.markdownBody && detail.markdownBody.trim()) return detail.markdownBody;
    if (detail.data?.article?.markdown) return detail.data.article.markdown;
    return "";
  }, [detail]);

  const toc = useMemo(() => extractMarkdownOutline(markdown), [markdown]);

  const [tocOpen, setTocOpen] = useState<boolean>(() =>
    readBoolStorage("localmark-reader-toc-open", true),
  );
  const [threadsOpen, setThreadsOpen] = useState<boolean>(() =>
    readBoolStorage("localmark-reader-threads-open", true),
  );
  const [activeHeadingId, setActiveHeadingId] = useState<string>(toc[0]?.id ?? "");

  // Markdown Reader compatible style & toggle settings
  const [readerToggles, setReaderToggles] = useState<ReaderToggleSettings>(() =>
    loadReaderToggleSettings(),
  );
  const [readerStyle, setReaderStyle] = useState<ReaderStyleSettings>(() =>
    loadReaderStyleSettings(),
  );
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const [styleModalOpen, setStyleModalOpen] = useState(false);
  const [styleBackup, setStyleBackup] = useState<ReaderStyleSettings | null>(null);
  const settingsWrapRef = useRef<HTMLDivElement | null>(null);

  const [threads, setThreads] = useState<AnnotationThread[]>([]);
  const [threadsLoading, setThreadsLoading] = useState(false);
  const [threadsError, setThreadsError] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | ThreadStatus>("all");
  const [expandedThreadId, setExpandedThreadId] = useState<string | null>(null);
  const [followUpInputs, setFollowUpInputs] = useState<Record<string, string>>({});
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  const [draft, setDraft] = useState<SelectionDraft | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);

  const contentRef = useRef<HTMLDivElement | null>(null);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem("localmark-reader-toc-open", String(tocOpen));
    } catch {}
  }, [tocOpen]);

  useEffect(() => {
    try {
      window.localStorage.setItem("localmark-reader-threads-open", String(threadsOpen));
    } catch {}
  }, [threadsOpen]);

  useEffect(() => {
    saveReaderToggleSettings(readerToggles);
  }, [readerToggles]);

  useEffect(() => {
    if (!settingsMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (settingsWrapRef.current && !settingsWrapRef.current.contains(e.target as Node)) {
        setSettingsMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [settingsMenuOpen]);

  const readerCssVars = useMemo(
    () => buildReaderStyleVars(readerToggles, readerStyle) as React.CSSProperties,
    [readerToggles, readerStyle],
  );

  const shellClassName = useMemo(() => {
    const cls = ["lm-reader-shell"];
    if (readerToggles.headingFontScale) cls.push("heading-font-scale");
    if (readerToggles.rainbowHeadingColors) cls.push("rainbow-headings");
    if (readerToggles.showContentNumbers) cls.push("show-content-numbers");
    if (readerToggles.showTocNumbers) cls.push("show-toc-numbers");
    return cls.join(" ");
  }, [readerToggles]);

  const stepFontScale = (delta: number) => {
    setReaderToggles((prev) => {
      const next = Math.round((prev.fontScale + delta) * 10) / 10;
      const clamped = Math.min(FONT_SCALE_MAX, Math.max(FONT_SCALE_MIN, next));
      return { ...prev, fontScale: clamped };
    });
  };

  const openStyleModal = () => {
    setSettingsMenuOpen(false);
    setStyleBackup({ ...readerStyle });
    setStyleModalOpen(true);
  };

  const cancelStyleModal = () => {
    if (styleBackup) setReaderStyle(styleBackup);
    setStyleBackup(null);
    setStyleModalOpen(false);
  };

  const saveStyleModal = () => {
    const normalized = normalizeReaderStyleSettings(readerStyle);
    setReaderStyle(normalized);
    saveReaderStyleSettings(normalized);
    setStyleBackup(null);
    setStyleModalOpen(false);
  };

  const resetStyleDefaults = () => {
    const defaults = { ...READER_STYLE_DEFAULTS };
    setReaderStyle(defaults);
  };

  const loadThreads = useCallback(async () => {
    setThreadsLoading(true);
    setThreadsError("");
    try {
      const res = await webApi.listThreads({ pageId: detail.pageId, limit: 200 });
      setThreads(res.threads);
      if (res.threads.length > 0 && !expandedThreadId) {
        setExpandedThreadId(res.threads[0].id);
      }
    } catch (err) {
      setThreadsError(err instanceof Error ? err.message : "加载标注线程失败");
    } finally {
      setThreadsLoading(false);
    }
  }, [detail.pageId]);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);

  // IntersectionObserver for active TOC heading
  useEffect(() => {
    const container = contentRef.current;
    if (!container || toc.length === 0) return;
    const headings = toc
      .map((item) => document.getElementById(item.id))
      .filter((el): el is HTMLElement => Boolean(el));
    if (headings.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          setActiveHeadingId(visible[0].target.id);
        }
      },
      { rootMargin: "-64px 0px -70% 0px", threshold: 0.1 },
    );
    headings.forEach((h) => observer.observe(h));
    return () => observer.disconnect();
  }, [toc, markdown]);

  const handleContentMouseUp = () => {
    const container = contentRef.current;
    if (!container) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const text = sel.toString().trim();
    if (!text) return;
    const range = sel.getRangeAt(0);
    if (!container.contains(range.commonAncestorContainer)) return;

    const rect = range.getBoundingClientRect();
    const headingContext = findHeadingContextForNode(container, range.startContainer);
    const viewportW = window.innerWidth;
    const composerW = 320;
    const left = Math.max(
      12,
      Math.min(rect.left + rect.width / 2 - composerW / 2, viewportW - composerW - 12),
    );
    const top = Math.min(window.innerHeight - 240, Math.max(64, rect.bottom + 10));

    setDraft({
      quoteText: text.slice(0, 4000),
      headingContext,
      color: "yellow",
      question: "",
      needAi: false,
      top,
      left,
    });
    setTimeout(() => composerInputRef.current?.focus(), 0);
  };

  const handleSaveDraft = async (forceNeedAi?: boolean) => {
    if (!draft || savingDraft) return;
    const needAi = forceNeedAi ?? draft.needAi;
    setSavingDraft(true);
    try {
      const created = await webApi.createThread({
        pageId: detail.pageId,
        quoteText: draft.quoteText,
        headingContext: draft.headingContext,
        color: draft.color,
        question: draft.question.trim(),
        needAi,
      });
      setThreads((prev) => [created, ...prev]);
      setExpandedThreadId(created.id);
      setThreadsOpen(true);
      setDraft(null);
      window.getSelection()?.removeAllRanges();
      onThreadsChanged?.();
    } catch (err) {
      setThreadsError(err instanceof Error ? err.message : "保存标注失败");
    } finally {
      setSavingDraft(false);
    }
  };

  const handleFollowUp = async (threadId: string) => {
    const text = (followUpInputs[threadId] || "").trim();
    if (!text || submittingId) return;
    setSubmittingId(threadId);
    try {
      const res = await webApi.addThreadReply(threadId, {
        role: "user",
        bodyMarkdown: text,
      });
      setThreads((prev) => prev.map((t) => (t.id === threadId ? res.thread : t)));
      setFollowUpInputs((prev) => ({ ...prev, [threadId]: "" }));
      onThreadsChanged?.();
    } catch (err) {
      setThreadsError(err instanceof Error ? err.message : "发送追问失败");
    } finally {
      setSubmittingId(null);
    }
  };

  const handlePatchStatus = async (threadId: string, status: ThreadStatus) => {
    if (submittingId) return;
    setSubmittingId(threadId);
    try {
      const updated = await webApi.patchThread(threadId, { status });
      setThreads((prev) => prev.map((t) => (t.id === threadId ? updated : t)));
      onThreadsChanged?.();
    } catch (err) {
      setThreadsError(err instanceof Error ? err.message : "更新状态失败");
    } finally {
      setSubmittingId(null);
    }
  };

  const handleDeleteThread = async (threadId: string) => {
    if (submittingId) return;
    setSubmittingId(threadId);
    try {
      await webApi.deleteThread(threadId);
      setThreads((prev) => prev.filter((t) => t.id !== threadId));
      if (expandedThreadId === threadId) setExpandedThreadId(null);
      onThreadsChanged?.();
    } catch (err) {
      setThreadsError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setSubmittingId(null);
    }
  };

  const scrollToHeading = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      setActiveHeadingId(id);
    }
  };

  const filteredThreads = useMemo(() => {
    if (statusFilter === "all") return threads;
    return threads.filter((t) => t.status === statusFilter);
  }, [threads, statusFilter]);

  const counts = useMemo(() => {
    const c = { all: threads.length, open: 0, pending_review: 0, resolved: 0, note: 0 };
    for (const t of threads) {
      if (t.status in c) c[t.status as keyof typeof c]++;
    }
    return c;
  }, [threads]);

  const hasExternalUrl =
    Boolean(detail.url) &&
    /^https?:\/\//.test(detail.url) &&
    !detail.url.startsWith("https://localmark.local/");

  const sourceLabel = SOURCE_LABELS[detail.sourceType || "web"] || "文档";
  const originLabel =
    detail.docOrigin === "ai_generated"
      ? "AI 生成"
      : detail.docOrigin === "handwritten"
        ? "手写笔记"
        : detail.docOrigin === "xiaoyuzhou"
          ? "小宇宙"
          : detail.docOrigin === "gcores"
            ? "机核"
            : detail.docOrigin === "apple_podcasts"
              ? "Apple Podcasts"
              : detail.docOrigin || "";

  return (
    <div className={shellClassName} style={readerCssVars}>
      <header className="lm-reader-topbar">
        <div className="lm-reader-topbar-left">
          <button type="button" className="lm-reader-btn" onClick={onBack}>
            返回列表
          </button>
          <button
            type="button"
            className={`lm-reader-btn${tocOpen ? " active" : ""}`}
            onClick={() => setTocOpen((v) => !v)}
            title="折叠/展开目录"
          >
            目录 ({toc.length})
          </button>
        </div>

        <div className="lm-reader-topbar-center">
          <span className="lm-reader-source-pill">{sourceLabel}</span>
          {originLabel && <span className="lm-reader-origin-pill">{originLabel}</span>}
          <h1 className="lm-reader-doc-title" title={detail.title}>
            {detail.title}
          </h1>
        </div>

        <div className="lm-reader-topbar-right">
          {hasExternalUrl && (
            <a
              className="lm-reader-btn"
              href={detail.url}
              target="_blank"
              rel="noreferrer"
            >
              {detail.sourceType === "podcast_transcript"
                ? "打开原单集"
                : detail.sourceType === "video_transcript"
                  ? "打开原视频"
                  : "打开原网页"}
            </a>
          )}
          <div className="lm-reader-settings-wrap" ref={settingsWrapRef}>
            <button
              type="button"
              className={`lm-reader-btn${settingsMenuOpen ? " active" : ""}`}
              onClick={() => setSettingsMenuOpen((v) => !v)}
              title="阅读样式设置"
              aria-expanded={settingsMenuOpen}
            >
              阅读设置
            </button>
            {settingsMenuOpen && (
              <div className="reader-settings-panel lm-reader-settings-popover" role="dialog" aria-label="阅读设置">
                <section className="reader-settings-group">
                  <h2 className="reader-settings-label">字号</h2>
                  <div className="reader-settings-control">
                    <button
                      type="button"
                      aria-label="缩小字号"
                      disabled={readerToggles.fontScale <= FONT_SCALE_MIN}
                      onClick={() => stepFontScale(-FONT_SCALE_STEP)}
                    >
                      −
                    </button>
                    <span className="reader-settings-value">
                      {Math.round(readerToggles.fontScale * 100)}%
                    </span>
                    <button
                      type="button"
                      aria-label="放大字号"
                      disabled={readerToggles.fontScale >= FONT_SCALE_MAX}
                      onClick={() => stepFontScale(FONT_SCALE_STEP)}
                    >
                      +
                    </button>
                  </div>
                  <button
                    type="button"
                    className="reader-settings-action"
                    onClick={openStyleModal}
                  >
                    自定义阅读样式…
                  </button>
                </section>

                <section className="reader-settings-group">
                  <h2 className="reader-settings-label">标题</h2>
                  <label className="reader-settings-switch">
                    <span>显示目录编号</span>
                    <input
                      type="checkbox"
                      checked={readerToggles.showTocNumbers}
                      onChange={(e) =>
                        setReaderToggles((prev) => ({ ...prev, showTocNumbers: e.target.checked }))
                      }
                    />
                    <span className="reader-settings-switch-ui" aria-hidden="true" />
                  </label>
                  <label className="reader-settings-switch">
                    <span>显示正文编号</span>
                    <input
                      type="checkbox"
                      checked={readerToggles.showContentNumbers}
                      onChange={(e) =>
                        setReaderToggles((prev) => ({
                          ...prev,
                          showContentNumbers: e.target.checked,
                        }))
                      }
                    />
                    <span className="reader-settings-switch-ui" aria-hidden="true" />
                  </label>
                  <label className="reader-settings-switch">
                    <span>标题逐级缩小</span>
                    <input
                      type="checkbox"
                      checked={readerToggles.headingFontScale}
                      onChange={(e) =>
                        setReaderToggles((prev) => ({
                          ...prev,
                          headingFontScale: e.target.checked,
                        }))
                      }
                    />
                    <span className="reader-settings-switch-ui" aria-hidden="true" />
                  </label>
                  <label className="reader-settings-switch">
                    <span>彩虹标题颜色</span>
                    <input
                      type="checkbox"
                      checked={readerToggles.rainbowHeadingColors}
                      onChange={(e) =>
                        setReaderToggles((prev) => ({
                          ...prev,
                          rainbowHeadingColors: e.target.checked,
                        }))
                      }
                    />
                    <span className="reader-settings-switch-ui" aria-hidden="true" />
                  </label>
                </section>
              </div>
            )}
          </div>
          <button
            type="button"
            className="lm-reader-btn"
            onClick={() => void loadThreads()}
            disabled={threadsLoading}
            title="刷新 AI 回复"
          >
            {threadsLoading ? "刷新中…" : "刷新线程"}
          </button>
          <button
            type="button"
            className={`lm-reader-btn${threadsOpen ? " active" : ""}`}
            onClick={() => setThreadsOpen((v) => !v)}
            title="折叠/展开标注与 AI 追问栏"
          >
            标注与追问 ({threads.length})
          </button>
        </div>
      </header>

      <div
        className={`lm-reader-grid${tocOpen ? " has-toc" : ""}${threadsOpen ? " has-threads" : ""}`}
      >
        {tocOpen && (
          <aside className="lm-reader-toc" aria-label="文档目录">
            <div className="lm-reader-pane-head">
              <span>目录</span>
            </div>
            {toc.length === 0 ? (
              <p className="lm-reader-empty">本文档暂无标题目录</p>
            ) : (
              <nav className="lm-reader-toc-list toc">
                {toc.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`lm-reader-toc-item toc-heading level-${item.level}${activeHeadingId === item.id ? " active toc-active" : ""}`}
                    onClick={() => scrollToHeading(item.id)}
                    title={item.text}
                  >
                    {readerToggles.showTocNumbers && item.outlineNumber && (
                      <span className="outline-number">
                        {formatOutlineNumber(item.outlineNumber)}
                      </span>
                    )}
                    <span className="outline-text">
                      {item.outlineNumber ? item.cleanText : item.text}
                    </span>
                  </button>
                ))}
              </nav>
            )}
          </aside>
        )}

        <main className="lm-reader-main report-content" onMouseUp={handleContentMouseUp}>
          <div className="lm-reader-article-wrap" ref={contentRef}>
            {detail.sourcePath && (
              <div className="lm-reader-path-bar">
                <span>来源路径：{detail.sourcePath}</span>
                <span className="lm-reader-hint">划选任意正文即可高亮、批注或发起 AI 追问</span>
              </div>
            )}
            {!detail.sourcePath && (
              <div className="lm-reader-path-bar">
                <span className="lm-reader-hint">划选任意正文即可高亮、批注或发起 AI 追问</span>
              </div>
            )}

            {markdown ? (
              <ArticleMarkdown
                markdown={markdown}
                annotations={detail.data?.annotations || []}
                videoMarks={detail.data?.videoMarks || []}
                onImageClick={onImageClick}
                showContentNumbers={readerToggles.showContentNumbers}
              />
            ) : (
              <div className="lm-reader-empty-body">
                <p>当前条目暂无全文 Markdown 正文。</p>
                {hasExternalUrl && (
                  <a href={detail.url} target="_blank" rel="noreferrer">
                    前往原链接查看
                  </a>
                )}
              </div>
            )}
          </div>
        </main>

        {threadsOpen && (
          <aside className="lm-reader-threads" aria-label="标注与 AI 追问">
            <div className="lm-reader-pane-head">
              <span>标注与 AI 追问</span>
              <span className="lm-reader-badge-group">
                {counts.open > 0 && <em className="badge open">待答 {counts.open}</em>}
                {counts.pending_review > 0 && (
                  <em className="badge review">待验 {counts.pending_review}</em>
                )}
              </span>
            </div>

            <div className="lm-reader-thread-tabs">
              {(["all", "open", "pending_review", "resolved", "note"] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`lm-reader-tab${statusFilter === st ? " active" : ""}`}
                  onClick={() => setStatusFilter(st)}
                >
                  {st === "all" ? "全部" : STATUS_LABELS[st]} ({counts[st]})
                </button>
              ))}
            </div>

            {threadsError && <div className="lm-reader-error">{threadsError}</div>}

            <div className="lm-reader-thread-list">
              {filteredThreads.length === 0 ? (
                <p className="lm-reader-empty">
                  {threads.length === 0
                    ? "划选左侧正文文字即可创建标注或向 AI 提问。"
                    : "当前状态下暂无标注线程。"}
                </p>
              ) : (
                filteredThreads.map((t) => {
                  const isOpen = expandedThreadId === t.id;
                  const hex = safeHex(t.color);
                  return (
                    <article
                      key={t.id}
                      className={`lm-thread-card status-${t.status}${isOpen ? " expanded" : ""}`}
                      style={{ "--thread-color": hex } as React.CSSProperties}
                    >
                      <div
                        className="lm-thread-head"
                        onClick={() => setExpandedThreadId(isOpen ? null : t.id)}
                      >
                        <div className="lm-thread-meta">
                          <span className={`lm-thread-status status-${t.status}`}>
                            {STATUS_LABELS[t.status]}
                          </span>
                          {t.headingContext && (
                            <span className="lm-thread-heading" title={t.headingContext}>
                              {t.headingContext}
                            </span>
                          )}
                        </div>
                        {t.quoteText && (
                          <blockquote className="lm-thread-quote">{t.quoteText}</blockquote>
                        )}
                        {t.question && <p className="lm-thread-question">{t.question}</p>}
                        <div className="lm-thread-foot">
                          <span>{t.replies.length} 条回复</span>
                          <span>{formatTimeShort(t.updatedAt)}</span>
                        </div>
                      </div>

                      {isOpen && (
                        <div className="lm-thread-body">
                          {t.replies.length > 0 && (
                            <div className="lm-thread-replies">
                              {t.replies.map((r) => (
                                <div key={r.id} className={`lm-reply-item role-${r.role}`}>
                                  <div className="lm-reply-meta">
                                    <strong>{r.role === "assistant" ? "AI 解答" : "继续追问"}</strong>
                                    {r.modelName && (
                                      <span className="lm-reply-model">{r.modelName}</span>
                                    )}
                                    <span>{formatTimeShort(r.createdAt)}</span>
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
                              placeholder="继续追问（提交后将自动进入待 AI 回复队列）…"
                              value={followUpInputs[t.id] || ""}
                              onChange={(e) =>
                                setFollowUpInputs((prev) => ({ ...prev, [t.id]: e.target.value }))
                              }
                              onKeyDown={(e) => {
                                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                                  e.preventDefault();
                                  void handleFollowUp(t.id);
                                }
                              }}
                            />
                            <div className="lm-thread-actions">
                              <button
                                type="button"
                                className="lm-reader-btn primary"
                                disabled={
                                  submittingId === t.id || !(followUpInputs[t.id] || "").trim()
                                }
                                onClick={() => void handleFollowUp(t.id)}
                              >
                                发送追问
                              </button>
                              {t.status !== "resolved" ? (
                                <button
                                  type="button"
                                  className="lm-reader-btn success"
                                  disabled={submittingId === t.id}
                                  onClick={() => void handlePatchStatus(t.id, "resolved")}
                                >
                                  确认验收
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="lm-reader-btn"
                                  disabled={submittingId === t.id}
                                  onClick={() => void handlePatchStatus(t.id, "open")}
                                >
                                  重新打开
                                </button>
                              )}
                              {t.status === "note" && (
                                <button
                                  type="button"
                                  className="lm-reader-btn"
                                  disabled={submittingId === t.id}
                                  onClick={() => void handlePatchStatus(t.id, "open")}
                                >
                                  交给 AI
                                </button>
                              )}
                              <button
                                type="button"
                                className="lm-reader-btn danger"
                                disabled={submittingId === t.id}
                                onClick={() => void handleDeleteThread(t.id)}
                              >
                                删除
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          </aside>
        )}
      </div>

      {styleModalOpen && (
        <div
          className="reader-style-dialog-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="自定义阅读样式"
          onClick={(e) => {
            if (e.target === e.currentTarget) cancelStyleModal();
          }}
        >
          <div className="reader-style-card">
            <div className="reader-style-header">
              <div>
                <h2>自定义阅读样式</h2>
                <p>与 Markdown Reader 同源的排版参数，修改时实时预览，保存后保存在本地浏览器。</p>
              </div>
              <button
                type="button"
                className="reader-style-close"
                aria-label="关闭"
                onClick={cancelStyleModal}
              >
                ×
              </button>
            </div>

            {READER_STYLE_GROUPS.map((group) => (
              <section className="reader-style-group" key={group.title}>
                <h3>{group.title}</h3>
                <div className="reader-style-grid">
                  {group.fields.map((field) => (
                    <label className="reader-style-field" key={field.key}>
                      <span>{field.label}</span>
                      <span className="reader-style-input-wrap">
                        <input
                          type="number"
                          min={field.min}
                          max={field.max}
                          step={field.step}
                          value={readerStyle[field.key]}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (Number.isFinite(val)) {
                              setReaderStyle((prev) => ({ ...prev, [field.key]: val }));
                            }
                          }}
                        />
                        <span>{field.unit}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </section>
            ))}

            <div className="reader-style-actions">
              <button type="button" onClick={resetStyleDefaults}>
                恢复默认
              </button>
              <span className="reader-style-actions-spacer" />
              <button type="button" onClick={cancelStyleModal}>
                取消
              </button>
              <button type="button" className="primary" onClick={saveStyleModal}>
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      {draft && (
        <div
          className="lm-selection-composer"
          style={{ top: `${draft.top}px`, left: `${draft.left}px` }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="lm-composer-colors">
            {PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                className={`lm-color-dot${draft.color === c ? " active" : ""}`}
                style={{ backgroundColor: safeHex(c) }}
                aria-label={`选择颜色 ${c}`}
                onClick={() => setDraft((prev) => (prev ? { ...prev, color: c } : null))}
              />
            ))}
            <button
              type="button"
              className="lm-composer-close"
              onClick={() => setDraft(null)}
              aria-label="关闭"
            >
              ×
            </button>
          </div>
          <div className="lm-composer-quote" title={draft.quoteText}>
            {draft.quoteText.slice(0, 140)}
            {draft.quoteText.length > 140 ? "…" : ""}
          </div>
          <textarea
            ref={composerInputRef}
            rows={3}
            placeholder="输入批注或向 AI 提问（Enter 保存笔记，Cmd/Ctrl+Enter 交给 AI）…"
            value={draft.question}
            onChange={(e) =>
              setDraft((prev) => (prev ? { ...prev, question: e.target.value } : null))
            }
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setDraft(null);
              } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void handleSaveDraft(true);
              } else if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSaveDraft();
              }
            }}
          />
          <div className="lm-composer-footer">
            <label className="lm-composer-ai-toggle">
              <input
                type="checkbox"
                checked={draft.needAi}
                onChange={(e) =>
                  setDraft((prev) => (prev ? { ...prev, needAi: e.target.checked } : null))
                }
              />
              <span>交给 AI 解答</span>
            </label>
            <button
              type="button"
              className="lm-reader-btn primary"
              disabled={savingDraft}
              onClick={() => void handleSaveDraft()}
            >
              {savingDraft ? "保存中…" : draft.needAi ? "提交 AI 追问" : "保存笔记"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
