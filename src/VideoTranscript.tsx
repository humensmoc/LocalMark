import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  videoTarget,
  subtitleTime,
  type Transcript,
  type VideoTarget,
  type SubtitleCue,
} from "./video-transcript";
import { tryBrowserBilibiliAsrUpload } from "./video-audio-upload";
import style from "./video-transcript.css?inline";
import { transcriptMessage } from "./transcript-async";
import { Icon } from "./Icon";
import { TranscriptParagraphs } from "./TranscriptParagraphs";
import { transcriptMatches } from "./transcript-search";
import { request } from "./protocol";
import { colorInfo, highlightPalette, initialHighlightColor, type Color, type Library, type VideoCueRef, type VideoMark } from "./model";
import type { CloudAnnotationThread } from "./cloud-store";
import { cueForTime, markCueRange, videoCueRef, videoMarkLabel, videoMarksForPage, videoPageUrl } from "./video-marks";
import { ScreenshotImage } from "./ScreenshotImage";
import { downloadTranscript } from "./transcript-download";
import type { CaptureRect } from "./video-capture";
import {
  DEFAULT_TRANSCRIPT_INTERVAL,
  watchTranscriptInterval,
} from "./transcript-layout";
import {
  activeCleanedSentenceId,
  buildCleanedSentences,
  extractCleanedSelectionSegments,
  parseCleanedParagraphs,
  parseTimestampTag,
  snapshotToCleanedMarkdown,
  resolveCleanedMarksByParagraph,
  type CleanedParagraph,
  type CleanedSentence,
  type VideoArticleDraft,
} from "./video-ai";
declare const __LOCALMARK_VERSION__: string;
const HOST = "localmark-video-transcript";
const THEME_STORAGE_KEY = "localmark.videoTranscriptTheme";
type VideoTheme = "dark" | "light";
type VideoDraft = {
  id?: string;
  old?: VideoMark;
  kind: VideoMark["kind"];
  time: number;
  trackId?: string;
  from?: VideoCueRef;
  to?: VideoCueRef;
  text: string;
  note: string;
  color: Color;
  x: number;
  y: number;
  expanded: boolean;
  preserveSelection?: boolean;
};
function video(site: VideoTarget["site"]) {
  return document.querySelector<HTMLVideoElement>(
    site === "youtube"
      ? "#movie_player video.html5-main-video, #movie_player video"
      : ".bpx-player-video-wrap video, .bilibili-player-video video, .bpx-player-video-wrap bwp-video",
  );
}
function Panel({ target, theme, onToggleTheme }: { target: VideoTarget; theme: VideoTheme; onToggleTheme: () => void }) {
  const [data, setData] = useState<Transcript | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(true),
    [loadingStage, setLoadingStage] = useState("正在连接字幕扩展后台…"),
    [query, setQuery] = useState(""),
    [searchMatch, setSearchMatch] = useState(0),
    [searchOpen, setSearchOpen] = useState(false),
    [sourceOpen, setSourceOpen] = useState(false),
    [collapsed, setCollapsed] = useState(false),
    [following, setFollowing] = useState(false),
    [holdingLocate, setHoldingLocate] = useState(false),
    [current, setCurrent] = useState(-1),
    [playbackTime, setPlaybackTime] = useState(0),
    [playerReady, setPlayerReady] = useState(false),
    [library, setLibrary] = useState<Library | null>(null),
    [draft, setDraft] = useState<VideoDraft | null>(null),
    [quickNote, setQuickNote] = useState(""),
    [quickExpanded, setQuickExpanded] = useState(false),
    [markBusy, setMarkBusy] = useState(false),
    [downloadBusy, setDownloadBusy] = useState(false),
    [markError, setMarkError] = useState(""),
    [paragraphSeconds, setParagraphSeconds] = useState(
      DEFAULT_TRANSCRIPT_INTERVAL,
    ),
    [seekError, setSeekError] = useState(""),
    [fullscreen, setFullscreen] = useState(false),
    [zoomPct, setZoomPct] = useState(100),
    [viewMode, setViewMode] = useState<"subtitles" | "article">("subtitles"),
    [draftArticle, setDraftArticle] = useState<VideoArticleDraft | null>(null),
    [asrBusy, setAsrBusy] = useState(false),
    [asrStage, setAsrStage] = useState(""),
    [asrError, setAsrError] = useState(""),
    [cleanBusy, setCleanBusy] = useState(false),
    [cleanStage, setCleanStage] = useState(""),
    [cleanedHover, setCleanedHover] = useState<{ sentence: CleanedSentence; x: number; y: number } | null>(null),
    [pageThreads, setPageThreads] = useState<CloudAnnotationThread[]>([]);
  const cleanedHoverShowTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cleanedHoverHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generation = useRef(0),
    alive = useRef(true),
    inFlight = useRef(false),
    nativePending = useRef(false),
    userPending = useRef<{ refresh: boolean } | null>(null),
    queuedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    nativeLanguage = useRef<string | undefined>(undefined),
    searchInput = useRef<HTMLInputElement>(null),
    searchButton = useRef<HTMLButtonElement>(null),
    quickInput = useRef<HTMLTextAreaElement>(null),
    shortcutFocus = useRef(false),
    sourceButton = useRef<HTMLButtonElement>(null),
    sourcePopup = useRef<HTMLDivElement>(null),
    pauseCleanup = useRef<(() => void) | null>(null),
    bodyRef = useRef<HTMLDivElement>(null),
    cleanedArticleRef = useRef<HTMLDivElement>(null),
    finishCleanedSelection = useRef<((event: MouseEvent) => void) | null>(null),
    locateHoldTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    locatePointer = useRef<number | null>(null),
    suppressLocateClick = useRef(false),
    locateShortcutActive = useRef(false),
    followingRef = useRef(following),
    locatePlaybackCueRef = useRef<() => Promise<void>>(async () => {}),
    draftInput = useRef<HTMLTextAreaElement>(null),
    composerRef = useRef<HTMLDivElement>(null),
    panelRef = useRef<HTMLElement>(null),
    deepLinkDone = useRef(false);
  const pageUrl = videoPageUrl(target);
  const page = library ? Object.values(library.entries).find(entry => entry.page.url === pageUrl)?.page : undefined;
  const threadByMarkId = useMemo(() => {
    const map = new Map<string, CloudAnnotationThread>();
    for (const t of pageThreads) {
      if (t.annotationId) map.set(t.annotationId, t);
    }
    return map;
  }, [pageThreads]);
  const marks = useMemo(() => videoMarksForPage(page, target.key), [page, target.key]);
  const subtitleMarks = marks.filter((m) => m.trackId !== "deepseek-article");
  const hasTranscript = !!data?.cues.length && !error && !busy;
  const syncedArticleMarkdown = page?.article?.markdown || "";
  const cleanedMarkdown = useMemo(
    () => draftArticle?.markdown || (syncedArticleMarkdown ? snapshotToCleanedMarkdown(syncedArticleMarkdown) : ""),
    [draftArticle?.markdown, syncedArticleMarkdown],
  );
  const cleanedParagraphs = useMemo(
    () => (cleanedMarkdown ? parseCleanedParagraphs(cleanedMarkdown) : []),
    [cleanedMarkdown],
  );
  const cleanedSentenceMap = useMemo(
    () => buildCleanedSentences(cleanedParagraphs, data?.cues.at(-1)?.end),
    [cleanedParagraphs, data],
  );
  const cleanedMarksByParagraph = useMemo(
    () => resolveCleanedMarksByParagraph(cleanedParagraphs, cleanedSentenceMap, marks),
    [cleanedParagraphs, cleanedSentenceMap, marks],
  );
  const [articleProgress, setArticleProgress] = useState(0);
  const [articleRailDots, setArticleRailDots] = useState<
    Array<{ id: string; paragraphIndex: number; topPct: number; color: string; title: string; mark: VideoMark }>
  >([]);
  const activeCleanedId = useMemo(
    () => (viewMode === "article" && cleanedParagraphs.length ? activeCleanedSentenceId(cleanedSentenceMap, playbackTime) : null),
    [viewMode, cleanedParagraphs.length, cleanedSentenceMap, playbackTime],
  );
  const dataRef = useRef<Transcript | null>(null);
  dataRef.current = data;
  followingRef.current = following;
  function stopLocateHold() {
    if (locateHoldTimer.current !== null) clearTimeout(locateHoldTimer.current);
    locateHoldTimer.current = null;
    locatePointer.current = null;
    setHoldingLocate(false);
  }
  function startLocateHold(options?: { fromShortcut?: boolean }) {
    if (locateHoldTimer.current !== null) return;
    suppressLocateClick.current = false;
    setHoldingLocate(true);
    locateHoldTimer.current = setTimeout(() => {
      locateHoldTimer.current = null;
      suppressLocateClick.current = true;
      setHoldingLocate(false);
      const next = !followingRef.current;
      followingRef.current = next;
      setFollowing(next);
      if (options?.fromShortcut) {
        showVideoShortcutToast(next ? "已开启持续居中跟随" : "已退出持续居中跟随");
      }
    }, LOCATE_HOLD_MS);
  }
  useEffect(() => () => {
    if (locateHoldTimer.current !== null) clearTimeout(locateHoldTimer.current);
    if (cleanedHoverShowTimer.current !== null) clearTimeout(cleanedHoverShowTimer.current);
    if (cleanedHoverHideTimer.current !== null) clearTimeout(cleanedHoverHideTimer.current);
    if (finishCleanedSelection.current) {
      document.removeEventListener("mouseup", finishCleanedSelection.current);
      finishCleanedSelection.current = null;
    }
  }, []);
  useEffect(() => {
    if (viewMode !== "article" && finishCleanedSelection.current) {
      document.removeEventListener("mouseup", finishCleanedSelection.current);
      finishCleanedSelection.current = null;
    }
  }, [viewMode]);
  function clearCleanedHoverTimers() {
    if (cleanedHoverShowTimer.current !== null) {
      clearTimeout(cleanedHoverShowTimer.current);
      cleanedHoverShowTimer.current = null;
    }
    if (cleanedHoverHideTimer.current !== null) {
      clearTimeout(cleanedHoverHideTimer.current);
      cleanedHoverHideTimer.current = null;
    }
  }
  function scheduleCleanedHover(sentence: CleanedSentence, event: React.MouseEvent<HTMLElement>) {
    if (fullscreen) return;
    if (cleanedHoverHideTimer.current !== null) {
      clearTimeout(cleanedHoverHideTimer.current);
      cleanedHoverHideTimer.current = null;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.max(24, Math.min(innerWidth - 40, event.clientX));
    const y = Math.max(28, rect.top - 4);
    if (cleanedHover) {
      setCleanedHover({ sentence, x, y });
      return;
    }
    if (cleanedHoverShowTimer.current !== null) clearTimeout(cleanedHoverShowTimer.current);
    cleanedHoverShowTimer.current = setTimeout(() => {
      cleanedHoverShowTimer.current = null;
      setCleanedHover({ sentence, x, y });
    }, 500);
  }
  function scheduleCleanedHoverHide() {
    if (cleanedHoverShowTimer.current !== null) {
      clearTimeout(cleanedHoverShowTimer.current);
      cleanedHoverShowTimer.current = null;
    }
    if (cleanedHoverHideTimer.current !== null) clearTimeout(cleanedHoverHideTimer.current);
    cleanedHoverHideTimer.current = setTimeout(() => {
      cleanedHoverHideTimer.current = null;
      setCleanedHover(null);
    }, 140);
  }
  useEffect(() => {
    if (collapsed || !hasTranscript) stopLocateHold();
  }, [collapsed, hasTranscript]);
  async function loadMarks() {
    try { setLibrary(await request({ type: "snapshot" })); }
    catch (error) { setMarkError(String(error)); }
  }
  async function loadPageThreads(pid?: string) {
    const targetPageId = pid ?? page?.id;
    if (!targetPageId || !chrome.runtime?.sendMessage) {
      setPageThreads([]);
      return;
    }
    try {
      const resp = await chrome.runtime.sendMessage({
        type: "cloud-threads-list",
        pageId: targetPageId,
      });
      if (alive.current && resp?.ok && Array.isArray(resp.data?.threads)) {
        setPageThreads(resp.data.threads as CloudAnnotationThread[]);
      }
    } catch {
      // Ignore offline/unauthenticated
    }
  }
  useEffect(() => {
    void loadPageThreads(page?.id);
  }, [page?.id]);
  async function loadWorkbenchCache() {
    if (!chrome.runtime?.sendMessage) return;
    try {
      const draftReply = await chrome.runtime.sendMessage({ type: "video-draft-get", videoKey: target.key });
      if (alive.current && draftReply?.ok) setDraftArticle(draftReply.data ?? null);
    } catch {
      // ignore
    }
  }
  async function startServerClean() {
    if (cleanBusy || !data?.cues.length) return;
    setCleanBusy(true);
    setMarkError("");
    setCleanStage("正在提交服务器 DeepSeek 整理…");
    try {
      const desc =
        document.querySelector('meta[name="description"]')?.getAttribute("content") ?? "";
      const author =
        document.querySelector(".up-name, #owner #channel-name a")?.textContent?.trim() ?? "";
      const started = await chrome.runtime.sendMessage({
        type: "video-clean-start",
        videoKey: target.key,
        title: document.title,
        author,
        description: desc,
        cues: data.cues,
        force: true,
      });
      if (!started?.ok || !started.data?.jobId) {
        throw Error(started?.error || "启动服务器 DeepSeek 整理失败。");
      }
      const { jobId, serverUrl } = started.data as { jobId: string; serverUrl?: string };
      setCleanStage(started.data.stage || "服务器正在后台整理…");
      for (let i = 0; i < 240; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        if (!alive.current) return;
        const polled = await chrome.runtime.sendMessage({
          type: "video-clean-poll",
          jobId,
          videoKey: target.key,
          serverUrl,
          url: pageUrl,
          title: document.title,
          source: data.selected === "asr-sensevoice" ? "asr" : "official",
          sourceLabel: data.source,
        });
        if (!polled?.ok) throw Error(polled?.error || "查询 DeepSeek 整理进度失败。");
        if (polled.data?.stage) setCleanStage(polled.data.stage);
        if (polled.data?.status === "done" && polled.data?.draft) {
          setDraftArticle(polled.data.draft as VideoArticleDraft);
          setViewMode("article");
          setCleanStage("");
          return;
        }
        if (polled.data?.status === "error") {
          throw Error(polled.data?.error || "服务器 DeepSeek 整理失败。");
        }
      }
      throw Error("DeepSeek 整理轮询超时，请稍后重试。");
    } catch (e) {
      if (alive.current) setMarkError(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) setCleanBusy(false);
    }
  }
  async function startServerAsr() {
    if (asrBusy) return;
    setAsrBusy(true);
    setAsrError("");
    setAsrStage("正在提交服务器语音识别任务…");
    try {
      let jobId = "";
      let serverUrl: string | undefined;
      let initialStage = "";

      if (target.site === "bilibili") {
        const uploaded = await tryBrowserBilibiliAsrUpload(target.key, (stage) => {
          if (alive.current) setAsrStage(stage);
        });
        if (uploaded) {
          jobId = uploaded.jobId;
          serverUrl = uploaded.serverUrl;
          initialStage = uploaded.stage || "";
        }
      }

      if (!jobId) {
        const started = await chrome.runtime.sendMessage({
          type: "video-asr-start",
          url: location.href,
          videoKey: target.key,
        });
        if (!started?.ok || !started.data?.jobId) {
          throw Error(started?.error || "启动服务器语音识别失败。");
        }
        jobId = String(started.data.jobId);
        serverUrl = started.data.serverUrl;
        initialStage = started.data.stage || "";
      }

      setAsrStage(initialStage || "任务已排队，等待服务器处理…");
      for (let i = 0; i < 600; i++) {
        await new Promise((r) => setTimeout(r, 2500));
        if (!alive.current) return;
        const polled = await chrome.runtime.sendMessage({
          type: "video-asr-poll",
          jobId,
          videoKey: target.key,
          serverUrl,
        });
        if (!polled?.ok) {
          throw Error(polled?.error || "查询语音识别进度失败。");
        }
        const status = polled.data?.status;
        if (polled.data?.stage) setAsrStage(polled.data.stage);
        if (status === "done" && polled.data?.transcript) {
          setData(polled.data.transcript);
          setError("");
          setCurrent(-1);
          setAsrStage("");
          return;
        }
        if (status === "error") {
          throw Error(polled.data?.error || "服务器语音识别失败。");
        }
      }
      throw Error("服务器语音识别超时（超过 25 分钟），请稍后重试。");
    } catch (e) {
      if (alive.current) setAsrError(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) setAsrBusy(false);
    }
  }
  useEffect(() => {
    if (!chrome.runtime.onMessage) return;
    void loadMarks();
    void loadWorkbenchCache();
    const changed = (
      message: { type?: string; videoKey?: string; time?: number; fullscreen?: boolean },
      _sender: chrome.runtime.MessageSender,
      sendResponse: (resp?: unknown) => void,
    ) => {
      if (message?.type === "changed") void loadMarks();
      if (message?.type === "threads-changed") void loadPageThreads();
      if (message?.type === "video-workbench-changed" && (!message.videoKey || message.videoKey === target.key)) {
        void loadWorkbenchCache();
        void chrome.runtime
          .sendMessage({ type: "video-asr-cache-get", videoKey: target.key })
          .then((reply) => {
            if (alive.current && reply?.ok && reply.data?.cues?.length && (!dataRef.current?.cues.length || dataRef.current.selected === "asr-sensevoice")) {
              setData(reply.data);
              setError("");
            }
          })
          .catch(() => {});
      }
      if (message?.type === "video-seek-time" && message.videoKey === target.key && typeof message.time === "number") {
        void seek({ start: message.time, end: message.time + 0.001, text: "" });
        sendResponse({ ok: true });
        return true;
      }
      if (message?.type === "video-open-article-view" && message.videoKey === target.key) {
        setCollapsed(false);
        setViewMode("article");
        if (message.fullscreen) setFullscreen(true);
        sendResponse({ ok: true });
        return true;
      }
      if (message?.type === "video-bilibili-asr-upload" && message.videoKey === target.key) {
        void tryBrowserBilibiliAsrUpload(target.key, (stage) => {
          if (alive.current) setAsrStage(stage);
          void chrome.runtime
            .sendMessage({ type: "video-asr-upload-progress", videoKey: target.key, stage })
            .catch(() => {});
        })
          .then((result) => sendResponse({ ok: true, result }))
          .catch((e) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }));
        return true;
      }
      if (message?.type === "video-get-live-transcript" && message.videoKey === target.key) {
        const cur = dataRef.current;
        const desc =
          document.querySelector('meta[name="description"]')?.getAttribute("content") ?? "";
        const author =
          document.querySelector(".up-name, #owner #channel-name a")?.textContent?.trim() ?? "";
        sendResponse({
          ok: true,
          transcript: cur,
          source: cur?.selected === "asr-sensevoice" ? "asr" : cur?.cues.length ? "official" : "none",
          title: document.title,
          author,
          description: desc,
        });
        return true;
      }
      return undefined;
    };
    chrome.runtime.onMessage?.addListener(changed);
    return () => chrome.runtime.onMessage?.removeListener(changed);
  }, [target.key]);
  useEffect(() => {
    const node = panelRef.current;
    if (node && typeof node.showPopover === "function") {
      try {
        if (fullscreen) {
          if (!node.matches(":popover-open")) node.showPopover();
        } else if (node.matches(":popover-open")) {
          node.hidePopover();
        }
      } catch {
        // Ignore if popover API is unavailable in test/jsdom environments.
      }
    }
  if (fullscreen) {
      clearCleanedHoverTimers();
      setCleanedHover(null);
    }
    if (!fullscreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !draft && !searchOpen) {
        event.preventDefault();
        setFullscreen(false);
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [fullscreen, draft, searchOpen]);
  useEffect(() => { if (draft && !draft.preserveSelection) draftInput.current?.focus(); }, [draft?.id, draft?.time, draft?.kind, draft?.preserveSelection]);
  useEffect(() => {
    const node = composerRef.current;
    if (!draft || !node) return;
    if (typeof node.showPopover === "function") {
      try {
        if (!node.matches(":popover-open")) node.showPopover();
      } catch {
        // Ignore if popover API is unavailable in test/jsdom environments.
      }
    }
    return () => {
      try {
        if (node.isConnected && node.matches(":popover-open")) node.hidePopover();
      } catch {
        // Ignore in test/jsdom environments.
      }
    };
  }, [!!draft, draft?.id, draft?.kind, draft?.time, draft?.text, draft?.x, draft?.y]);
  useEffect(() => {
    if (!draft) return;
    const dismiss = (event: PointerEvent) => {
      const node = composerRef.current;
      if (!markBusy && node && !event.composedPath().includes(node)) setDraft(null);
    };
    const dismissOnFrameFocus = () => {
      if (!markBusy && document.activeElement instanceof HTMLIFrameElement) setDraft(null);
    };
    document.addEventListener("pointerdown", dismiss, true);
    window.addEventListener("blur", dismissOnFrameFocus);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("blur", dismissOnFrameFocus);
    };
  }, [!!draft, markBusy]);
  useEffect(() => {
    if (!draft?.preserveSelection) return;
    const focusOnTyping = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey && !event.altKey &&
        (event.key.length === 1 || event.key === "Process") &&
        !event.composedPath().includes(composerRef.current as EventTarget) &&
        !event.composedPath().some(node => node instanceof HTMLElement &&
          (node.isContentEditable || node.matches("input, textarea, select")))) {
        draftInput.current?.focus({ preventScroll: true });
        // The first key still targets the page even after focus moves to the note.
        event.stopImmediatePropagation();
      }
    };
    document.addEventListener("keydown", focusOnTyping, true);
    return () => document.removeEventListener("keydown", focusOnTyping, true);
  }, [draft?.preserveSelection]);
  useEffect(() => watchTranscriptInterval(setParagraphSeconds), []);
  function closeSearch() {
    setSearchOpen(false);
    setQuery("");
    setSearchMatch(0);
    searchButton.current?.focus();
  }
  function positionSource() {
    const popup = sourcePopup.current,
      button = sourceButton.current;
    if (!popup || !button) return;
    const anchor = button.getBoundingClientRect();
    const bounds = popup.getBoundingClientRect();
    popup.style.left = `${Math.max(12, Math.min(anchor.left, innerWidth - bounds.width - 12))}px`;
    popup.style.top = `${Math.max(
      12,
      anchor.top >= bounds.height + 20
        ? anchor.top - bounds.height - 8
        : Math.min(anchor.bottom + 8, innerHeight - bounds.height - 12),
    )}px`;
  }
  useEffect(() => {
    if (searchOpen && !collapsed) searchInput.current?.focus();
  }, [searchOpen, collapsed]);
  useEffect(() => {
    if (!collapsed && shortcutFocus.current) {
      quickInput.current?.focus();
      shortcutFocus.current = false;
    }
  }, [collapsed]);
  useEffect(() => {
    const focusQuickInput = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || !event.shiftKey || event.ctrlKey || event.altKey || event.metaKey ||
        event.isComposing || event.keyCode === 229 || event.repeat || draft ||
        event.composedPath().some(node => node instanceof HTMLElement &&
          (node.isContentEditable || node.matches("input, textarea, select")))) return;
      event.preventDefault();
      event.stopPropagation();
      setQuickExpanded(true);
      if (collapsed) {
        shortcutFocus.current = true;
        setCollapsed(false);
      } else quickInput.current?.focus();
    };
    document.addEventListener("keydown", focusQuickInput, true);
    return () => document.removeEventListener("keydown", focusQuickInput, true);
  }, [collapsed, draft]);
  useEffect(() => {
    const canLocate = !collapsed && !busy && !!data?.cues.length;
    if (!canLocate) {
      if (locateShortcutActive.current) {
        locateShortcutActive.current = false;
        suppressLocateClick.current = false;
        stopLocateHold();
      }
      return;
    }
    const mac = isMacPlatform();
    const isEditableEvent = (event: KeyboardEvent) =>
      event.composedPath().some(
        (node) => node instanceof HTMLElement && (node.isContentEditable || node.matches("input, textarea, select")),
      );
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isLocateShortcutDown(event, mac) || isEditableEvent(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat || locateShortcutActive.current) return;
      locateShortcutActive.current = true;
      startLocateHold({ fromShortcut: true });
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!locateShortcutActive.current || !isLocateShortcutRelease(event, mac)) return;
      event.preventDefault();
      event.stopPropagation();
      locateShortcutActive.current = false;
      const held = suppressLocateClick.current;
      stopLocateHold();
      suppressLocateClick.current = false;
      if (!held) void locatePlaybackCueRef.current();
    };
    const onBlur = () => {
      if (!locateShortcutActive.current) return;
      locateShortcutActive.current = false;
      suppressLocateClick.current = false;
      stopLocateHold();
    };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [collapsed, busy, data?.cues.length]);
  useEffect(() => {
    if (!sourceOpen) return;
    positionSource();
    window.addEventListener("resize", positionSource);
    document.addEventListener("scroll", positionSource, true);
    return () => {
      window.removeEventListener("resize", positionSource);
      document.removeEventListener("scroll", positionSource, true);
    };
  }, [sourceOpen, data, error]);
  async function load(refresh = false, fromNative = false) {
    // Native observers can notify while a slow read is still running. Queue one
    // follow-up without invalidating the current result or hiding loaded rows.
    if (inFlight.current) {
      if (fromNative) nativePending.current = true;
      else {
        userPending.current = { refresh };
        setBusy(true);
        setLoadingStage("正在等待当前读取结束，随后加载所选字幕…");
      }
      return;
    }
    inFlight.current = true;
    let replied = false;
    const g = ++generation.current;
    if (!fromNative) {
      setBusy(true);
      setError("");
    }
    setSeekError("");
    setLoadingStage("正在连接字幕扩展后台…");
    try {
      const ping = await transcriptMessage(
        { type: "video-transcript-ping" },
        6000,
        "字幕扩展后台未响应（6 秒）。请重新加载 LocalMark 扩展并刷新网页。",
      );
      if (!alive.current || g !== generation.current) return;
      if (!ping?.ok || ping.version !== __LOCALMARK_VERSION__)
        throw Error(
          `网页脚本 v${__LOCALMARK_VERSION__} 与扩展后台${ping?.version ? ` v${ping.version}` : "连接"}不一致，请重新加载扩展并刷新网页。`,
        );
      setLoadingStage(
        target.site === "gdcvault"
          ? "正在读取 GDC Vault 字幕文件…"
          : target.site === "youtube"
            ? "正在读取 YouTube 原生文稿…"
            : "正在读取 Bilibili 播放器字幕…",
      );
      let response;
      for (let attempt = 0; attempt < 3; attempt++) {
        replied = false;
        response = await transcriptMessage(
          {
            type: "video-transcript",
            key: target.key,
            refresh: refresh && attempt === 0,
          },
          target.site === "gdcvault" ? 90000 : 20000,
          "扩展后台已连接，但字幕读取没有返回结果，请重试；仍失败时重新加载扩展并刷新网页。",
        );
        replied = true;
        if (
          response?.ok ||
          !/尚未就绪|等待当前视频|等待播放器/.test(response?.error || "") ||
          attempt === 2
        )
          break;
        await new Promise((r) => setTimeout(r, 1200));
        if (!alive.current || g !== generation.current) return;
      }
      if (!alive.current || g !== generation.current) return;
      if (!response?.ok)
        throw Error(
          response?.error || "插件连接已断开，请重新加载扩展并刷新网页。",
        );
      if (
        response.data?.key !== target.key ||
        videoTarget(location.href)?.key !== target.key
      )
        return;
      setData(response.data);
      setError(response.data.error || "");
      setCurrent(-1);
    } catch (e) {
      if (alive.current && g === generation.current) {
        if (!refresh && replied) {
          try {
            const cached = await transcriptMessage(
              { type: "video-asr-cache-get", videoKey: target.key },
              2000,
              "ASR 缓存读取超时",
            );
            if (alive.current && g === generation.current && cached?.ok && cached.data?.cues?.length) {
              setData(cached.data);
              setError("");
              setCurrent(-1);
              return;
            }
          } catch {
            // fall through to error
          }
        }
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (alive.current && g === generation.current) {
        inFlight.current = false;
        const userRequest = userPending.current;
        userPending.current = null;
        setBusy(!!userRequest);
        const followUp = nativePending.current;
        nativePending.current = false;
        // Do not automatically loop when the extension channel itself is stuck.
        if (userRequest)
          queuedTimer.current = setTimeout(() => {
            if (alive.current)
              void load(userRequest.refresh);
          }, 0);
        else if (followUp && replied)
          queuedTimer.current = setTimeout(() => {
            if (alive.current) void load(false, true);
          }, 200);
      }
    }
  }
  async function downloadCaptions() {
    if (!data?.cues.length || downloadBusy || videoTarget(location.href)?.key !== target.key) return;
    setDownloadBusy(true);
    setMarkError("");
    try {
      let player: Transcript | undefined;
      if (target.site === "youtube") {
        const response = await transcriptMessage(
          { type: "video-transcript", key: target.key, source: "player" },
          20000,
          "读取 YouTube 播放器字幕超时，请稍后重试。",
        );
        if (!response?.ok) throw Error(response?.error || "播放器字幕读取失败。");
        player = response.data;
        if (player?.key !== target.key || videoTarget(location.href)?.key !== target.key)
          throw Error("视频已切换，请在当前视频重新下载字幕。");
      }
      downloadTranscript(data, target, document.title, pageUrl, player);
    } catch (cause) {
      setMarkError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setDownloadBusy(false);
    }
  }
  useEffect(() => {
    alive.current = true;
    void load();
    let timer: ReturnType<typeof setTimeout>;
    const nativeChanged = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (alive.current) void load(false, true);
      }, 200);
    };
    document.addEventListener("localmark-native-subtitles", nativeChanged);
    return () => {
      document.removeEventListener("localmark-native-subtitles", nativeChanged);
      clearTimeout(timer);
      clearTimeout(queuedTimer.current);
      alive.current = false;
      generation.current++;
      pauseCleanup.current?.();
    };
  }, []);
  useEffect(() => {
    let pending = false,
      disposed = false;
    if (target.site === "gdcvault") {
      const update = async () => {
        if (pending) return;
        pending = true;
        try {
          const response = await transcriptMessage(
            {
              type: "video-playback",
              key: target.key,
              action: "state",
            },
            12000,
            "GDC Vault 播放器状态读取超时。",
          );
          if (disposed) return;
          if (!response?.ok) { setPlayerReady(false); return; }
          const { currentTime: t, language } = response.data;
          setPlayerReady(true);
          setPlaybackTime(t);
          setCurrent(data?.cues.findIndex((c) => c.start <= t && c.end > t) ?? -1);
          const previous = nativeLanguage.current;
          nativeLanguage.current = language;
          if (previous !== undefined && language && previous !== language)
            void load(false, true);
        } catch {
          if (!disposed) setPlayerReady(false);
          /* A reloaded extension or replaced frame will be checked on retry. */
        } finally {
          pending = false;
        }
      };
      void update();
      const timer = setInterval(() => void update(), 1000);
      return () => {
        disposed = true;
        clearInterval(timer);
      };
    }
    const timer = setInterval(() => {
      const t = video(target.site)?.currentTime ?? -1;
      if (t >= 0) setPlaybackTime(t);
      setCurrent(data?.cues.findIndex((c) => c.start <= t && c.end > t) ?? -1);
    }, 350);
    return () => clearInterval(timer);
  }, [data, target.site]);
  async function seek(cue: SubtitleCue) {
    setSeekError("");
    if (videoTarget(location.href)?.key !== target.key) {
      setSeekError("视频已切换，请等待新视频加载。");
      return;
    }
    if (target.site === "gdcvault") {
      try {
        const response = await transcriptMessage(
          {
            type: "video-playback",
            key: target.key,
            action: "seek",
            seconds: cue.start,
          },
          12000,
          "GDC Vault 播放器跳转未返回结果，请刷新网页后再试。",
        );
        if (!response?.ok)
          throw Error(response?.error || "播放器未接受跳转，请重试。");
      } catch (e) {
        if (alive.current)
          setSeekError(e instanceof Error ? e.message : String(e));
      }
      return;
    }
    const player = video(target.site);
    if (!player || player.readyState === 0) {
      setSeekError("播放器尚未准备好，请等待视频加载后再点击字幕。");
      return;
    }
    if (document.querySelector("#movie_player.ad-showing")) {
      setSeekError("正在播放广告，请在正片开始后点击字幕。");
      return;
    }
    try {
      pauseCleanup.current?.();
      const pause = () => {
        player.pause();
        cleanup();
      };
      const timer = setTimeout(() => cleanup(), 5000);
      const cleanup = () => {
        player.removeEventListener("seeked", pause);
        clearTimeout(timer);
        pauseCleanup.current = null;
      };
      pauseCleanup.current = cleanup;
      player.addEventListener("seeked", pause, { once: true });
      player.pause();
      player.currentTime = cue.start;
      player.pause();
    } catch {
      pauseCleanup.current?.();
      setSeekError("播放器未接受跳转，请等待视频加载后重试。");
    }
  }
  function scrollCue(index: number, center = false) {
    const body = bodyRef.current, cue = body?.querySelector<HTMLElement>(`.cue[data-index="${index}"]`);
    if (!body || !cue) return;
    const cueRect = cue.getBoundingClientRect(), bodyRect = body.getBoundingClientRect();
    const offset = center
      ? (cueRect.top + cueRect.bottom - bodyRect.top - bodyRect.bottom) / 2
      : cueRect.top - bodyRect.top - body.clientHeight / 3;
    body.scrollTo({ top: body.scrollTop + offset, behavior: "smooth" });
  }
  async function locatePlaybackCue() {
    if (viewMode === "article" && activeCleanedId) {
      const body = bodyRef.current;
      const el = body?.querySelector<HTMLElement>(`.cleaned-sentence[data-sentence-id="${activeCleanedId}"]`);
      if (body && el) {
        const r = el.getBoundingClientRect(), vp = body.getBoundingClientRect();
        body.scrollTo({ top: body.scrollTop + (r.top + r.bottom - vp.top - vp.bottom) / 2, behavior: "smooth" });
      }
      return;
    }
    if (!data?.cues.length || busy) return;
    let time = playbackTime;
    if (target.site === "gdcvault") {
      try { time = (await playerState("state")).currentTime; } catch { /* Use the last polled time. */ }
    } else {
      const liveTime = video(target.site)?.currentTime;
      if (liveTime !== undefined && Number.isFinite(liveTime) && liveTime >= 0) time = liveTime;
    }
    const index = cueForTime(data.cues, time);
    if (index < 0) return;
    scrollCue(index);
  }
  locatePlaybackCueRef.current = locatePlaybackCue;
  async function jumpRail(mark: VideoMark) {
    if (!data) return;
    const range = markCueRange(mark, data.cues, data.selected);
    if (range) scrollCue(range[0]);
    else setMarkError("原字幕已变化或来自其他字幕来源，无法定位这条文字标注。");
  }
  useEffect(() => {
    const listener = (message: { type?: string; action?: string; id?: string; key?: string }, sender: chrome.runtime.MessageSender, reply: (value: unknown) => void) => {
      if (message?.type === "video-quick-keyframe") {
        if (sender.id !== chrome.runtime.id) return false;
        void quickSaveRef.current("keyframe", { fromShortcut: true });
        reply({ ok: true });
        return false;
      }
      if (message?.type !== "video-mark-action") return false;
      if (sender.id !== chrome.runtime.id || message.key !== target.key) { reply({ ok: false, error: "视频已切换。" }); return false; }
      const mark = marks.find(item => item.id === message.id);
      if (!mark) { reply({ ok: false, error: "标注已改变，请刷新侧栏。" }); return false; }
      if (message.action === "edit") editMark(mark, innerWidth / 2, innerHeight / 3);
      else if (message.action === "jump") {
        void jumpRail(mark);
        void seek({ start: mark.time, end: mark.time + 0.001, text: "" });
      } else { reply({ ok: false, error: "操作无效。" }); return false; }
      reply({ ok: true });
      return false;
    };
    chrome.runtime.onMessage?.addListener(listener);
    return () => chrome.runtime.onMessage?.removeListener(listener);
  }, [marks, data, target.key]);
  useEffect(() => {
    if (deepLinkDone.current || target.site !== "gdcvault" || !playerReady) return;
    const time = Number(location.hash.match(/^#localmark-time=([\d.]+)$/)?.[1]);
    deepLinkDone.current = true;
    if (Number.isFinite(time) && time >= 0) void seek({ start: time, end: time + 0.001, text: "" });
  }, [target.key, playerReady]);
  function editMark(mark: VideoMark, x: number, y: number) {
    setMarkError("");
    setDraft({ id: mark.id, old: mark, kind: mark.kind, time: mark.time, trackId: mark.trackId,
      from: mark.from, to: mark.to, text: mark.text, note: mark.note, color: mark.color, x, y, expanded: true });
  }
  async function saveDraft(color?: Color, options?: { needAi?: boolean }) {
    if (!draft || markBusy) return;
    const needAi = Boolean(options?.needAi);
    setMarkBusy(true); setMarkError("");
    try {
      const next = await request({ type: "video-save", videoKey: target.key, url: pageUrl,
        title: document.title, favicon: "", mark: { id: draft.id, expectedUpdatedAt: draft.old?.updatedAt,
          expectedMark: draft.old ? JSON.stringify(draft.old) : undefined, kind: draft.kind, time: draft.time,
          trackId: draft.trackId, from: draft.from, to: draft.to, text: draft.text,
          note: draft.note, color: color ?? draft.color } });
      setLibrary(next);
      if (needAi) {
        const savedPage = Object.values(next.entries).find((e) => e.page.url === pageUrl)?.page;
        const savedMarks = savedPage?.videoMarks ?? [];
        const savedMark = draft.id
          ? savedMarks.find((m) => m.id === draft.id)
          : savedMarks[savedMarks.length - 1];
        if (savedPage) {
          const aiResp = await chrome.runtime.sendMessage({
            type: "cloud-thread-ask",
            pageId: savedPage.id,
            url: pageUrl,
            annotationId: savedMark?.id ?? draft.id ?? "",
            quoteText: draft.text,
            headingContext: draft.time > 0 ? `时间点 ${subtitleTime(draft.time)}` : "",
            color: color ?? draft.color,
            question: draft.note.trim(),
            needAi: true,
            videoKey: target.key,
          });
          if (!aiResp?.ok) throw Error(aiResp?.error || "提交 AI 待处理失败。");
          void loadPageThreads(savedPage.id);
        }
      }
      setDraft(null);
      const rootNode = panelRef.current?.getRootNode() as (ShadowRoot & { getSelection?: () => Selection | null }) | undefined;
      rootNode?.getSelection?.()?.removeAllRanges();
      window.getSelection()?.removeAllRanges();
    } catch (error) { setMarkError(String(error)); }
    finally { setMarkBusy(false); }
  }
  async function deleteMark(mark: VideoMark) {
    if (!page || markBusy) return;
    setMarkBusy(true); setMarkError("");
    try {
      const next = await request({ type: "video-delete", pageId: page.id, id: mark.id,
        expectedUpdatedAt: mark.updatedAt, expectedMark: JSON.stringify(mark) });
      setLibrary(next); if (draft?.old?.id === mark.id) setDraft(null);
    } catch (error) { setMarkError(String(error)); }
    finally { setMarkBusy(false); }
  }
  async function playerState(action: "state" | "freeze" | "resume") {
    const response = await transcriptMessage({ type: "video-playback", key: target.key, action }, 12000, "播放器未响应。");
    if (!response?.ok) throw Error(response?.error || "播放器未响应。");
    return response.data as { currentTime: number; wasPlaying: boolean; viewportWidth: number; viewportHeight: number;
      videoRect: { left: number; top: number; width: number; height: number } };
  }
  async function quickSave(kind: VideoMark["kind"], options?: { fromShortcut?: boolean }) {
    if (markBusy || ((kind === "subtitle" || kind === "comment") && !quickNote.trim())) return;
    if (kind === "subtitle" && !hasTranscript) return;
    setMarkBusy(true); setMarkError("");
    let resume = false, savedScroll: [number, number] | null = null;
    try {
      let time: number, captureRect: CaptureRect | undefined;
      if (target.site === "gdcvault") {
        const iframe = document.querySelector<HTMLIFrameElement>("#player #container iframe, #player .left_column iframe");
        const state = await playerState(kind === "screenshot" ? "freeze" : "state");
        resume = kind === "screenshot" && state.wasPlaying;
        time = state.currentTime;
        if (kind === "screenshot" && iframe) {
          savedScroll = [scrollX, scrollY]; iframe.scrollIntoView({ block: "center" });
          await new Promise(resolve => requestAnimationFrame(resolve));
        }
        if (kind === "screenshot") {
          const frame = iframe?.getBoundingClientRect();
          if (!frame) throw Error("无法找到 GDC Vault 视频画面。");
          const sx = frame.width / state.viewportWidth, sy = frame.height / state.viewportHeight;
          captureRect = { left: frame.left + state.videoRect.left * sx, top: frame.top + state.videoRect.top * sy,
            width: state.videoRect.width * sx, height: state.videoRect.height * sy,
            viewportWidth: innerWidth, viewportHeight: innerHeight };
        }
      } else {
        const player = video(target.site);
        if (!player || !player.readyState) throw Error("播放器尚未准备好。");
        time = player.currentTime;
        if (kind === "screenshot") {
          resume = !player.paused; player.pause();
          savedScroll = [scrollX, scrollY]; player.scrollIntoView({ block: "center" });
          await new Promise(resolve => requestAnimationFrame(resolve));
        }
        if (kind === "screenshot") {
          const rect = player.getBoundingClientRect();
          captureRect = { left: rect.left, top: rect.top, width: rect.width, height: rect.height,
            viewportWidth: innerWidth, viewportHeight: innerHeight };
        }
      }
      if (!Number.isFinite(time) || time < 0) throw Error("无法读取当前播放时间，请等待视频加载后重试。");
      const index = kind !== "comment" && hasTranscript ? cueForTime(data!.cues, time) : -1;
      if (kind === "subtitle" && index < 0) throw Error("当前字幕为空，无法添加字幕批注。");
      const cue = index >= 0 ? data!.cues[index] : undefined;
      const effectiveKind: VideoMark["kind"] = kind === "keyframe" && cue ? "subtitle" : kind;
      const next = await request({ type: "video-save", videoKey: target.key, url: pageUrl, title: document.title, favicon: "",
        mark: { kind: effectiveKind, time, trackId: cue ? data!.selected : undefined,
          from: cue ? videoCueRef(cue, index) : undefined,
          to: cue ? videoCueRef(cue, index) : undefined,
          text: cue?.text ?? "", note: quickNote, color: library ? initialHighlightColor(library) : "yellow" }, captureRect });
      setLibrary(next); setQuickNote(""); setQuickExpanded(false);
      if (options?.fromShortcut) {
        showVideoShortcutToast(
          effectiveKind === "subtitle"
            ? `已高亮当前句 · ${subtitleTime(time)}`
            : `已添加时间点 · ${subtitleTime(time)}`,
        );
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setMarkError(msg);
      if (options?.fromShortcut) showVideoShortcutToast(`打标失败：${msg}`, true);
    }
    finally {
      if (resume) {
        if (target.site === "gdcvault") await playerState("resume").catch(() => {});
        else void video(target.site)?.play().catch(() => {});
      }
      if (savedScroll) scrollTo(savedScroll[0], savedScroll[1]);
      setMarkBusy(false);
    }
  }
  const quickSaveRef = useRef(quickSave);
  quickSaveRef.current = quickSave;
  const items = useMemo(() => data?.cues.map((cue, index) => ({ cue, index })) ?? [], [data]);
  const matches = useMemo(() => transcriptMatches(data?.cues ?? [], query), [data, query]);
  const activeMatch = Math.min(searchMatch, Math.max(0, matches.length - 1));
  function moveMatch(direction: number) {
    if (!matches.length) return;
    setSearchMatch((activeMatch + direction + matches.length) % matches.length);
  }
  useEffect(() => {
    if (!searchOpen || !matches.length || !hasTranscript || collapsed) return;
    const frame = requestAnimationFrame(() => {
      const body = bodyRef.current;
      const match = body?.querySelector<HTMLElement>(`mark[data-match-order="${activeMatch}"]`);
      if (!body || !match) return;
      const found = match.getBoundingClientRect(), viewport = body.getBoundingClientRect();
      body.scrollTo({ top: body.scrollTop + (found.top + found.bottom - viewport.top - viewport.bottom) / 2, behavior: "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [activeMatch, matches, searchOpen, hasTranscript, collapsed]);
  const followIndex = data?.cues.length ? cueForTime(data.cues, playbackTime) : -1;
  useEffect(() => {
    if (!following || collapsed) return;
    if (viewMode === "article" && activeCleanedId) {
      const frame = requestAnimationFrame(() => {
        const body = bodyRef.current;
        const el = body?.querySelector<HTMLElement>(`.cleaned-sentence[data-sentence-id="${activeCleanedId}"]`);
        if (body && el) {
          const r = el.getBoundingClientRect(), vp = body.getBoundingClientRect();
          body.scrollTo({ top: body.scrollTop + (r.top + r.bottom - vp.top - vp.bottom) / 2, behavior: "smooth" });
        }
      });
      return () => cancelAnimationFrame(frame);
    }
    if (!hasTranscript || followIndex < 0) return;
    const frame = requestAnimationFrame(() => scrollCue(followIndex, true));
    return () => cancelAnimationFrame(frame);
  }, [following, followIndex, activeCleanedId, viewMode, hasTranscript, collapsed, paragraphSeconds]);
  function renderSentenceWithMarks(
    p: CleanedParagraph,
    s: CleanedSentence,
    resolvedMarks: Array<{ mark: VideoMark; quote: string; start: number; end: number }>,
  ) {
    const sStart = s.offsetInParagraph;
    const sEnd = sStart + s.text.length;
    const overlapping = resolvedMarks.filter((m) => m.end > sStart && m.start < sEnd);
    if (!overlapping.length) return s.text;
    const nodes: React.ReactNode[] = [];
    let cursor = sStart;
    for (const m of overlapping) {
      const hiStart = Math.max(cursor, m.start);
      const hiEnd = Math.min(sEnd, m.end);
      if (hiStart >= hiEnd) continue;
      if (hiStart > cursor) nodes.push(p.text.slice(cursor, hiStart));
      const threadStatus = threadByMarkId.get(m.mark.id)?.status;
      const aiClass = threadStatus === "open" ? " ai-open" : threadStatus === "pending_review" ? " ai-review" : "";
      nodes.push(
        <mark
          key={`${m.mark.id}:${hiStart}`}
          className={`cleaned-mark${aiClass}`}
          style={{ background: colorInfo(m.mark.color).hex }}
          title={
            threadStatus === "pending_review"
              ? `${m.mark.note ? `${m.mark.note} · ` : ""}AI 已回复（待我验收，点击编辑或在侧栏查看）`
              : threadStatus === "open"
                ? `${m.mark.note ? `${m.mark.note} · ` : ""}待 AI 回复（点击编辑）`
                : m.mark.note
                  ? `${m.mark.note}（点击编辑标注）`
                  : "点击编辑或删除标注"
          }
          onClick={(e) => {
            e.stopPropagation();
            editMark(m.mark, e.clientX, e.clientY);
          }}
        >
          {p.text.slice(hiStart, hiEnd)}
        </mark>,
      );
      cursor = hiEnd;
    }
    if (cursor < sEnd) nodes.push(p.text.slice(cursor, sEnd));
    return nodes;
  }
  useEffect(() => {
    if (viewMode !== "article" || collapsed || !cleanedParagraphs.length) {
      setArticleProgress((prev) => (prev === 0 ? prev : 0));
      setArticleRailDots((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const body = bodyRef.current;
    if (!body) return;
    const updateProgress = () => {
      const maxScroll = body.scrollHeight - body.clientHeight;
      if (maxScroll <= 1) {
        setArticleProgress(100);
      } else {
        setArticleProgress(Math.max(0, Math.min(100, (body.scrollTop / maxScroll) * 100)));
      }
    };
    const updateDots = () => {
      const firstByMarkId = new Map<string, { paragraphIndex: number; mark: VideoMark }>();
      for (const [pIdx, list] of cleanedMarksByParagraph.entries()) {
        for (const item of list) {
          if (!firstByMarkId.has(item.mark.id)) {
            firstByMarkId.set(item.mark.id, { paragraphIndex: pIdx, mark: item.mark });
          }
        }
      }
      const totalHeight = Math.max(1, body.scrollHeight);
      const totalParas = Math.max(1, cleanedParagraphs.length - 1);
      const dots = [...firstByMarkId.values()]
        .map(({ paragraphIndex, mark }) => {
          const el = body.querySelector<HTMLElement>(`.cleaned-para[data-para-index="${paragraphIndex}"]`);
          const rawPct = el
            ? ((el.offsetTop + el.offsetHeight * 0.35) / totalHeight) * 100
            : (paragraphIndex / totalParas) * 100;
          const preview = [mark.text.trim().slice(0, 60), mark.note.trim().slice(0, 60)].filter(Boolean).join(" · ");
          return {
            id: mark.id,
            paragraphIndex,
            topPct: Math.max(2, Math.min(98, rawPct)),
            color: colorInfo(mark.color).hex,
            title: preview || `${subtitleTime(mark.time)} 高亮`,
            mark,
          };
        })
        .sort((a, b) => a.topPct - b.topPct);
      setArticleRailDots(dots);
    };
    const refreshAll = () => {
      updateProgress();
      updateDots();
    };
    const frame = requestAnimationFrame(refreshAll);
    body.addEventListener("scroll", updateProgress, { passive: true });
    window.addEventListener("resize", refreshAll);
    return () => {
      cancelAnimationFrame(frame);
      body.removeEventListener("scroll", updateProgress);
      window.removeEventListener("resize", refreshAll);
    };
  }, [viewMode, collapsed, fullscreen, zoomPct, cleanedParagraphs, cleanedMarksByParagraph]);
  function jumpCleanedParagraph(paragraphIndex: number) {
    const body = bodyRef.current;
    const el = body?.querySelector<HTMLElement>(`.cleaned-para[data-para-index="${paragraphIndex}"]`);
    if (!body || !el) return;
    const r = el.getBoundingClientRect();
    const vp = body.getBoundingClientRect();
    body.scrollTo({ top: body.scrollTop + (r.top + r.bottom - vp.top - vp.bottom) / 2, behavior: "smooth" });
  }
  function renderCleanedParagraphText(p: CleanedParagraph) {
    const sentences = cleanedSentenceMap.get(p.index) ?? [
      {
        id: `${p.index}:0`,
        paragraphIndex: p.index,
        sentenceIndex: 0,
        offsetInParagraph: 0,
        start: p.time ?? 0,
        end: (p.time ?? 0) + 25,
        text: p.text,
      },
    ];
    const resolvedMarks = (cleanedMarksByParagraph.get(p.index) ?? []).map((item) => ({
      mark: item.mark,
      quote: p.text.slice(item.start, item.end),
      start: item.start,
      end: item.end,
    }));

    if (p.time === null) {
      return renderSentenceWithMarks(
        p,
        {
          id: `${p.index}:0`,
          paragraphIndex: p.index,
          sentenceIndex: 0,
          offsetInParagraph: 0,
          start: 0,
          end: 0,
          text: p.text,
        },
        resolvedMarks,
      );
    }

    return sentences.map((s) => (
      <span
        key={s.id}
        data-sentence-id={s.id}
        className={`cue cleaned-sentence${!fullscreen && activeCleanedId === s.id ? " active" : ""}${!fullscreen && cleanedHover?.sentence.id === s.id ? " hovered" : ""}`}
        onMouseEnter={(e) => scheduleCleanedHover(s, e)}
        onMouseLeave={scheduleCleanedHoverHide}
        onMouseDown={clearCleanedHoverTimers}
      >
        {renderSentenceWithMarks(p, s, resolvedMarks)}
      </span>
    ));
  }
  function renderCleanedListItem(rawLine: string, idx: number) {
    const content = rawLine.replace(/^[-*]\s+/, "").trim();
    const tocMatch = content.match(/^(\d{1,2}:\d{2}(?::\d{2})?)\s+(.+)$/);
    if (tocMatch) {
      const sec = parseTimestampTag(tocMatch[1]);
      return (
        <li key={idx}>
          {sec !== null ? (
            <button
              type="button"
              className="cleaned-toc-time"
              onClick={() => void seek({ start: sec, end: sec + 0.001, text: "" })}
              title={`跳转到 ${tocMatch[1]}`}
            >
              {tocMatch[1]}
            </button>
          ) : (
            <span className="cleaned-toc-time">{tocMatch[1]}</span>
          )}
          <span>{tocMatch[2]}</span>
        </li>
      );
    }
    const boldMatch = content.match(/^\*\*(.+?)\*\*([：:]?)\s*([\s\S]*)$/);
    if (boldMatch) {
      return (
        <li key={idx}>
          <strong>{boldMatch[1]}</strong>
          {boldMatch[2]}
          {boldMatch[3]}
        </li>
      );
    }
    return <li key={idx}>{content}</li>;
  }
  function handleCleanedSelectionEnd(event: MouseEvent) {
    const articleEl = cleanedArticleRef.current;
    if (event.button !== 0 || !articleEl) return;
    const rootNode = articleEl.getRootNode() as ShadowRoot & { getSelection?: () => Selection | null };
    const sel =
      typeof rootNode.getSelection === "function"
        ? rootNode.getSelection()
        : window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount || !sel.toString().trim()) return;
    const range = sel.getRangeAt(0);
    if (range.commonAncestorContainer.getRootNode() !== rootNode) return;

    const segments = extractCleanedSelectionSegments(articleEl, cleanedParagraphs, range);
    if (!segments.length) return;

    setMarkError("");
    if (segments.length === 1) {
      const seg = segments[0];
      const sentences = cleanedSentenceMap.get(seg.paragraph.index) ?? [];
      const matchedSentence = sentences.find(
        (s) => seg.startOffset >= s.offsetInParagraph && seg.startOffset < s.offsetInParagraph + s.text.length,
      );
      const sec = matchedSentence ? matchedSentence.start : (seg.paragraph.time ?? 0);
      const endSec = matchedSentence?.end ?? sec + 25;
      setDraft({
        kind: "subtitle",
        time: sec,
        trackId: "deepseek-article",
        from: { index: seg.paragraph.index, start: sec, end: endSec, text: seg.text },
        to: { index: Math.max(0, seg.startOffset), start: sec, end: endSec, text: seg.text },
        text: seg.text,
        note: "",
        color: library ? initialHighlightColor(library) : "yellow",
        x: event.clientX,
        y: event.clientY,
        expanded: false,
        preserveSelection: true,
      });
      return;
    }

    const first = segments[0];
    const last = segments[segments.length - 1];
    const firstSentences = cleanedSentenceMap.get(first.paragraph.index) ?? [];
    const lastSentences = cleanedSentenceMap.get(last.paragraph.index) ?? [];
    const firstSentence = firstSentences.find(
      (s) => first.startOffset >= s.offsetInParagraph && first.startOffset < s.offsetInParagraph + s.text.length,
    );
    const lastOffset = Math.max(0, last.endOffset - 1);
    const lastSentence = lastSentences.find(
      (s) => lastOffset >= s.offsetInParagraph && lastOffset < s.offsetInParagraph + s.text.length,
    );
    const firstSec = firstSentence ? firstSentence.start : (first.paragraph.time ?? 0);
    const firstEndSec = firstSentence?.end ?? firstSec + 25;
    const lastSec = lastSentence ? lastSentence.start : (last.paragraph.time ?? firstSec);
    const lastEndSec = lastSentence?.end ?? lastSec + 25;
    const fullText = segments.map((s) => s.text).join("\n\n");

    setDraft({
      kind: "subtitle",
      time: firstSec,
      trackId: "deepseek-article",
      from: { index: first.paragraph.index, start: firstSec, end: firstEndSec, text: first.text },
      to: { index: last.paragraph.index, start: lastSec, end: lastEndSec, text: last.text },
      text: fullText,
      note: "",
      color: library ? initialHighlightColor(library) : "yellow",
      x: event.clientX,
      y: event.clientY,
      expanded: false,
      preserveSelection: true,
    });
  }
  function startCleanedSelection(event: React.MouseEvent<HTMLDivElement>) {
    if (viewMode !== "article" || event.button !== 0) return;
    const targetEl = event.target as Element | null;
    if (targetEl?.closest("button, input, textarea, select, a, .cue-time-popup, .video-editor")) return;
    if (finishCleanedSelection.current) {
      document.removeEventListener("mouseup", finishCleanedSelection.current);
    }
    const finish = (up: MouseEvent) => {
      finishCleanedSelection.current = null;
      handleCleanedSelectionEnd(up);
    };
    finishCleanedSelection.current = finish;
    document.addEventListener("mouseup", finish, { once: true });
  }
  return (
    <section
      ref={panelRef}
      popover={fullscreen ? "manual" : undefined}
      className={`transcript${fullscreen ? " fullscreen" : ""}`}
      aria-label="LocalMark 字幕列表"
      style={
        fullscreen
          ? ({ "--zoom": `${zoomPct}%`, "--zoom-scale": String(zoomPct / 100) } as React.CSSProperties)
          : undefined
      }
    >
      <header>
        <button
          className="heading"
          aria-expanded={!collapsed}
          onClick={() => {
            if (fullscreen) {
              setFullscreen(false);
              return;
            }
            if (!collapsed && sourcePopup.current?.matches(":popover-open")) sourcePopup.current.hidePopover();
            setCollapsed(!collapsed);
          }}
        >
          <span>LocalMark</span>
          {!fullscreen && <span className="chevron">{collapsed ? "+" : "−"}</span>}
        </button>
        {fullscreen && (
          <div className="zoom-controls" role="group" aria-label="文字缩放">
            <button
              type="button"
              className="header-action zoom-btn"
              disabled={zoomPct <= 85}
              onClick={() => setZoomPct((z) => Math.max(85, z - 15))}
              title="缩小文字"
            >
              A-
            </button>
            <span className="zoom-label">{zoomPct}%</span>
            <button
              type="button"
              className="header-action zoom-btn"
              disabled={zoomPct >= 145}
              onClick={() => setZoomPct((z) => Math.min(145, z + 15))}
              title="放大文字"
            >
              A+
            </button>
          </div>
        )}
        <button
          type="button"
          className="header-action fullscreen-toggle"
          aria-pressed={fullscreen}
          onClick={() => {
            if (collapsed) setCollapsed(false);
            setFullscreen((v) => !v);
          }}
          title={fullscreen ? "退出全屏（Esc）" : "全屏阅读与标注"}
        >
          {fullscreen ? "还原" : "全屏"}
        </button>
        <button
          className="retry"
          disabled={busy}
          onClick={() => void load(true)}
          title="重新加载字幕"
        >
          重试
        </button>
      </header>
      {!collapsed && cleanedParagraphs.length > 0 && (
        <div className="view-tabs" role="tablist" aria-label="字幕视图切换">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "subtitles"}
            className={viewMode === "subtitles" ? "active" : ""}
            onClick={() => setViewMode("subtitles")}
          >
            时间轴字幕
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "article"}
            className={viewMode === "article" ? "active" : ""}
            onClick={() => setViewMode("article")}
          >
            整理文字版
          </button>
        </div>
      )}
      {!collapsed && (
        <>
          <div className="body-shell">
          {viewMode === "subtitles" && hasTranscript && !!subtitleMarks.length && <div className="annotation-rail" aria-label="视频标注位置">
            {subtitleMarks.map(mark => {
              const end = Math.max(data?.cues.at(-1)?.end ?? 1, ...subtitleMarks.map(item => item.time + 0.01));
              return <button key={mark.id} type="button" style={{ top: `${Math.max(1, Math.min(98, mark.time / end * 100))}%`, background: colorInfo(mark.color).hex }}
                title={`${videoMarkLabel(mark.kind)} ${subtitleTime(mark.time)} ${mark.text.slice(0, 80)} ${mark.note.slice(0, 80)}`}
                aria-label={`滚动到${subtitleTime(mark.time)}的标注`}
                onClick={() => void jumpRail(mark)} />;
            })}
          </div>}
          {fullscreen && viewMode === "article" && cleanedParagraphs.length > 0 && (
            <div className="cleaned-timeline-rail" aria-label="阅读进度与高亮导航">
              <div className="cleaned-timeline-track">
                <div className="cleaned-timeline-fill" style={{ height: `${articleProgress}%` }} />
              </div>
              {articleRailDots.map((dot) => (
                <button
                  key={dot.id}
                  type="button"
                  className="cleaned-timeline-dot"
                  style={{ top: `${dot.topPct}%`, background: dot.color }}
                  title={dot.title}
                  aria-label={`跳转到高亮：${dot.title}`}
                  onClick={() => jumpCleanedParagraph(dot.paragraphIndex)}
                />
              ))}
            </div>
          )}
          <div
            ref={bodyRef}
            className={`body${following ? " following" : ""}${viewMode === "article" ? " article-mode" : ""}`}
            aria-busy={busy || asrBusy}
            onMouseDown={startCleanedSelection}
          >
            {viewMode === "article" && cleanedParagraphs.length > 0 ? (
              <div ref={cleanedArticleRef} className="cleaned-article" onScroll={() => setCleanedHover(null)}>
                {cleanedParagraphs.map((p) => {
                  if (p.kind === "divider") {
                    return <hr key={p.index} className="cleaned-divider" />;
                  }
                  if (p.kind === "speaker") {
                    return <div key={p.index} className="cleaned-speaker">{p.text}</div>;
                  }
                  if (p.kind === "list") {
                    return (
                      <ul key={p.index} className="cleaned-list">
                        {p.text.split("\n").map((line, idx) => renderCleanedListItem(line, idx))}
                      </ul>
                    );
                  }
                  if (p.heading) {
                    const HeadingTag = p.headingLevel === 2 ? "h2" : "h3";
                    const hasTrailingTs = /[（(]\d{1,2}:\d{2}(?::\d{2})?[）)]\s*$/.test(p.text);
                    return (
                      <HeadingTag key={p.index} className={`cleaned-heading cleaned-h${p.headingLevel ?? 3}`}>
                        {!fullscreen && p.time !== null && !hasTrailingTs && (
                          <button
                            type="button"
                            className="paragraph-time"
                            onClick={() => void seek({ start: p.time!, end: p.time! + 0.001, text: "" })}
                            title={`跳转到 ${subtitleTime(p.time)}`}
                          >
                            {subtitleTime(p.time)}
                          </button>
                        )}
                        {p.time !== null && hasTrailingTs ? (
                          <button
                            type="button"
                            className="cleaned-heading-jump"
                            onClick={() => void seek({ start: p.time!, end: p.time! + 0.001, text: "" })}
                            title={`跳转到 ${subtitleTime(p.time)}`}
                          >
                            {p.text}
                          </button>
                        ) : (
                          <span>{p.text}</span>
                        )}
                      </HeadingTag>
                    );
                  }
                  const inlineNotes: VideoMark[] = [];
                  const seenNoteIds = new Set<string>();
                  for (const item of cleanedMarksByParagraph.get(p.index) ?? []) {
                    if (item.isLastSegment && item.mark.note.trim() && !seenNoteIds.has(item.mark.id)) {
                      seenNoteIds.add(item.mark.id);
                      inlineNotes.push(item.mark);
                    }
                  }
                  return (
                    <React.Fragment key={p.index}>
                      <div
                        data-para-index={p.index}
                        className={`subtitle-paragraph cleaned-para${fullscreen || p.time === null ? " no-time" : ""}`}
                      >
                        {!fullscreen && p.time !== null && (
                          <button
                            type="button"
                            className="paragraph-time"
                            onClick={() => void seek({ start: p.time!, end: p.time! + 0.001, text: "" })}
                            title={`跳转到 ${subtitleTime(p.time)}`}
                          >
                            {subtitleTime(p.time)}
                          </button>
                        )}
                        <p className="paragraph-text cleaned-text">{renderCleanedParagraphText(p)}</p>
                      </div>
                      {inlineNotes.length > 0 && (
                        <div className="cleaned-inline-notes">
                          {inlineNotes.map((noteMark) => (
                            <button
                              key={noteMark.id}
                              type="button"
                              className="cleaned-inline-note"
                              style={{ ["--note-color" as string]: colorInfo(noteMark.color).hex }}
                              title="点击编辑或删除批注"
                              onClick={(e) => {
                                e.stopPropagation();
                                editMark(noteMark, e.clientX, e.clientY);
                              }}
                            >
                              {noteMark.note.trim()}
                            </button>
                          ))}
                        </div>
                      )}
                    </React.Fragment>
                  );
                })}
                {!fullscreen && cleanedHover && (
                  <div
                    className="cue-time-popup"
                    style={{
                      left: `${cleanedHover.x}px`,
                      top: `${cleanedHover.y}px`,
                      transform: "translate(-50%, -100%)",
                      zIndex: 25,
                    }}
                    onMouseEnter={clearCleanedHoverTimers}
                    onMouseLeave={scheduleCleanedHoverHide}
                  >
                    <button
                      type="button"
                      className="cue-time-button"
                      onClick={() => {
                        const s = cleanedHover.sentence;
                        setCleanedHover(null);
                        void seek({ start: s.start, end: s.end, text: s.text });
                      }}
                      title={`跳转到 ${subtitleTime(cleanedHover.sentence.start)} 并暂停`}
                    >
                      {subtitleTime(cleanedHover.sentence.start)}
                    </button>
                  </div>
                )}
              </div>
            ) : !hasTranscript ? (
              <>
                <div className={`message${error || asrError ? " error" : ""}`} role={error || asrError ? "alert" : "status"}>
                  <strong>{asrBusy ? asrStage || "正在服务器语音识别…" : busy ? loadingStage : error ? "字幕暂不可用" : "当前没有可显示的字幕"}</strong>
                  {error && !asrBusy && <p>{error}</p>}
                  {asrError && <p>{asrError}</p>}
                  {!busy && (
                    <div className="fallback-actions">
                      <button type="button" disabled={asrBusy} onClick={() => void load(true)}>重新加载字幕</button>
                      <button type="button" className="asr-btn" disabled={asrBusy} onClick={() => void startServerAsr()}>
                        {asrBusy ? "识别中…" : "服务器语音识别"}
                      </button>
                    </div>
                  )}
                  <p>仍可按当前播放时间截图、添加关键帧和评论。</p>
                </div>
                <div className="video-point-list" aria-label="视频时间点标注">
                  {[...marks].sort((a, b) => a.time - b.time || a.createdAt.localeCompare(b.createdAt)).map(mark =>
                    <article className="video-point-card" key={mark.id} data-mark-id={mark.id} style={{ "--annotation": colorInfo(mark.color).hex } as React.CSSProperties}>
                      <button type="button" className="video-point-jump" title={`跳转到 ${subtitleTime(mark.time)} 并暂停`}
                        onClick={() => void seek({ start: mark.time, end: mark.time + 0.001, text: "" })}>
                        <span className="video-point-heading">
                          {mark.kind === "screenshot" ? <ScreenshotImage mark={mark} size="comment" /> : <Icon name={mark.kind === "keyframe" ? "bookmark" : "comment"} size={15} />}
                          <strong>{videoMarkLabel(mark.kind)} · {subtitleTime(mark.time)}</strong>
                        </span>
                        {mark.text && <span className="video-point-quote">{mark.text}</span>}
                        {mark.note && <span className="video-point-note">{mark.note}</span>}
                      </button>
                      <button type="button" className="video-point-edit" aria-label={`编辑${videoMarkLabel(mark.kind)}`} disabled={markBusy}
                        onClick={event => editMark(mark, event.clientX, event.clientY)}><Icon name="pen" size={14} /></button>
                      <button type="button" className="video-point-delete" aria-label={`删除${videoMarkLabel(mark.kind)}`} disabled={markBusy}
                        onClick={() => void deleteMark(mark)}><Icon name="trash" size={14} /></button>
                    </article>)}
                </div>
              </>
            ) : (
              <>
                {!!query.trim() && !matches.length && (
                  <p className="message" role="status">
                    没有匹配的字幕。
                  </p>
                )}
                <TranscriptParagraphs
                  items={items}
                  matches={matches}
                  activeMatch={activeMatch}
                  seconds={paragraphSeconds}
                  current={current}
                  fullscreen={fullscreen}
                  marks={subtitleMarks}
                  trackId={data?.selected ?? ""}
                  onSeek={(cue) => void seek(cue)}
                  onMarkerSeek={(seconds) => void seek({ start: seconds, end: seconds + 0.001, text: "" })}
                  onSelection={(first, last, x, y) => {
                    if (!data) return;
                    setMarkError("");
                    setDraft({ kind: "subtitle", time: first.cue.start, trackId: data.selected,
                      from: videoCueRef(first.cue, first.index), to: videoCueRef(last.cue, last.index),
                      text: data.cues.slice(first.index, last.index + 1).map(cue => cue.text).join(" "),
                      note: "", color: library ? initialHighlightColor(library) : "yellow", x, y, expanded: false,
                      preserveSelection: true });
                  }}
                  onEdit={editMark}
                />
              </>
            )}
          </div>
          </div>
          {seekError && (
            <p className="seek-error" role="alert">
              {seekError}
            </p>
          )}
        </>
      )}
      {!collapsed && <div className="video-quick-tools">
        <button type="button" className={`icon-button locate-button${following ? " following" : ""}${holdingLocate ? " holding" : ""}`}
          aria-label="定位当前播放字幕" aria-pressed={following}
          aria-keyshortcuts={isMacPlatform() ? "Control+G" : "Alt+G"}
          title={following
            ? `正在跟随当前字幕（${isMacPlatform() ? "Ctrl+G" : "Alt+G"}）；长按 1 秒退出，单击立即定位`
            : `单击定位当前字幕；长按 1 秒开启持续居中（${isMacPlatform() ? "Ctrl+G" : "Alt+G"}）`}
          disabled={busy || !data?.cues.length}
          onPointerDown={event => {
            if (!event.isPrimary || event.button !== 0) return;
            locatePointer.current = event.pointerId;
            event.currentTarget.setPointerCapture(event.pointerId);
            startLocateHold();
          }}
          onPointerMove={event => {
            if (locatePointer.current !== event.pointerId) return;
            const rect = event.currentTarget.getBoundingClientRect();
            if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
              suppressLocateClick.current = true;
              stopLocateHold();
            }
          }}
          onPointerUp={event => { if (locatePointer.current === event.pointerId) stopLocateHold(); }}
          onPointerCancel={event => {
            if (locatePointer.current === event.pointerId) {
              suppressLocateClick.current = true;
              stopLocateHold();
            }
          }}
          onContextMenu={event => event.preventDefault()}
          onKeyDown={event => {
            if (event.key !== " " && event.key !== "Enter") return;
            event.preventDefault();
            if (!event.repeat) startLocateHold();
          }}
          onKeyUp={event => {
            if (event.key !== " " && event.key !== "Enter") return;
            event.preventDefault();
            const held = suppressLocateClick.current;
            stopLocateHold();
            suppressLocateClick.current = false;
            if (!held) void locatePlaybackCue();
          }}
          onBlur={stopLocateHold}
          onClick={() => {
            if (suppressLocateClick.current) { suppressLocateClick.current = false; return; }
            void locatePlaybackCue();
          }}>
          {(holdingLocate || following) && <svg className="locate-progress" viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="11" /></svg>}
          <Icon name="locate" size={17} />
        </button>
        <button type="button" className="icon-button" aria-label="截图并标注" title="截图" disabled={markBusy} onClick={() => void quickSave("screenshot")}><Icon name="image" size={17} /></button>
        <button type="button" className="icon-button" aria-label="快捷高亮当前句" aria-keyshortcuts="Alt+B" title="快捷高亮当前句（Alt+B / Option+B）" disabled={markBusy} onClick={() => void quickSave("keyframe")}><Icon name="bookmark" size={17} /></button>
        <div className={`quick-input${quickExpanded ? " expanded" : ""}`}>
          <textarea ref={quickInput} aria-label={hasTranscript ? "当前字幕批注" : "当前视频时间点评论"} aria-keyshortcuts="Shift+Enter" title="在页面按 Shift+Enter 快速输入" placeholder={hasTranscript ? "给当前字幕写批注…" : "给当前视频时间点写评论…"} value={quickNote} rows={1} maxLength={100000}
            onFocus={() => setQuickExpanded(true)} onChange={event => setQuickNote(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); void quickSave(hasTranscript ? "subtitle" : "comment"); } }} />
          {quickExpanded && <button type="button" disabled={markBusy || !quickNote.trim()} onClick={() => void quickSave(hasTranscript ? "subtitle" : "comment")}>保存</button>}
        </div>
      </div>}
      {!collapsed && markError && <p className="mark-error" role="alert">{markError}</p>}
      {!collapsed && <footer>
        <button
          ref={sourceButton}
          className="icon-button source-toggle"
          aria-label="字幕来源"
          title="字幕来源"
          popoverTarget="lm-transcript-source"
          aria-expanded={sourceOpen}
        >
          <Icon name="help" size={16} />
        </button>
          <div className={`tools${searchOpen ? " search-open" : ""}`}>
            <button type="button" className="transcript-download" aria-label="下载视频字幕 Markdown"
              title={hasTranscript ? target.site === "youtube" ? "下载内容转文字与播放器字幕 Markdown" : "下载当前视频的完整字幕 Markdown" : "字幕加载成功后可下载"}
              disabled={!hasTranscript || downloadBusy}
              onClick={() => void downloadCaptions()}>
              <Icon name="download" size={16} />
              <span>{downloadBusy ? "下载中…" : "下载字幕"}</span>
            </button>
            <button
              type="button"
              className="transcript-download transcript-clean-btn"
              aria-label={cleanedMarkdown ? "重新用 DeepSeek 整理文字版" : "用 DeepSeek 整理为中文文字版"}
              title={
                cleanBusy
                  ? cleanStage || "服务器正在后台整理…"
                  : hasTranscript
                    ? "用 DeepSeek 整理为简体中文文字版（非中文自动翻译；服务器后台运行不中断）"
                    : "获取字幕后可整理"
              }
              disabled={!hasTranscript || cleanBusy}
              onClick={() => void startServerClean()}
            >
              <span>{cleanBusy ? "整理中…" : cleanedMarkdown ? "重整" : "整理"}</span>
            </button>
            <div className="search-control">
              {searchOpen && (
                <input
                  ref={searchInput}
                  id="lm-transcript-search"
                  type="search"
                  aria-label="在字幕中搜索"
                  placeholder="在字幕中搜索"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setSearchMatch(0);
                    if (e.target.value.trim()) setFollowing(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      closeSearch();
                    } else if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                      e.preventDefault();
                      moveMatch(e.shiftKey ? -1 : 1);
                    }
                  }}
                />
              )}
              {searchOpen && <>
                <span className="search-count" aria-label={`第 ${matches.length ? activeMatch + 1 : 0} 项，共 ${matches.length} 项`} role="status">
                  {matches.length ? activeMatch + 1 : 0}/{matches.length}
                </span>
                <button type="button" className="icon-button search-nav search-prev" aria-label="上一个匹配" title="上一个匹配（Shift+Enter）" disabled={!matches.length} onClick={() => moveMatch(-1)}><Icon name="arrow" size={16} /></button>
                <button type="button" className="icon-button search-nav search-next" aria-label="下一个匹配" title="下一个匹配（Enter）" disabled={!matches.length} onClick={() => moveMatch(1)}><Icon name="arrow" size={16} /></button>
              </>}
              <button
                ref={searchButton}
                className="icon-button search-toggle"
                aria-label={searchOpen ? "收起搜索" : "搜索字幕"}
                title={searchOpen ? "收起搜索" : "搜索字幕"}
                aria-expanded={searchOpen}
                aria-controls="lm-transcript-search"
                onClick={() =>
                  searchOpen ? closeSearch() : setSearchOpen(true)
                }
              >
                <Icon name={searchOpen ? "close" : "search"} size={18} />
              </button>
            </div>
            <button type="button" className="icon-button theme-toggle"
              aria-label="深色背景" aria-pressed={theme === "dark"}
              title={theme === "dark" ? "切换为白色背景" : "切换为黑色背景"}
              onClick={onToggleTheme}>
              <Icon name={theme === "dark" ? "sun" : "moon"} size={18} />
            </button>
          </div>
        <span className="build-version">v{__LOCALMARK_VERSION__}</span>
      </footer>}
      {draft && <div ref={composerRef} popover="manual" className={`video-editor${draft.expanded ? " expanded" : ""}`}
        role="dialog" aria-label={draft.id ? "编辑视频标注" : "新建字幕标注"}
        style={{ left: Math.max(8, Math.min(innerWidth - (draft.expanded ? 350 : 250), draft.x + 8)), top: Math.max(8, Math.min(innerHeight - 190, draft.y + 8)) }}>
        <div className="video-editor-head">
          <div className="video-colors" role="group" aria-label="高亮颜色">
            {(library ? highlightPalette(library) : ["pink", "yellow", "green"] as Color[]).map(color => <button key={color}
              type="button" className={draft.color === color ? "selected" : ""} disabled={markBusy}
              aria-label={colorInfo(color).name} aria-pressed={draft.color === color} title={`${colorInfo(color).name} · 保存标注`}
              style={{ background: colorInfo(color).hex }} onMouseDown={event => event.preventDefault()} onClick={() => void saveDraft(color)} />)}
          </div>
          {draft.old && <button type="button" className="video-delete" disabled={markBusy} onClick={() => void deleteMark(draft.old!)}>删除</button>}
          <button type="button" aria-label="关闭标注窗" disabled={markBusy} onClick={() => setDraft(null)}><Icon name="close" size={15} /></button>
        </div>
        <div className="video-editor-input">
          <textarea ref={draftInput} aria-label="批注" rows={1} maxLength={100000} placeholder="写下想法或向 AI 提问（Enter 保存，Cmd/Ctrl+Enter 待处理）…"
            value={draft.note} onFocus={() => setDraft(current => current ? { ...current, expanded: true } : current)}
            onChange={event => setDraft(current => current ? { ...current, note: event.target.value, expanded: true } : current)}
            onKeyDown={event => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault(); void saveDraft(undefined, { needAi: true });
              } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault(); void saveDraft();
              }
            }} />
          {draft.expanded && (
            <div className="video-editor-actions">
              <button type="button" className="video-editor-save" disabled={markBusy} onClick={() => void saveDraft()}>保存</button>
              <button type="button" className="video-editor-ai" disabled={markBusy}
                title="保存并交给 AI 解答（Cmd/Ctrl+Enter）"
                onClick={() => void saveDraft(undefined, { needAi: true })}>待处理</button>
            </div>
          )}
          {draft.id && threadByMarkId.get(draft.id) && (() => {
            const t = threadByMarkId.get(draft.id!)!;
            const label = t.status === "open" ? "待 AI 回复" : t.status === "pending_review" ? "待我验收" : t.status === "resolved" ? "已解决" : "笔记";
            return (
              <div className="video-editor-thread-status">
                <span className={`video-editor-thread-pill status-${t.status}`}>{label}</span>
                <span>{t.replies.length > 0 ? `${t.replies.length} 条回复 · 在侧栏查看` : "可在侧栏查看进度"}</span>
              </div>
            );
          })()}
        </div>
      </div>}
      <div
        ref={sourcePopup}
        id="lm-transcript-source"
        className="source-popup"
        popover="auto"
        role="dialog"
        aria-label="字幕来源详情"
        onToggle={(e) => {
          const open = e.currentTarget.matches(":popover-open");
          setSourceOpen(open);
          if (open) positionSource();
        }}
      >
        <div className="source-heading">
          <strong>字幕来源</strong>
          <button
            className="icon-button"
            aria-label="关闭字幕来源"
            popoverTarget="lm-transcript-source"
            popoverTargetAction="hide"
          >
            <Icon name="close" size={16} />
          </button>
        </div>
        {data && !error ? (
          <>
            <p>{data.source}</p>
            {data.details && <p>{data.details}</p>}
          </>
        ) : (
          <p>字幕来源尚未加载。</p>
        )}
      </div>
    </section>
  );
}

