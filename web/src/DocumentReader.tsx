import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { colorInfo, inferPageContentStage, type Color, type ContentStage } from "../../src/model";
import { StageChevron } from "../../src/StageChevron";
import {
  webApi,
  type AnnotationThread,
  type DocCleanJob,
  type DocVersionDetail,
  type DocVersionSummary,
  type PageDetailResponse,
  type ThreadStatus,
} from "./api";
import {
  ArticleMarkdown,
  extractMarkdownOutline,
  formatOutlineNumber,
} from "./ArticleMarkdown";
import { resolveAnnotationEditTarget } from "./annotationEdit";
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
  onDocUpdated?: () => void;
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

type EditDraft = {
  targetId: string;
  threadId: string | null;
  annotationId: string;
  quoteText: string;
  headingContext: string;
  color: Color;
  question: string;
  top: number;
  left: number;
};

type RailMark = {
  key: string;
  threadId: string | null;
  annotationId: string;
  quote: string;
  headingContext: string;
  color: string;
  percent: number;
};

const EDIT_PANEL_WIDTH = 320;

function panelPosition(el?: HTMLElement): { top: number; left: number } {
  const rect = el?.getBoundingClientRect();
  if (!rect) {
    return {
      top: Math.max(64, Math.round(window.innerHeight / 2 - 120)),
      left: Math.max(12, Math.round(window.innerWidth / 2 - EDIT_PANEL_WIDTH / 2)),
    };
  }
  return {
    top: Math.min(window.innerHeight - 240, Math.max(64, rect.bottom + 8)),
    left: Math.max(12, Math.min(rect.left, window.innerWidth - EDIT_PANEL_WIDTH - 12)),
  };
}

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