const VIDEO_SHORTCUT_TOAST_ID = "localmark-video-shortcut-toast";
let shortcutToastTimer: ReturnType<typeof setTimeout> | null = null;

export function resolveToastContainer(doc: Document = document): HTMLElement | null {
  const fs = doc.fullscreenElement;
  if (
    fs instanceof HTMLElement &&
    !(fs instanceof HTMLIFrameElement) &&
    !(fs instanceof HTMLVideoElement)
  ) {
    return fs;
  }
  return doc.body;
}

export const LOCATE_HOLD_MS = 1000;

export function isMacPlatform(nav: { platform?: string; userAgent?: string } = navigator): boolean {
  const hint = `${nav.platform ?? ""} ${nav.userAgent ?? ""}`;
  return /Mac|iPhone|iPad|iPod/i.test(hint);
}

export function isLocateShortcutDown(
  event: Pick<KeyboardEvent, "code" | "key" | "ctrlKey" | "altKey" | "metaKey" | "shiftKey" | "isComposing" | "keyCode">,
  mac = isMacPlatform(),
): boolean {
  if (event.isComposing || event.keyCode === 229) return false;
  if (event.metaKey || event.shiftKey) return false;
  const isG = event.code === "KeyG" || event.key.toLowerCase() === "g";
  if (!isG) return false;
  return mac ? (event.ctrlKey && !event.altKey) : (event.altKey && !event.ctrlKey);
}

export function isLocateShortcutRelease(
  event: Pick<KeyboardEvent, "code" | "key">,
  mac = isMacPlatform(),
): boolean {
  if (event.code === "KeyG" || event.key.toLowerCase() === "g") return true;
  if (mac) return event.key === "Control" || event.code === "ControlLeft" || event.code === "ControlRight";
  return event.key === "Alt" || event.code === "AltLeft" || event.code === "AltRight";
}

export function showVideoShortcutToast(text: string, isError = false, doc: Document = document) {
  if (shortcutToastTimer) {
    clearTimeout(shortcutToastTimer);
    shortcutToastTimer = null;
  }
  doc.getElementById(VIDEO_SHORTCUT_TOAST_ID)?.remove();
  const container = resolveToastContainer(doc);
  if (!container) return;
  const toast = doc.createElement("div");
  toast.id = VIDEO_SHORTCUT_TOAST_ID;
  toast.setAttribute("role", "status");
  toast.setAttribute("aria-live", "polite");
  toast.textContent = text;
  toast.style.cssText = [
    "all:initial",
    "position:fixed",
    "top:24px",
    "right:24px",
    "z-index:2147483647",
    "pointer-events:none",
    "padding:9px 14px",
    "border-radius:10px",
    `background:${isError ? "rgba(153, 27, 27, 0.92)" : "rgba(24, 24, 27, 0.88)"}`,
    "color:#fff",
    "font:500 13px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif",
    "box-shadow:0 8px 24px rgba(0, 0, 0, 0.28)",
    "border:1px solid rgba(255, 255, 255, 0.14)",
    "backdrop-filter:blur(8px)",
    "transition:opacity 0.2s ease",
    "opacity:1",
  ].join(";");
  container.appendChild(toast);
  shortcutToastTimer = setTimeout(() => {
    toast.style.opacity = "0";
    shortcutToastTimer = setTimeout(() => {
      toast.remove();
      shortcutToastTimer = null;
    }, 220);
  }, 1800);
}