export function DocumentReader({
  detail,
  onBack,
  onImageClick,
  onThreadsChanged,
  onDocUpdated,
}: Props) {
  const baseMarkdown = useMemo(() => {
    if (detail.markdownBody && detail.markdownBody.trim()) return detail.markdownBody;
    if (detail.data?.article?.markdown) return detail.data.article.markdown;
    return "";
  }, [detail]);

  // Document version history & switcher
  const [versions, setVersions] = useState<DocVersionSummary[]>([]);
  const [currentVersionId, setCurrentVersionId] = useState<string>("");
  const [viewingVersionId, setViewingVersionId] = useState<string>("");
  const [viewingVersionDetail, setViewingVersionDetail] = useState<DocVersionDetail | null>(null);
  const [versionMenuOpen, setVersionMenuOpen] = useState(false);
  const [versionBusy, setVersionBusy] = useState(false);
  const versionWrapRef = useRef<HTMLDivElement | null>(null);

  // Universal AI Clean / Re-clean modal & async job
  const [cleanModalOpen, setCleanModalOpen] = useState(false);
  const [cleanInstruction, setCleanInstruction] = useState("");
  const [cleanSubmitting, setCleanSubmitting] = useState(false);
  const [cleanError, setCleanError] = useState("");
  const [activeCleanJob, setActiveCleanJob] = useState<DocCleanJob | null>(null);
  const [cleanNotice, setCleanNotice] = useState("");

  const isPreviewingHistory = Boolean(
    viewingVersionId && currentVersionId && viewingVersionId !== currentVersionId && viewingVersionDetail,
  );

  const markdown = useMemo(() => {
    if (isPreviewingHistory && viewingVersionDetail) {
      return viewingVersionDetail.markdownBody;
    }
    return baseMarkdown;
  }, [isPreviewingHistory, viewingVersionDetail, baseMarkdown]);

  const toc = useMemo(() => extractMarkdownOutline(markdown), [markdown]);

  const [tocOpen, setTocOpen] = useState<boolean>(() =>
    readBoolStorage("localmark-reader-toc-open", true),
  );
  const [threadsOpen, setThreadsOpen] = useState<boolean>(() =>
    readBoolStorage("localmark-reader-threads-open", true),
  );
  const [activeHeadingId, setActiveHeadingId] = useState<string>(toc[0]?.id ?? "");

  // Topbar auto-hide: hidden while reading, revealed when the pointer nears the top
  const [topbarVisible, setTopbarVisible] = useState(
    () => !window.matchMedia("(hover: hover)").matches,
  );
  const topbarRef = useRef<HTMLDivElement | null>(null);
  const topbarHideTimer = useRef<number | null>(null);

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

  const [editDraft, setEditDraft] = useState<EditDraft | null>(null);
  const [editingSaving, setEditingSaving] = useState(false);
  const [editDeleting, setEditDeleting] = useState(false);

  const contentRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const draftPanelRef = useRef<HTMLDivElement | null>(null);
  const editPanelRef = useRef<HTMLDivElement | null>(null);
  const editInputRef = useRef<HTMLTextAreaElement | null>(null);

  const [readProgress, setReadProgress] = useState(0);
  const [railMarks, setRailMarks] = useState<RailMark[]>([]);
  const [hoverRail, setHoverRail] = useState<RailMark | null>(null);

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
    if (!settingsMenuOpen && !versionMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (settingsWrapRef.current && !settingsWrapRef.current.contains(e.target as Node)) {
        setSettingsMenuOpen(false);
      }
      if (versionWrapRef.current && !versionWrapRef.current.contains(e.target as Node)) {
        setVersionMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [settingsMenuOpen, versionMenuOpen]);

  const revealTopbar = useCallback(() => {
    if (topbarHideTimer.current !== null) {
      window.clearTimeout(topbarHideTimer.current);
      topbarHideTimer.current = null;
    }
    setTopbarVisible(true);
  }, []);

  const hideTopbarSoon = useCallback(() => {
    if (settingsMenuOpen || versionMenuOpen) return;
    if (topbarHideTimer.current !== null) window.clearTimeout(topbarHideTimer.current);
    topbarHideTimer.current = window.setTimeout(() => {
      topbarHideTimer.current = null;
      setTopbarVisible(false);
    }, 420);
  }, [settingsMenuOpen, versionMenuOpen]);

  useEffect(() => {
    if (settingsMenuOpen || versionMenuOpen) revealTopbar();
  }, [settingsMenuOpen, versionMenuOpen, revealTopbar]);

  useEffect(() => {
    if (!window.matchMedia("(hover: hover)").matches) return;
    const onPointerMove = (e: PointerEvent) => {
      if (e.clientY <= 36) revealTopbar();
      else if (e.clientY > 96) hideTopbarSoon();
    };
    const onFocusIn = (e: FocusEvent) => {
      if (topbarRef.current?.contains(e.target as Node)) revealTopbar();
    };
    const onFocusOut = (e: FocusEvent) => {
      if (
        topbarRef.current?.contains(e.target as Node) &&
        !topbarRef.current?.contains(e.relatedTarget as Node)
      ) {
        hideTopbarSoon();
      }
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, [revealTopbar, hideTopbarSoon]);

  useEffect(
    () => () => {
      if (topbarHideTimer.current !== null) window.clearTimeout(topbarHideTimer.current);
    },
    [],
  );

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
    if (!topbarVisible) cls.push("topbar-hidden");
    return cls.join(" ");
  }, [readerToggles, topbarVisible]);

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

  const loadVersions = useCallback(async () => {
    try {
      const res = await webApi.listDocVersions(detail.pageId);
      setVersions(res.versions || []);
      setCurrentVersionId(res.currentVersionId || "");
      setViewingVersionId((prev) => {
        if (prev && res.versions?.some((v) => v.id === prev)) return prev;
        return res.currentVersionId || "";
      });
    } catch {
      // non-fatal
    }
  }, [detail.pageId]);

  useEffect(() => {
    setViewingVersionId("");
    setViewingVersionDetail(null);
    setCleanNotice("");
    setCleanError("");
    void loadVersions();
    void webApi
      .listDocCleanJobs(detail.pageId)
      .then((res) => {
        const running = (res.items || []).find(
          (j) => j.status === "queued" || j.status === "running",
        );
        setActiveCleanJob(running || null);
      })
      .catch(() => {
        setActiveCleanJob(null);
      });
  }, [detail.pageId, loadVersions]);

  const selectVersion = useCallback(
    async (versionId: string) => {
      setVersionMenuOpen(false);
      if (!versionId || versionId === currentVersionId) {
        setViewingVersionId(currentVersionId);
        setViewingVersionDetail(null);
        return;
      }
      setVersionBusy(true);
      try {
        const ver = await webApi.getDocVersion(detail.pageId, versionId);
        setViewingVersionId(ver.id);
        setViewingVersionDetail(ver);
      } catch (e) {
        setCleanError(e instanceof Error ? e.message : "加载历史版本失败");
      } finally {
        setVersionBusy(false);
      }
    },
    [currentVersionId, detail.pageId],
  );

  const handleActivateViewingVersion = useCallback(async () => {
    if (!viewingVersionId || viewingVersionId === currentVersionId) return;
    setVersionBusy(true);
    try {
      const res = await webApi.activateDocVersion(detail.pageId, viewingVersionId);
      setVersions(res.versions || []);
      setCurrentVersionId(res.currentVersionId || "");
      setViewingVersionId(res.currentVersionId || "");
      setViewingVersionDetail(null);
      setCleanNotice("已将该历史版本设为当前生效版本。");
      onDocUpdated?.();
      void loadThreads();
    } catch (e) {
      setCleanError(e instanceof Error ? e.message : "切换版本失败");
    } finally {
      setVersionBusy(false);
    }
  }, [viewingVersionId, currentVersionId, detail.pageId, onDocUpdated, loadThreads]);

  const handleStartDocClean = useCallback(async () => {
    setCleanSubmitting(true);
    setCleanError("");
    setCleanNotice("");
    try {
      const baseVid = viewingVersionId || currentVersionId || "";
      const job = await webApi.startDocClean(detail.pageId, {
        instruction: cleanInstruction.trim(),
        baseVersionId: baseVid,
      });
      setActiveCleanJob(job);
      setCleanModalOpen(false);
      setCleanInstruction("");
    } catch (e) {
      setCleanError(e instanceof Error ? e.message : "发起 AI 清洗失败");
    } finally {
      setCleanSubmitting(false);
    }
  }, [detail.pageId, cleanInstruction, viewingVersionId, currentVersionId]);

  useEffect(() => {
    if (
      !activeCleanJob ||
      (activeCleanJob.status !== "queued" && activeCleanJob.status !== "running")
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      void webApi
        .getDocCleanJob(activeCleanJob.jobId)
        .then((next) => {
          setActiveCleanJob(next);
          if (next.status === "done") {
            setViewingVersionId(next.targetVersionId || "");
            setViewingVersionDetail(null);
            setCleanNotice(next.warning || next.stage || "AI 清洗完成，已切换至新版本。");
            void loadVersions();
            void loadThreads();
            onDocUpdated?.();
          } else if (next.status === "error") {
            setCleanError(next.error || "AI 清洗失败");
          }
        })
        .catch(() => {});
    }, 2000);
    return () => window.clearInterval(timer);
  }, [activeCleanJob, loadVersions, loadThreads, onDocUpdated]);

  const currentVersionIndex = useMemo(
    () => versions.findIndex((v) => v.id === (viewingVersionId || currentVersionId)),
    [versions, viewingVersionId, currentVersionId],
  );
  const activeVersionMeta =
    currentVersionIndex >= 0 ? versions[currentVersionIndex] : versions[versions.length - 1] || null;
  const hasCleanedVersion = versions.some((v) => v.stage === "cleaned");
  const readerStage: ContentStage = useMemo(() => {
    const verStage = activeVersionMeta?.stage;
    if (verStage === "cleaned") return 4;
    if (verStage === "markdown") return 3;
    if (verStage === "raw_text") return 2;
    if (verStage === "original") return 1;
    if (detail.contentStage) return detail.contentStage;
    return inferPageContentStage(detail.data, {
      markdownBody: baseMarkdown,
      hasCleanedVersion,
    });
  }, [activeVersionMeta?.stage, detail, baseMarkdown, hasCleanedVersion]);
  const isCleanRunning = Boolean(
    activeCleanJob && (activeCleanJob.status === "queued" || activeCleanJob.status === "running"),
  );
  const displayThreads = useMemo(() => {
    if (!isPreviewingHistory || !viewingVersionDetail?.annotationsSnapshot?.length) {
      return threads;
    }
    const snapMap = new Map(
      viewingVersionDetail.annotationsSnapshot.map((s) => [s.id, s.quote]),
    );
    return threads.map((t) => ({
      ...t,
      quoteText: snapMap.get(t.id) ?? t.quoteText,
    }));
  }, [isPreviewingHistory, viewingVersionDetail, threads]);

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
    setEditDraft(null);
    setTimeout(() => composerInputRef.current?.focus(), 0);
  };

  const handleSaveDraft = async (forceNeedAi?: boolean, overrideColor?: Color) => {
    if (!draft || savingDraft) return;
    const needAi = forceNeedAi ?? draft.needAi;
    const color = overrideColor ?? draft.color;
    setSavingDraft(true);
    try {
      const created = await webApi.createThread({
        pageId: detail.pageId,
        quoteText: draft.quoteText,
        headingContext: draft.headingContext,
        color,
        question: draft.question.trim(),
        needAi,
      });
      setThreads((prev) => [created, ...prev]);
      setExpandedThreadId(created.id);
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

  const scrollToMark = (threadId: string | null, annotationId?: string) => {
    const wrap = contentRef.current;
    if (!wrap) return;
    const esc = (value: string) =>
      typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(value) : value;
    const selector = threadId
      ? `mark[data-thread-id="${esc(threadId)}"]`
      : annotationId
        ? `mark[data-mark-id="${esc(annotationId)}"]`
        : "";
    if (!selector) return;
    const segments = Array.from(wrap.querySelectorAll<HTMLElement>(selector));
    if (segments.length === 0) return;
    segments[0].scrollIntoView({ behavior: "smooth", block: "center" });
    for (const segment of segments) {
      segment.classList.remove("lm-mark-flash");
      void segment.offsetWidth;
      segment.classList.add("lm-mark-flash");
    }
    window.setTimeout(() => {
      for (const segment of segments) segment.classList.remove("lm-mark-flash");
    }, 1500);
  };

  const linkedAnnotationIds = useMemo(() => {
    const s = new Set<string>();
    for (const t of threads) {
      if (t.annotationId) s.add(t.annotationId);
    }
    return s;
  }, [threads]);

  const unlinkedLocalMarks = useMemo(() => {
    const out: Array<{
      id: string;
      kind: "annotation" | "video";
      text: string;
      note: string;
      color: string;
      headingContext: string;
    }> = [];
    for (const a of detail.data?.annotations ?? []) {
      if (linkedAnnotationIds.has(a.id)) continue;
      out.push({
        id: a.id,
        kind: "annotation",
        text: a.text || "",
        note: a.note || "",
        color: a.color || "yellow",
        headingContext: "网页标注",
      });
    }
    for (const vm of detail.data?.videoMarks ?? []) {
      if (linkedAnnotationIds.has(vm.id)) continue;
      const sec = Math.max(0, Math.floor(vm.time || 0));
      const mm = String(Math.floor(sec / 60)).padStart(2, "0");
      const ss = String(sec % 60).padStart(2, "0");
      out.push({
        id: vm.id,
        kind: "video",
        text: vm.text || "",
        note: vm.note || "",
        color: vm.color || "yellow",
        headingContext: `视频时间点 ${mm}:${ss}`,
      });
    }
    return out;
  }, [detail.data, linkedAnnotationIds]);

  // Reading progress of the article (shown on the TOC column background)
  useEffect(() => {
    const main = mainRef.current;
    const wrap = contentRef.current;
    if (!main || !wrap) return;
    let frame = 0;
    const clamp = (value: number) => Math.min(1, Math.max(0, value));
    const update = () => {
      frame = 0;
      const innerScroll = main.scrollHeight > main.clientHeight + 8;
      if (innerScroll) {
        const max = main.scrollHeight - main.clientHeight;
        setReadProgress(max > 8 ? clamp(main.scrollTop / max) : 0);
        return;
      }
      // Window scrolling with the 52px sticky topbar: progress through the article body
      const articleTop = wrap.getBoundingClientRect().top + window.scrollY;
      const start = articleTop - 52;
      const visible = Math.max(120, window.innerHeight - 52);
      const max = Math.max(1, wrap.offsetHeight - visible);
      setReadProgress(clamp((window.scrollY - start) / max));
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    main.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const observer = new ResizeObserver(schedule);
    observer.observe(wrap);
    return () => {
      main.removeEventListener("scroll", schedule);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      observer.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [detail.pageId, markdown]);

  // Map every rendered highlight to a vertical position for the annotation rail
  useEffect(() => {
    const main = mainRef.current;
    const wrap = contentRef.current;
    if (!main || !wrap) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const wrapRect = wrap.getBoundingClientRect();
      const total = Math.max(1, wrap.offsetHeight);
      const percentOf = (el: HTMLElement) => {
        const rect = el.getBoundingClientRect();
        return Math.min(99.5, Math.max(0.5, ((rect.top - wrapRect.top) / total) * 100));
      };
      const byThread = new Map<string, HTMLElement>();
      const byMark = new Map<string, HTMLElement>();
      wrap.querySelectorAll<HTMLElement>("mark[data-thread-id], mark[data-mark-id]").forEach((el) => {
        const threadId = el.dataset.threadId;
        if (threadId && !byThread.has(threadId)) byThread.set(threadId, el);
        const markId = el.dataset.markId;
        if (markId && !byMark.has(markId)) byMark.set(markId, el);
      });
      const items: RailMark[] = [];
      for (const t of displayThreads) {
        const el = byThread.get(t.id);
        if (!el) continue;
        items.push({
          key: `t:${t.id}`,
          threadId: t.id,
          annotationId: t.annotationId,
          quote: t.quoteText || "",
          headingContext: t.headingContext || "",
          color: t.color || "yellow",
          percent: percentOf(el),
        });
      }
      for (const m of unlinkedLocalMarks) {
        const el = byMark.get(m.id);
        if (!el) continue;
        items.push({
          key: `m:${m.id}`,
          threadId: null,
          annotationId: m.id,
          quote: m.text || "",
          headingContext: m.headingContext || "",
          color: m.color || "yellow",
          percent: percentOf(el),
        });
      }
      items.sort((a, b) => a.percent - b.percent);
      setRailMarks(items);
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };
    schedule();
    const observer = new ResizeObserver(schedule);
    observer.observe(wrap);
    window.addEventListener("resize", schedule);
    const settle = window.setTimeout(schedule, 600);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      window.clearTimeout(settle);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [markdown, displayThreads, unlinkedLocalMarks]);

  const handlePromoteLocalMark = async (
    mark: { id: string; text: string; note: string; color: string; headingContext: string },
  ) => {
    if (submittingId) return;
    setSubmittingId(`local:${mark.id}`);
    setThreadsError("");
    try {
      const created = await webApi.createThread({
        pageId: detail.pageId,
        annotationId: mark.id,
        quoteText: mark.text.slice(0, 4000),
        headingContext: mark.headingContext,
        color: mark.color,
        question: mark.note.trim(),
        needAi: true,
      });
      setThreads((prev) => [created, ...prev.filter((t) => t.id !== created.id)]);
      setExpandedThreadId(created.id);
      onThreadsChanged?.();
    } catch (err) {
      setThreadsError(err instanceof Error ? err.message : "提交待处理失败");
    } finally {
      setSubmittingId(null);
    }
  };

  const filteredThreads = useMemo(() => {
    if (statusFilter === "all") return threads;
    return threads.filter((t) => t.status === statusFilter);
  }, [threads, statusFilter]);

  const visibleLocalMarks = useMemo(() => {
    if (statusFilter === "all" || statusFilter === "note") return unlinkedLocalMarks;
    return [];
  }, [unlinkedLocalMarks, statusFilter]);

  const counts = useMemo(() => {
    const c = { all: threads.length + unlinkedLocalMarks.length, open: 0, pending_review: 0, resolved: 0, note: unlinkedLocalMarks.length };
    for (const t of threads) {
      if (t.status in c) c[t.status as keyof typeof c]++;
    }
    return c;
  }, [threads, unlinkedLocalMarks.length]);

  const handleHighlightClick = (targetId: string, el?: HTMLElement) => {
    // 正在划词时（例如双击选中高亮里的词）优先走新建批注面板，不叠加编辑面板
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim()) return;
    const target = resolveAnnotationEditTarget(targetId, threads, unlinkedLocalMarks);
    if (!target) return;
    setEditDraft({
      targetId,
      ...target,
      color: (target.color || "yellow") as Color,
      ...panelPosition(el),
    });
  };

  const handleSaveEdit = async (opts?: { color?: Color; needAi?: boolean }) => {
    if (!editDraft || editingSaving) return;
    const color = opts?.color ?? editDraft.color;
    const question = editDraft.question;
    setEditingSaving(true);
    setThreadsError("");
    try {
      if (editDraft.threadId) {
        const updated = await webApi.patchThread(editDraft.threadId, {
          question,
          color,
          ...(opts?.needAi ? { status: "open" as ThreadStatus } : {}),
        });
        setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      } else {
        const created = await webApi.createThread({
          pageId: detail.pageId,
          annotationId: editDraft.annotationId,
          quoteText: editDraft.quoteText,
          headingContext: editDraft.headingContext,
          color,
          question,
          needAi: opts?.needAi === true,
        });
        setThreads((prev) => [created, ...prev.filter((t) => t.id !== created.id)]);
      }
      setEditDraft(null);
      onThreadsChanged?.();
    } catch (err) {
      setThreadsError(err instanceof Error ? err.message : "保存批注失败");
    } finally {
      setEditingSaving(false);
    }
  };

  const handleDeleteEdit = async () => {
    if (!editDraft || editingSaving || editDeleting) return;
    const threadId = editDraft.threadId;
    if (!threadId) return;
    setEditDeleting(true);
    setThreadsError("");
    try {
      await webApi.deleteThread(threadId);
      setThreads((prev) => prev.filter((t) => t.id !== threadId));
      if (expandedThreadId === threadId) setExpandedThreadId(null);
      setEditDraft(null);
      onThreadsChanged?.();
    } catch (err) {
      setThreadsError(err instanceof Error ? err.message : "删除高亮失败");
    } finally {
      setEditDeleting(false);
    }
  };

  useEffect(() => {
    if (!editDraft) return;
    const onPointerDown = (e: MouseEvent) => {
      const panel = editPanelRef.current;
      if (panel && e.target instanceof Node && panel.contains(e.target)) return;
      setEditDraft(null);
    };
    document.addEventListener("mousedown", onPointerDown, true);
    return () => document.removeEventListener("mousedown", onPointerDown, true);
  }, [editDraft]);

  // 划词后弹出的新建标注面板：点击面板以外的任何位置都要收起，避免遮挡正文。
  useEffect(() => {
    if (!draft) return;
    const onPointerDown = (e: MouseEvent) => {
      if (savingDraft) return;
      const panel = draftPanelRef.current;
      if (panel && e.target instanceof Node && panel.contains(e.target)) return;
      setDraft(null);
    };
    document.addEventListener("mousedown", onPointerDown, true);
    return () => document.removeEventListener("mousedown", onPointerDown, true);
  }, [draft, savingDraft]);

  useEffect(() => {
    if (editDraft) setTimeout(() => editInputRef.current?.focus(), 0);
  }, [editDraft?.targetId]);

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
      <header
        className="lm-reader-topbar"
        ref={topbarRef}
        onMouseEnter={revealTopbar}
        onMouseLeave={hideTopbarSoon}
      >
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
          <StageChevron stage={readerStage} variant="expanded" className="lm-reader-stage" />
          <h1 className="lm-reader-doc-title" title={detail.title}>
            {detail.title}
          </h1>
        </div>

        <div className="lm-reader-topbar-right">
          {versions.length > 0 && (
            <div className="lm-version-switcher" ref={versionWrapRef}>
              <button
                type="button"
                className="lm-reader-btn compact"
                disabled={versionBusy || currentVersionIndex <= 0}
                onClick={() => {
                  if (currentVersionIndex > 0) {
                    void selectVersion(versions[currentVersionIndex - 1].id);
                  }
                }}
                title="切换到上一版"
                aria-label="切换到上一版"
              >
                ‹
              </button>
              <button
                type="button"
                className={`lm-reader-btn compact${versionMenuOpen ? " active" : ""}`}
                disabled={versionBusy}
                onClick={() => setVersionMenuOpen((v) => !v)}
                title="查看文档版本与步骤存档"
              >
                {activeVersionMeta
                  ? `v${activeVersionMeta.versionNo}/${versions.length} · ${activeVersionMeta.stepLabel || activeVersionMeta.stage}`
                  : `版本 (${versions.length})`}
              </button>
              <button
                type="button"
                className="lm-reader-btn compact"
                disabled={versionBusy || currentVersionIndex < 0 || currentVersionIndex >= versions.length - 1}
                onClick={() => {
                  if (currentVersionIndex >= 0 && currentVersionIndex < versions.length - 1) {
                    void selectVersion(versions[currentVersionIndex + 1].id);
                  }
                }}
                title="切换到下一版"
                aria-label="切换到下一版"
              >
                ›
              </button>
              {versionMenuOpen && (
                <div className="lm-version-popover" role="dialog" aria-label="版本步骤存档">
                  <div className="lm-version-popover-head">
                    <span>版本与步骤存档（共 {versions.length} 版）</span>
                  </div>
                  <div className="lm-version-popover-list">
                    {[...versions].reverse().map((ver) => {
                      const parentVer = ver.parentVersionId
                        ? versions.find((p) => p.id === ver.parentVersionId)
                        : null;
                      const isViewing = ver.id === (viewingVersionId || currentVersionId);
                      return (
                        <button
                          key={ver.id}
                          type="button"
                          className={`lm-version-item${isViewing ? " viewing" : ""}`}
                          onClick={() => void selectVersion(ver.id)}
                        >
                          <div className="lm-version-item-top">
                            <strong>
                              v{ver.versionNo} · {ver.stepLabel || ver.stage}
                            </strong>
                            {ver.isCurrent && <span className="lm-version-current-tag">当前版</span>}
                          </div>
                          <div className="lm-version-item-meta">
                            {parentVer ? `上一步：v${parentVer.versionNo} (${parentVer.stepLabel})` : "初始底稿"}
                            {" · "}
                            {ver.charCount} 字
                            {" · "}
                            {formatTimeShort(ver.createdAt)}
                          </div>
                          {ver.instruction && (
                            <div className="lm-version-item-instruction" title={ver.instruction}>
                              指令：{ver.instruction}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
          {markdown && (
            <button
              type="button"
              className={`lm-reader-btn primary${isCleanRunning ? " active" : ""}`}
              disabled={isCleanRunning}
              onClick={() => {
                setCleanError("");
                setCleanModalOpen(true);
              }}
              title="将当前 Markdown 提交给 AI 按指令清洗或重新清洗"
            >
              {isCleanRunning
                ? "AI 清洗中…"
                : hasCleanedVersion
                  ? "AI 重新清洗"
                  : "AI 清洗"}
            </button>
          )}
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
            标注与追问 ({counts.all})
          </button>
        </div>
      </header>

      {(isCleanRunning || cleanNotice || cleanError || isPreviewingHistory) && (
        <div className="lm-reader-status-strip">
          {isCleanRunning && activeCleanJob && (
            <div className="lm-reader-strip-row running">
              <span>
                {activeCleanJob.stage || "正在后台 AI 清洗…"}
                {activeCleanJob.totalChunks > 0
                  ? `（分段 ${activeCleanJob.doneChunks}/${activeCleanJob.totalChunks}）`
                  : ""}
                {activeCleanJob.retryCount > 0 ? ` · 已自动校验重试 ${activeCleanJob.retryCount} 次` : ""}
              </span>
            </div>
          )}
          {isPreviewingHistory && viewingVersionDetail && (
            <div className="lm-reader-strip-row history">
              <span>
                正在预览历史存档 v{viewingVersionDetail.versionNo}（{viewingVersionDetail.stepLabel}，
                {formatTimeShort(viewingVersionDetail.createdAt)}）
              </span>
              <div className="lm-reader-strip-actions">
                <button
                  type="button"
                  className="lm-reader-btn compact primary"
                  disabled={versionBusy}
                  onClick={() => void handleActivateViewingVersion()}
                >
                  设为当前版
                </button>
                <button
                  type="button"
                  className="lm-reader-btn compact"
                  disabled={versionBusy}
                  onClick={() => void selectVersion(currentVersionId)}
                >
                  返回当前版
                </button>
              </div>
            </div>
          )}
          {cleanNotice && !isCleanRunning && (
            <div className="lm-reader-strip-row notice">
              <span>{cleanNotice}</span>
              <button
                type="button"
                className="lm-reader-btn compact"
                onClick={() => setCleanNotice("")}
              >
                知道了
              </button>
            </div>
          )}
          {cleanError && (
            <div className="lm-reader-strip-row error">
              <span>{cleanError}</span>
              <button
                type="button"
                className="lm-reader-btn compact"
                onClick={() => setCleanError("")}
              >
                关闭
              </button>
            </div>
          )}
        </div>
      )}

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

        <div className="lm-reader-rail" aria-label="标注时间线与阅读进度">
          <div
            className="lm-reader-rail-progress"
            style={{ height: `${Math.round(readProgress * 100)}%` }}
            aria-hidden="true"
          />
          <div className="lm-reader-rail-track">
            {railMarks.map((m) => (
              <button
                key={m.key}
                type="button"
                className="lm-rail-dot"
                style={
                  {
                    top: `${m.percent}%`,
                    "--dot-color": safeHex(m.color),
                  } as React.CSSProperties
                }
                aria-label={`跳转到标注：${(m.quote || m.headingContext).slice(0, 40)}`}
                onMouseEnter={() => setHoverRail(m)}
                onMouseLeave={() => setHoverRail((cur) => (cur?.key === m.key ? null : cur))}
                onFocus={() => setHoverRail(m)}
                onBlur={() => setHoverRail((cur) => (cur?.key === m.key ? null : cur))}
                onClick={() => scrollToMark(m.threadId, m.annotationId)}
              />
            ))}
            {hoverRail && (
              <div
                className={`lm-rail-tip${hoverRail.percent > 78 ? " align-bottom" : ""}`}
                style={{ top: `${hoverRail.percent}%` }}
                role="tooltip"
              >
                <span
                  className="lm-rail-tip-color"
                  style={{ background: safeHex(hoverRail.color) }}
                />
                <span className="lm-rail-tip-text">
                  {hoverRail.quote || hoverRail.headingContext || "（无引文）"}
                </span>
              </div>
            )}
          </div>
        </div>

        <main className="lm-reader-main report-content" onMouseUp={handleContentMouseUp} ref={mainRef}>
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
                threads={displayThreads}
                onHighlightClick={handleHighlightClick}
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
              {filteredThreads.length === 0 && visibleLocalMarks.length === 0 ? (
                <p className="lm-reader-empty">
                  {counts.all === 0
                    ? "划选左侧正文文字即可创建标注或向 AI 提问。"
                    : "当前状态下暂无标注线程。"}
                </p>
              ) : (
                <>
                {filteredThreads.map((t) => {
                  const isOpen = expandedThreadId === t.id;
                  const hex = safeHex(t.color);
                  return (
                    <article
                      key={t.id}
                      id={`lm-thread-card-${t.id}`}
                      className={`lm-thread-card status-${t.status}${isOpen ? " expanded" : ""}`}
                      style={{ "--thread-color": hex } as React.CSSProperties}
                    >
                      <div
                        className="lm-thread-head"
                        onClick={() => {
                          scrollToMark(t.id, t.annotationId);
                          setExpandedThreadId(isOpen ? null : t.id);
                        }}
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
                })}
                {visibleLocalMarks.map((m) => {
                  const cardId = `local:${m.id}`;
                  const hex = safeHex(m.color);
                  return (
                    <article
                      key={cardId}
                      id={`lm-thread-card-${cardId}`}
                      className="lm-thread-card status-note"
                      style={{ "--thread-color": hex } as React.CSSProperties}
                    >
                      <div
                        className="lm-thread-head"
                        title="定位到正文中的高亮"
                        onClick={() => scrollToMark(null, m.id)}
                      >
                        <div className="lm-thread-meta">
                          <span className="lm-thread-status status-note">笔记</span>
                          <span className="lm-thread-heading">{m.headingContext}</span>
                        </div>
                        {m.text && <blockquote className="lm-thread-quote">{m.text}</blockquote>}
                        {m.note && <p className="lm-thread-question">{m.note}</p>}
                        <div className="lm-thread-actions" style={{ marginTop: "6px" }}>
                          <button
                            type="button"
                            className="lm-composer-ai-btn"
                            disabled={submittingId === cardId}
                            onClick={() => void handlePromoteLocalMark(m)}
                          >
                            {submittingId === cardId ? "提交中…" : "待处理"}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
                </>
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

      {editDraft && (
        <div
          ref={editPanelRef}
          className="lm-selection-composer lm-annotation-editor"
          style={{ top: `${editDraft.top}px`, left: `${editDraft.left}px` }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="lm-composer-colors">
            {PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                className={`lm-color-dot${editDraft.color === c ? " active" : ""}`}
                style={{ backgroundColor: safeHex(c) }}
                aria-label={`改为颜色 ${c}（双击直接保存）`}
                title="双击直接用该颜色保存"
                onClick={() => setEditDraft((prev) => (prev ? { ...prev, color: c } : null))}
                onDoubleClick={() => void handleSaveEdit({ color: c })}
              />
            ))}
            <button
              type="button"
              className="lm-composer-close"
              onClick={() => setEditDraft(null)}
              aria-label="关闭"
            >
              ×
            </button>
          </div>
          <textarea
            ref={editInputRef}
            rows={3}
            placeholder="编辑这条批注（Enter 保存，Cmd/Ctrl+Enter 待处理）…"
            value={editDraft.question}
            onChange={(e) =>
              setEditDraft((prev) => (prev ? { ...prev, question: e.target.value } : null))
            }
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setEditDraft(null);
              } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void handleSaveEdit({ needAi: true });
              } else if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSaveEdit();
              }
            }}
          />
          <div className="lm-composer-footer">
            <button
              type="button"
              className="lm-reader-btn danger lm-composer-delete"
              disabled={editingSaving || editDeleting || !editDraft.threadId}
              title={
                editDraft.threadId
                  ? "删除这条高亮与批注"
                  : "该高亮来自扩展端标注，请到扩展侧边栏删除"
              }
              onClick={() => void handleDeleteEdit()}
            >
              {editDeleting ? "删除中…" : "删除高亮"}
            </button>
            <button
              type="button"
              className="lm-reader-btn primary"
              disabled={editingSaving || editDeleting}
              onClick={() => void handleSaveEdit()}
            >
              {editingSaving ? "保存中…" : "保存"}
            </button>
            <button
              type="button"
              className="lm-composer-ai-btn"
              disabled={editingSaving || editDeleting}
              title="保存并交给 AI 解答（Cmd/Ctrl+Enter）"
              onClick={() => void handleSaveEdit({ needAi: true })}
            >
              待处理
            </button>
          </div>
        </div>
      )}

      {draft && (
        <div
          ref={draftPanelRef}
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
                aria-label={`选择颜色 ${c}（双击直接标注）`}
                title="双击直接用该颜色标注"
                onClick={() => setDraft((prev) => (prev ? { ...prev, color: c } : null))}
                onDoubleClick={() => void handleSaveDraft(false, c)}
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
            placeholder="写下想法或向 AI 提问（Enter 保存，Cmd/Ctrl+Enter 待处理）…"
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
                void handleSaveDraft(false);
              }
            }}
          />
          <div className="lm-composer-footer">
            <button
              type="button"
              className="lm-reader-btn primary"
              disabled={savingDraft}
              onClick={() => void handleSaveDraft(false)}
            >
              {savingDraft ? "保存中…" : "保存"}
            </button>
            <button
              type="button"
              className="lm-composer-ai-btn"
              disabled={savingDraft}
              title="保存并交给 AI 解答（Cmd/Ctrl+Enter）"
              onClick={() => void handleSaveDraft(true)}
            >
              待处理
            </button>
          </div>
        </div>
      )}
      {cleanModalOpen && (
        <div
          className="lm-clean-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="AI 清洗与重新清洗"
          onClick={(e) => {
            if (e.target === e.currentTarget && !cleanSubmitting) {
              setCleanModalOpen(false);
            }
          }}
        >
          <div className="lm-clean-modal">
            <div className="lm-clean-modal-head">
              <h3>{hasCleanedVersion ? "AI 重新清洗文档" : "AI 清洗文档"}</h3>
              <button
                type="button"
                className="lm-composer-close"
                disabled={cleanSubmitting}
                onClick={() => setCleanModalOpen(false)}
                aria-label="关闭"
              >
                ×
              </button>
            </div>
            <p className="lm-clean-modal-desc">
              以当前正在查看的 Markdown（
              {activeVersionMeta
                ? `v${activeVersionMeta.versionNo} · ${activeVersionMeta.stepLabel}`
                : "当前文档"}
              ）作为输入，由服务端 DeepSeek 后台异步清洗并产出新的 Markdown 版本，原版本将自动保留在版本存档中，可随时前后切换。
            </p>
            <textarea
              className="lm-clean-modal-textarea"
              rows={5}
              placeholder="告诉 AI 应该怎么修改或清洗这份文档（例如：去掉口水话并按主题分章、只保留章节标题时间戳、合并零碎段落…）。留空则按默认规则清洗。"
              value={cleanInstruction}
              onChange={(e) => setCleanInstruction(e.target.value)}
              autoFocus
            />
            {threads.length > 0 && (
              <p className="lm-clean-modal-hint">
                检测到当前文档已有 {threads.length} 条划词标注/追问：清洗时将自动继承原文定位，并在完成后校验数量、长度与正文匹配度；若未通过将自动重试。
              </p>
            )}
            {cleanError && <p className="lm-clean-modal-error">{cleanError}</p>}
            <div className="lm-clean-modal-actions">
              <button
                type="button"
                className="lm-reader-btn"
                disabled={cleanSubmitting}
                onClick={() => setCleanModalOpen(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="lm-reader-btn primary"
                disabled={cleanSubmitting}
                onClick={() => void handleStartDocClean()}
              >
                {cleanSubmitting ? "提交中…" : "开始后台 AI 清洗"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