export function mountVideoTranscript() {
  // Only video-site tabs need the placement/navigation poll (including SPA entry).
  if (
    !/^(www\.)?(youtube\.com|bilibili\.com|gdcvault\.com)$/.test(
      location.hostname,
    )
  )
    return () => {};
  document.getElementById(HOST)?.remove();
  let host: HTMLElement | null = null,
    root: Root | null = null,
    key = "",
    renderedTheme: VideoTheme | null = null,
    themeOverride: VideoTheme | null = null,
    manuallyChosen = false,
    disposed = false;
  const toggleTheme = () => {
    themeOverride = host?.getAttribute("data-theme") === "dark" ? "light" : "dark";
    manuallyChosen = true;
    update();
    void chrome.storage.local.set({ [THEME_STORAGE_KEY]: themeOverride });
  };
  function clear() {
    root?.unmount();
    host?.remove();
    root = null;
    host = null;
    key = "";
    renderedTheme = null;
  }
  function update() {
    if (!chrome.runtime.id) {
      clear();
      clearInterval(timer);
      return;
    }
    const target = videoTarget(location.href);
    if (!target) {
      if (host) clear();
      return;
    }
    if (key && key !== target.key) clear();
    let parent: Element | null,
      before: Element | null = null;
    if (target.site === "youtube") {
      parent =
        document.querySelector("ytd-watch-flexy #secondary-inner") ||
        document.querySelector("ytd-watch-flexy #secondary");
      // YouTube moves the secondary column below the video in one-column mode.
      if (parent)
        before = Array.from(parent.children).find((e) => e !== host) || null;
    } else if (target.site === "gdcvault") {
      before = document.querySelector("#player .right_column .player-info");
      parent =
        before?.parentElement ||
        document.querySelector("#player .right_column");
    } else {
      const anchor = document.querySelector(
        ".right-container #danmukuBox, .right-container .danmaku-box, #danmukuBox",
      );
      parent =
        anchor?.parentElement ||
        document.querySelector(".right-container-inner, .right-container");
      before = anchor;
      if (!before && parent) {
        const up = parent.querySelector(
          ".up-panel-container, .up-info-container, .up-info",
        );
        let child = up;
        while (child && child.parentElement !== parent)
          child = child.parentElement;
        before =
          child?.nextElementSibling ||
          Array.from(parent.children).find((e) => e !== host) ||
          null;
        if (before === host) before = host?.nextElementSibling || null;
      }
    }
    // Bilibili sends a Vue SSR tree before its deferred app hydrates it. Extra
    // children during hydration shift Vue's DOM/component correspondence and
    // can abort the entire page mount. Vue removes this marker synchronously
    // when it takes ownership; document_idle/load alone does not mean ready.
    if (
      !parent ||
      (target.site === "bilibili" && parent.closest("[data-server-rendered]"))
    ) {
      // Avoid leaving the previous placement attached while the SPA rebuilds.
      if (host?.isConnected) host.remove();
      return;
    }
    if (!host) {
      host = document.createElement("div");
      host.id = HOST;
      host.style.cssText =
        "display:block;width:100%;min-width:0;margin:0 0 16px;box-sizing:border-box;";
      const shadow = host.attachShadow({ mode: "open" }),
        sheet = document.createElement("style"),
        mount = document.createElement("div");
      sheet.textContent = style;
      shadow.append(sheet, mount);
      // A page sees the shadow host as the target of composed keyboard events.
      // Keep typing keys inside the editor so video-site shortcuts cannot use them.
      const keepTypingInside = (event: KeyboardEvent) => {
        if (event.composedPath().some(node => node instanceof HTMLElement &&
          (node.isContentEditable || node.matches("input, textarea, select"))))
          event.stopPropagation();
      };
      for (const type of ["keydown", "keyup", "keypress"])
        shadow.addEventListener(type, keepTypingInside as EventListener);
      root = createRoot(mount);
      key = target.key;
    }
    const dark =
      target.site === "youtube"
        ? document.documentElement.hasAttribute("dark")
        : document.documentElement.classList.contains("dark") ||
          document.documentElement.getAttribute("data-theme") === "dark";
    const theme: VideoTheme = themeOverride ?? (dark ? "dark" : "light");
    if (host.getAttribute("data-theme") !== theme)
      host.setAttribute("data-theme", theme);
    if (renderedTheme !== theme) {
      root?.render(<Panel key={key} target={target} theme={theme} onToggleTheme={toggleTheme} />);
      renderedTheme = theme;
    }
    if (host.parentElement !== parent || host.nextElementSibling !== before)
      parent.insertBefore(host, before);
  }
  const timer = setInterval(update, 600);
  update();
  void chrome.storage.local.get(THEME_STORAGE_KEY).then(values => {
    if (disposed || manuallyChosen) return;
    const saved = values[THEME_STORAGE_KEY];
    if (saved === "dark" || saved === "light") {
      themeOverride = saved;
      update();
    }
  });
  return () => {
    disposed = true;
    clearInterval(timer);
    clear();
  };
}
