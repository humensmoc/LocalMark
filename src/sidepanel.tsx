import { colorInfo } from "./model";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  DEFAULT_CATEGORY,
  DEFAULT_CATEGORIES,
  canonicalUrl,
  emptyLibrary,
  inferPageContentStage,
  inferPageSourceType,
  textLink,
  compareMarks,
  resolvePageOpenUrl,
  type Library,
  type Mark,
  type Page,
  type PageThreadStats,
  type VideoMark,
} from "./model";
import {
  CLOUD_AUTH_STORAGE_KEY,
  DEFAULT_CLOUD_SERVER,
  type CloudAnnotationThread,
  type CloudThreadStatus,
} from "./cloud-store";
import {
  matchSelectionPopoverDisabled,
  normalizeSelectionPopoverRules,
  saveSelectionPopoverRules,
  toggleHostSelectionPopoverDisabled,
  toggleUrlSelectionPopoverDisabled,
  watchSelectionPopoverRules,
  type SelectionPopoverDisabledRules,
} from "./selection-popover-rules";
import { videoTarget, subtitleTime } from "./video-transcript";
import { StageChevron } from "./StageChevron";
import { videoMarkLink, videoPageUrl } from "./video-marks";
import { SavedImage, ScreenshotGallery } from "./ScreenshotImage";
import { request } from "./protocol";
import { Icon } from "./Icon";
import { TagBrowser, type TagFilter } from "./TagBrowser";
import { taxonomyToken } from "./taxonomy";
import { PageTags } from "./PageTags";
import { PageCategory } from "./PageCategory";
import { PageComment, type CommentDraft } from "./PageComment";
import { PageTitle, type TitleDraft } from "./PageTitle";
import { PageMetadataLocation } from "./PageMetadataLocation";
import { MetadataImport } from "./MetadataImport";
import { SiteIcon } from "./SiteIcon";
import { PageRating } from "./PageRating";
import { VideoWorkbench } from "./VideoWorkbench";
import { SidePanelVideoTranscript } from "./VideoTranscript";
import { PageCard } from "./PageCard";
import { ensurePageBridge } from "./toolbar";
import { SIDEBAR_PRESENCE_PORT, closeSidePanel, type PageInfo } from "./page-bridge";
import "./ui.css";
import "./sidepanel.css";
declare const __LOCALMARK_VERSION__: string;
type Drafts = {
  comments: Record<string, CommentDraft>;
  titles: Record<string, TitleDraft>;
};
function App({ windowId, initial }: { windowId: number; initial: Drafts }) {
  const [lib, setLib] = useState<Library>(emptyLibrary()),
    [page, setPage] = useState<PageInfo | null>(null),
    [pageError, setPageError] = useState(""),
    [tab, setTab] = useState<"recent" | "tags" | "current" | "video">("current"),
    [search, setSearch] = useState(""),
    [searchCollapsed, setSearchCollapsed] = useState(() => {
      try {
        return localStorage.getItem("localmark.sidepanel.searchCollapsed") === "1";
      } catch {
        return false;
      }
    }),
    [filter, setFilter] = useState<TagFilter>({ category: "", tags: [] }),
    [commentDrafts, setCommentDrafts] = useState(initial.comments),
    [titleDrafts, setTitleDrafts] = useState(initial.titles),
    [articleBusy, setArticleBusy] = useState(false),
    [toast, setToast] = useState(""),
    [cloudServerUrl, setCloudServerUrl] = useState(DEFAULT_CLOUD_SERVER),
    [sourceFilter, setSourceFilter] = useState<"" | "web" | "video_transcript" | "podcast_transcript" | "markdown_doc">(""),
    [webOpenMode, setWebOpenMode] = useState<"original" | "reader">(() => {
      try {
        return localStorage.getItem("localmark.sidepanel.webOpenMode") === "reader" ? "reader" : "original";
      } catch {
        return "original";
      }
    }),
    [disabledRules, setDisabledRules] = useState<SelectionPopoverDisabledRules>(() =>
      normalizeSelectionPopoverRules(null),
    ),
    [threadStatsByPage, setThreadStatsByPage] = useState<Record<string, PageThreadStats>>({}),
    [pageThreads, setPageThreads] = useState<CloudAnnotationThread[]>([]),
    [expandedThreads, setExpandedThreads] = useState<Record<string, boolean>>({}),
    [followUpDrafts, setFollowUpDrafts] = useState<Record<string, string>>({}),
    [threadBusyId, setThreadBusyId] = useState<string | null>(null);
  useEffect(() => {
    void chrome.storage?.local?.get(CLOUD_AUTH_STORAGE_KEY).then((bag) => {
      const auth = bag?.[CLOUD_AUTH_STORAGE_KEY] as { serverUrl?: string } | undefined;
      if (auth?.serverUrl) setCloudServerUrl(auth.serverUrl);
    }).catch(() => {});
  }, []);
  useEffect(() => watchSelectionPopoverRules(setDisabledRules), []);
  const loadThreadStats = async () => {
    try {
      const resp = await chrome.runtime.sendMessage({ type: "cloud-threads-stats" });
      if (resp?.ok && resp.data?.stats) {
        setThreadStatsByPage(resp.data.stats as Record<string, PageThreadStats>);
      }
    } catch {
      // Ignore if offline
    }
  };
  useEffect(() => {
    void loadThreadStats();
  }, []);
  const openPageEntry = (target: Page) =>
    request({ type: "open", url: resolvePageOpenUrl(target, cloudServerUrl, { webOpenMode }) }).catch((e) =>
      tell(String(e)),
    );
  const toggleWebOpenMode = () => {
    setWebOpenMode((prev) => {
      const next = prev === "reader" ? "original" : "reader";
      try {
        localStorage.setItem("localmark.sidepanel.webOpenMode", next);
      } catch {}
      tell(next === "reader" ? "点击卡片将优先用阅读器打开（已保存全文/整理稿时）" : "点击卡片将默认打开原网页");
      return next;
    });
  };
  const rawUrl = page?.url ?? "";
  const url = rawUrl && videoTarget(rawUrl) ? videoPageUrl(videoTarget(rawUrl)!) : rawUrl;
  // The "视频" tab only exists on video pages. While the next page is still connecting
  // (page is null, no error) keep it, so reloading the same video does not reset the tab.
  const onVideoPage = !!rawUrl && !!videoTarget(rawUrl);
  const showVideoTab = onVideoPage || (tab === "video" && !page && !pageError);
  useEffect(() => {
    if (tab === "video" && !showVideoTab) setTab("current");
  }, [tab, showVideoTab]);
  useEffect(() => {
    if (!lib.taxonomy) return;
    setFilter(old => {
      const next: TagFilter = {
        category: lib.taxonomy!.categories.some(x => x.id === old.category) ? old.category : "",
        tags: old.tags.filter(id => lib.taxonomy!.tags.some(x => x.id === id)),
        ...(old.ratings?.length ? { ratings: old.ratings } : {}),
      };
      return JSON.stringify(next) === JSON.stringify(old) ? old : next;
    });
  }, [taxonomyToken(lib)]);
  const current = Object.values(lib.entries).find(
    (e) => e.page.url === url,
  )?.page;
  const legacyCurrent = rawUrl !== url
    ? Object.values(lib.entries).find((e) => e.page.url === rawUrl)?.page
    : undefined;
  // 消息监听器只在挂载时注册一次，闭包里的 current 会停留在首次渲染（通常为空），
  // 因此用 ref 读取最新页面 id，避免 threads-changed 广播时把本页线程清空。
  const currentPageIdRef = useRef<string | undefined>(undefined);
  currentPageIdRef.current = current?.id;
  const loadCurrentThreads = async (pid?: string) => {
    const targetId = pid ?? currentPageIdRef.current;
    if (!targetId) {
      setPageThreads([]);
      return;
    }
    try {
      const resp = await chrome.runtime.sendMessage({ type: "cloud-threads-list", pageId: targetId });
      if (targetId !== currentPageIdRef.current) return;
      if (resp?.ok && Array.isArray(resp.data?.threads)) {
        setPageThreads(resp.data.threads as CloudAnnotationThread[]);
      }
    } catch {
      // Ignore if offline
    }
  };
  useEffect(() => {
    void loadCurrentThreads(current?.id);
  }, [current?.id]);
  const threadByMarkId = new Map<string, CloudAnnotationThread>();
  for (const t of pageThreads) {
    if (t.annotationId) threadByMarkId.set(t.annotationId, t);
  }
  const knownMarkIds = new Set<string>([
    ...(current?.annotations.map((m) => m.id) ?? []),
    ...(current?.videoMarks?.map((m) => m.id) ?? []),
  ]);
  const standaloneThreads = pageThreads.filter((t) => !t.annotationId || !knownMarkIds.has(t.annotationId));
  const disabledMatch = rawUrl ? matchSelectionPopoverDisabled(disabledRules, rawUrl) : null;
  async function toggleDisableUrl() {
    if (!rawUrl) return;
    const next = await saveSelectionPopoverRules(toggleUrlSelectionPopoverDisabled(disabledRules, rawUrl));
    setDisabledRules(next);
    const matched = matchSelectionPopoverDisabled(next, rawUrl);
    tell(matched.byUrl ? "已在本页禁用划词弹窗" : "已恢复本页划词弹窗");
  }
  async function toggleDisableHost() {
    if (!rawUrl) return;
    const next = await saveSelectionPopoverRules(toggleHostSelectionPopoverDisabled(disabledRules, rawUrl));
    setDisabledRules(next);
    const matched = matchSelectionPopoverDisabled(next, rawUrl);
    tell(matched.byHost ? `已在 ${matched.host} 全站禁用划词弹窗` : `已恢复 ${matched.host} 划词弹窗`);
  }
  async function askAiForMark(
    p: Page,
    item: { id: string; text: string; note: string; color: string; videoKey?: string; headingContext?: string },
  ) {
    if (threadBusyId) return;
    setThreadBusyId(item.id);
    try {
      const resp = await chrome.runtime.sendMessage({
        type: "cloud-thread-ask",
        pageId: p.id,
        url: p.url,
        annotationId: item.id,
        quoteText: item.text,
        headingContext: item.headingContext ?? "",
        color: item.color,
        question: item.note.trim(),
        needAi: true,
        videoKey: item.videoKey,
      });
      if (!resp?.ok) throw Error(resp?.error || "提交待处理失败");
      const created = resp.data as CloudAnnotationThread;
      setPageThreads((prev) => [created, ...prev.filter((x) => x.id !== created.id)]);
      setExpandedThreads((prev) => ({ ...prev, [created.id]: true }));
      void loadThreadStats();
      tell("已加入待 AI 处理队列");
    } catch (e) {
      tell(e instanceof Error ? e.message : String(e));
    } finally {
      setThreadBusyId(null);
    }
  }
  async function sendThreadFollowUp(threadId: string) {
    const text = (followUpDrafts[threadId] || "").trim();
    if (!text || threadBusyId) return;
    setThreadBusyId(threadId);
    try {
      const resp = await chrome.runtime.sendMessage({
        type: "cloud-thread-reply",
        threadId,
        bodyMarkdown: text,
      });
      if (!resp?.ok) throw Error(resp?.error || "发送追问失败");
      const updated = resp.data.thread as CloudAnnotationThread;
      setPageThreads((prev) => prev.map((t) => (t.id === threadId ? updated : t)));
      setFollowUpDrafts((prev) => ({ ...prev, [threadId]: "" }));
      void loadThreadStats();
      tell("已发送追问，进入待 AI 回复队列");
    } catch (e) {
      tell(e instanceof Error ? e.message : String(e));
    } finally {
      setThreadBusyId(null);
    }
  }
  async function patchThreadStatus(threadId: string, status: CloudThreadStatus) {
    if (threadBusyId) return;
    setThreadBusyId(threadId);
    try {
      const resp = await chrome.runtime.sendMessage({
        type: "cloud-thread-patch",
        threadId,
        status,
      });
      if (!resp?.ok) throw Error(resp?.error || "更新状态失败");
      const updated = resp.data as CloudAnnotationThread;
      setPageThreads((prev) => prev.map((t) => (t.id === threadId ? updated : t)));
      void loadThreadStats();
      tell(status === "resolved" ? "已确认验收" : "已重新设为待处理");
    } catch (e) {
      tell(e instanceof Error ? e.message : String(e));
    } finally {
      setThreadBusyId(null);
    }
  }
  const activeTab = useRef<number | undefined>(undefined),
    generation = useRef(0),
    loadGeneration = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const tell = (text: string) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 4500);
  };
  async function load(refresh = false) {
    const g = ++loadGeneration.current;
    try {
      const next = await request({ type: "snapshot", refresh });
      if (g === loadGeneration.current) setLib(next);
    } catch (e) {
      tell(String(e));
    }
  }
  useEffect(() => {
    void chrome.storage.session
      .set({
        ["sidepanel-drafts:" + windowId]: {
          comments: commentDrafts,
          titles: titleDrafts,
        },
      })
      .catch((e) => tell("草稿暂存失败：" + String(e)));
  }, [commentDrafts, titleDrafts]);
  useEffect(() => {
    let disposed = false;
    let presence: { tabId: number; port: chrome.runtime.Port } | undefined;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    const disconnectPresence = () => {
      clearTimeout(reconnectTimer);
      const previous = presence;
      presence = undefined;
      previous?.port.disconnect();
    };
    async function connect() {
      const g = ++generation.current;
      activeTab.current = undefined;
      setPage(null);
      setPageError("");
      try {
        const [target] = await chrome.tabs.query({ active: true, windowId });
        if (disposed || g !== generation.current) return;
        if (presence?.tabId !== target?.id) disconnectPresence();
        activeTab.current = target?.id;
        if (!target?.id || !/^https?:\/\//.test(target.url ?? ""))
          throw Error(
            "此页面无法摘录。请切换到普通 HTTP/HTTPS 网页；最近网页和标签仍可使用。",
          );
        const info = await ensurePageBridge(target.id);
        if (!disposed && g === generation.current) {
          if (!presence && document.visibilityState === "visible") {
            const port = chrome.tabs.connect(target.id, { name: SIDEBAR_PRESENCE_PORT, frameId: 0 });
            presence = { tabId: target.id, port };
            port.onMessage.addListener(message => {
              if (message?.type !== "close-sidepanel" || presence?.port !== port) return;
              void closeSidePanel(windowId).catch(error => {
                port.postMessage({ type: "close-sidepanel-error", error: String(error) });
              });
            });
            port.onDisconnect.addListener(() => {
              const error = chrome.runtime.lastError;
              if (presence?.port !== port) return;
              presence = undefined;
              // Navigation can disconnect the old document after onUpdated has
              // already connected it. Recheck the active page after that race.
              if (!error && !disposed && document.visibilityState === "visible") {
                clearTimeout(reconnectTimer);
                reconnectTimer = setTimeout(() => void connect(), 100);
              }
            });
          }
          setPage(info);
          void load(true);
        }
      } catch (e) {
        if (!disposed && g === generation.current) setPageError(String(e));
      }
    }
    const activated = (info: chrome.tabs.TabActiveInfo) => {
      if (info.windowId === windowId) void connect();
    };
    const visibility = () => {
      if (document.visibilityState === "visible") void connect();
      else disconnectPresence();
    };
    const updated = (id: number, info: chrome.tabs.TabChangeInfo) => {
      if (
        id === activeTab.current &&
        (info.url || info.title !== undefined || info.status === "complete")
      )
        void connect();
    };
    const message = (
      m: { type: string; page?: PageInfo },
      sender: chrome.runtime.MessageSender,
    ) => {
      if (sender.id !== chrome.runtime.id) return;
      if (m.type === "changed") void load();
      if (m.type === "threads-changed") {
        void loadThreadStats();
        void loadCurrentThreads();
      }
      if (
        m.type === "page-updated" &&
        sender.tab?.id === activeTab.current &&
        m.page
      )
        setPage(m.page);
    };
    chrome.tabs.onActivated.addListener(activated);
    chrome.tabs.onUpdated.addListener(updated);
    chrome.runtime.onMessage.addListener(message);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", disconnectPresence);
    void load();
    void connect();
    return () => {
      disposed = true;
      generation.current++;
      disconnectPresence();
      chrome.tabs.onActivated.removeListener(activated);
      chrome.tabs.onUpdated.removeListener(updated);
      chrome.runtime.onMessage.removeListener(message);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", disconnectPresence);
      clearTimeout(toastTimer.current);
    };
  }, []);
  async function openSettings() {
    try {
      await request({ type: "settings" });
    } catch (e) {
      tell(String(e));
    }
  }
  async function pageAction(action: "jump" | "edit" | "rebind" | "pick-element" | "cancel-pick", m?: Mark) {
    const id = activeTab.current;
    if (!id || !page) return;
    try {
      const [target] = await chrome.tabs.query({ active: true, windowId });
      if (target?.id !== id || canonicalUrl(target.url ?? "") !== rawUrl)
        throw Error("页面已切换，请稍后重试。");
      const reply = await chrome.tabs.sendMessage(
        id,
        { type: "page-action", action, id: m?.id, url: rawUrl },
        { frameId: 0 },
      );
      if (!reply?.ok) throw Error(reply?.error ?? "网页未连接，请刷新网页。");
    } catch (e) {
      tell(String(e));
    }
  }
  async function saveArticle() {
    const id = activeTab.current;
    if (!id || !page || articleBusy) return;
    setArticleBusy(true);
    try {
      const [target] = await chrome.tabs.query({ active: true, windowId });
      if (target?.id !== id || canonicalUrl(target.url ?? "") !== rawUrl)
        throw Error("页面已切换，请稍后重试。");
      const reply = await chrome.tabs.sendMessage(
        id,
        { type: "capture-article", url: rawUrl },
        { frameId: 0 },
      );
      if (!reply?.ok || !reply.article)
        throw Error(reply?.error ?? "未能提取当前页面正文，请刷新网页后重试。");
      const next = await request({
        type: "page-article",
        url,
        title: current?.title ?? page.title ?? "",
        favicon: page.favicon ?? "",
        article: reply.article,
      });
      setLib(next);
      const count = reply.article.annotationCount ?? 0;
      tell(count > 0 ? `已保存全文（含 ${count} 条标注）；${next.status}` : `已保存全文；${next.status}`);
    } catch (e) {
      tell(e instanceof Error ? e.message : String(e));
    } finally {
      setArticleBusy(false);
    }
  }
  async function remove(p: Page, m: Mark) {
    try {
      const next = await request({
        type: "delete",
        pageId: p.id,
        id: m.id,
        expectedUpdatedAt: m.updatedAt,
        expectedMark: JSON.stringify(m),
      });
      setLib(next);
      tell("已删除标注；" + next.status);
    } catch (e) {
      tell(String(e));
    }
  }
  async function videoAction(p: Page, m: VideoMark, action: "jump" | "edit") {
    try {
      const [target] = await chrome.tabs.query({ active: true, windowId });
      if (target?.id && videoTarget(target.url ?? "")?.key === m.videoKey) {
        const response = await chrome.tabs.sendMessage(target.id, { type: "video-mark-action", action, id: m.id, key: m.videoKey }, { frameId: 0 });
        if (!response?.ok) throw Error(response?.error || "视频标注窗口尚未就绪。");
      } else await request({ type: "open", url: videoMarkLink(p, m) });
    } catch (error) { tell(String(error)); }
  }
  function videoJumpKey(event: React.KeyboardEvent<HTMLElement>, p: Page, m: VideoMark) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    void videoAction(p, m, "jump");
  }
  async function removeVideo(p: Page, m: VideoMark) {
    try {
      const next = await request({ type: "video-delete", pageId: p.id, id: m.id,
        expectedUpdatedAt: m.updatedAt, expectedMark: JSON.stringify(m) });
      setLib(next); tell("已删除视频标注；" + next.status);
    } catch (error) { tell(String(error)); }
  }
  async function copy(p: Page, m: Mark) {
    const text = textLink(p, m.anchor);
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      } else {
        const input = document.createElement("textarea");
        input.value = text;
        input.style.cssText = "position:fixed;left:-10000px;top:0";
        document.body.append(input);
        input.select();
        const ok = document.execCommand("copy");
        input.remove();
        if (!ok) throw Error("copy failed");
      }
      tell(m.anchor.kind === "element" ? "已复制网页链接；元素框和批注需导入对应 JSON 后查看。" : "已复制原文高亮链接（不包含批注）");
    } catch {
      tell("无法访问剪贴板，请允许此网页的剪贴板权限。");
    }
  }

  function jump(p: Page, m: Mark) {
    if (p.url === url || p.url === rawUrl) void pageAction("jump", m);
    else
      void request({ type: "open", url: textLink(p, m.anchor) }).catch((e) =>
        tell(String(e)),
      );
  }
  const pages = Object.values(lib.entries)
    .map((e) => e.page)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const query = tab === "current" ? "" : search.trim().toLocaleLowerCase();
  const matchesSource = (p: Page) => {
    if (!sourceFilter) return true;
    return inferPageSourceType(p) === sourceFilter;
  };
  const matches = (p: Page, m?: Mark) =>
    (tab === "current" || matchesSource(p)) &&
    [
      p.title,
      p.url,
      p.comment ?? "",
      p.category,
      ...p.tags,
      ...(m
        ? [m.text, m.note]
        : [...p.annotations.flatMap((a) => [a.text, a.note]), ...(p.videoMarks ?? []).flatMap(mark => [mark.text, mark.note])]),
    ]
      .join(" ")
      .toLocaleLowerCase()
      .includes(query);
  const THREAD_STATUS_LABEL: Record<CloudThreadStatus, string> = {
    note: "笔记",
    open: "待 AI 回复",
    pending_review: "待我验收",
    resolved: "已解决",
  };
  const renderThreadDetails = (t: CloudAnnotationThread) => {
    const isExpanded = expandedThreads[t.id] ?? (t.status === "pending_review" || t.replies.length > 0);
    return (
      <div className="sp-thread-box">
        <div className="sp-thread-head">
          <span className={`sp-thread-badge status-${t.status}`}>
            {THREAD_STATUS_LABEL[t.status]}
          </span>
          <button
            type="button"
            onClick={() =>
              setExpandedThreads((prev) => ({ ...prev, [t.id]: !isExpanded }))
            }
          >
            {isExpanded ? "收起问答" : `展开问答 (${t.replies.length})`}
          </button>
        </div>
        {isExpanded && (
          <>
            {t.replies.length > 0 && (
              <div className="sp-thread-replies">
                {t.replies.map((r) => (
                  <div key={r.id} className="sp-thread-reply">
                    <div className="sp-thread-reply-meta">
                      <strong>{r.role === "assistant" ? "AI 回复" : "我的追问"}</strong>
                      {r.modelName && <span>{r.modelName}</span>}
                    </div>
                    <div>{r.bodyMarkdown}</div>
                  </div>
                ))}
              </div>
            )}
            <div className="sp-thread-followup">
              <textarea
                rows={2}
                placeholder="继续追问（Cmd/Ctrl+Enter 发送）…"
                value={followUpDrafts[t.id] || ""}
                onChange={(e) =>
                  setFollowUpDrafts((prev) => ({ ...prev, [t.id]: e.target.value }))
                }
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    void sendThreadFollowUp(t.id);
                  }
                }}
              />
              <div className="sp-thread-actions">
                <button
                  type="button"
                  disabled={threadBusyId === t.id || !(followUpDrafts[t.id] || "").trim()}
                  onClick={() => void sendThreadFollowUp(t.id)}
                >
                  发送追问
                </button>
                {t.status !== "resolved" ? (
                  <button
                    type="button"
                    className="sp-ai-accept-btn"
                    disabled={threadBusyId === t.id}
                    onClick={() => void patchThreadStatus(t.id, "resolved")}
                  >
                    确认验收
                  </button>
                ) : (
                  <button
                    type="button"
                    className="sp-ai-ask-btn"
                    disabled={threadBusyId === t.id}
                    onClick={() => void patchThreadStatus(t.id, "open")}
                  >
                    重新待处理
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    );
  };
  const card = (p: Page, m: Mark) => (
    <article
      key={m.id}
      className="card current"
      style={{ "--mark": colorInfo(m.color).hex } as React.CSSProperties}
    >
      {m.anchor.kind === "element" && <small className="element-kind">元素 · {m.anchor.tag}</small>}
      {m.imagePath && <div className="screenshot-gallery" aria-label="已保存的网页图片"><SavedImage mark={m} allowPreview={false} /></div>}
      {p.url !== url && p.url !== rawUrl && (
        <button className="title muted" onClick={() => jump(p, m)}>
          {p.title}
        </button>
      )}
      <div
        className="quote"
        tabIndex={0}
        role="button"
        onClick={() => jump(p, m)}
        onKeyDown={(e) => {
          if (e.key === "Enter") jump(p, m);
        }}
      >
        {p.url === url || p.url === rawUrl ? page?.excerpts?.[m.id] ?? m.text : m.text}
      </div>
      {m.note && <div className="note">{m.note}</div>}
      {(p.url === url || p.url === rawUrl) && page?.approximate?.includes(m.id) && (
        <div className="hint">已定位到对应段落 · 虚线标记</div>
      )}
      <div className="row tools wrap">
        <button title={m.anchor.kind === "element" ? "复制网页链接" : "复制定位链接"} onClick={() => void copy(p, m)}>
          <Icon name="link" size={14} />
          链接
        </button>
        {(p.url === url || p.url === rawUrl) && (
          <>
            <button onClick={() => void pageAction("edit", m)}>
              <Icon name="pen" size={14} />
              编辑
            </button>
            {!page?.located.includes(m.id) && (
              <button
                className="danger"
                onClick={() => {
                  void pageAction("rebind", m);
                }}
              >
                未定位 · 重新绑定
              </button>
            )}
          </>
        )}
        <button title="删除标注" onClick={() => void remove(p, m)}>
          <Icon name="trash" size={14} />
        </button>
        {!threadByMarkId.get(m.id) && (
          <button
            type="button"
            className="sp-ai-ask-btn"
            disabled={threadBusyId === m.id}
            title="提交到待 AI 回复队列"
            onClick={() =>
              void askAiForMark(p, {
                id: m.id,
                text: m.text,
                note: m.note,
                color: m.color,
              })
            }
          >
            {threadBusyId === m.id ? "提交中…" : "待处理"}
          </button>
        )}
      </div>
      {threadByMarkId.get(m.id) && renderThreadDetails(threadByMarkId.get(m.id)!)}
    </article>
  );
  const videoCard = (p: Page, m: VideoMark) => (
    <article key={m.id} className={`card current${m.kind === "subtitle" ? "" : " video-point-card"}`} data-video-mark-id={m.id}
      style={{ "--mark": colorInfo(m.color).hex } as React.CSSProperties}
      onClick={event => {
        if (m.kind === "subtitle" || (event.target as Element).closest("button,a,input,textarea,select,[role='button']") || window.getSelection()?.toString().trim()) return;
        void videoAction(p, m, "jump");
      }}>
      {m.kind === "screenshot" && <div className="video-card-image-jump" role="button" tabIndex={0}
        aria-label={`跳转到截图 ${subtitleTime(m.time)}`} onClick={() => void videoAction(p, m, "jump")}
        onKeyDown={event => videoJumpKey(event, p, m)}><ScreenshotGallery marks={[m]} allowPreview={false} /></div>}
      <button type="button" className="element-kind video-card-kind-jump" onClick={() => void videoAction(p, m, "jump")}
        title={`跳转到${m.kind === "subtitle" ? "字幕" : m.kind === "screenshot" ? "截图" : m.kind === "comment" ? "视频评论" : "关键帧"} ${subtitleTime(m.time)}`}>
        {m.kind === "subtitle" ? "字幕标注" : m.kind === "screenshot" ? "截图" : m.kind === "comment" ? "视频评论" : "关键帧"} · {subtitleTime(m.time)}
      </button>
      {p.url !== url && <button className="title muted" onClick={() => void videoAction(p, m, "jump")}>{p.title}</button>}
      {m.text && m.kind !== "screenshot" && <div className="quote" tabIndex={0} role="button" onClick={() => void videoAction(p, m, "jump")}
        onKeyDown={event => videoJumpKey(event, p, m)}>{m.text}</div>
      }
      {m.note && <div className="note video-card-note-jump" tabIndex={0} role="button"
        onClick={() => void videoAction(p, m, "jump")} onKeyDown={event => videoJumpKey(event, p, m)}>{m.note}</div>}
      <div className="row tools wrap">
        <button title="复制视频时间链接" onClick={() => void navigator.clipboard.writeText(videoMarkLink(p, m)).then(() => tell("已复制视频时间链接"), error => tell(String(error)))}><Icon name="link" size={14} />链接</button>
        {p.url === url && <button onClick={() => void videoAction(p, m, "edit")}><Icon name="pen" size={14} />编辑</button>}
        <button title="删除视频标注" onClick={() => void removeVideo(p, m)}><Icon name="trash" size={14} /></button>
        {!threadByMarkId.get(m.id) && (
          <button
            type="button"
            className="sp-ai-ask-btn"
            disabled={threadBusyId === m.id}
            title="提交到待 AI 回复队列"
            onClick={() =>
              void askAiForMark(p, {
                id: m.id,
                text: m.text,
                note: m.note,
                color: m.color,
                videoKey: m.videoKey,
                headingContext: `时间点 ${subtitleTime(m.time)}`,
              })
            }
          >
            {threadBusyId === m.id ? "提交中…" : "待处理"}
          </button>
        )}
      </div>
      {threadByMarkId.get(m.id) && renderThreadDetails(threadByMarkId.get(m.id)!)}
    </article>
  );
  const tagUsage = new Map<string, number>();
  for (const page of pages)
    for (const tag of new Set(page.tags))
      tagUsage.set(tag, (tagUsage.get(tag) ?? 0) + 1);
  const allTags = [...new Set([...(lib.taxonomy?.tags.map(x => x.name) ?? []), ...tagUsage.keys()])].sort(
    (a, b) => tagUsage.get(b)! - tagUsage.get(a)! || a.localeCompare(b, "zh"),
  );
  const categoryUsage = new Map<string, number>();
  for (const page of pages)
    categoryUsage.set(
      page.category,
      (categoryUsage.get(page.category) ?? 0) + 1,
    );
  const allCategories = [
    ...new Set([...(lib.taxonomy?.categories.map(x => x.name) ?? DEFAULT_CATEGORIES), ...categoryUsage.keys()]),
  ];

  return (
    <>
      <aside className="panel" aria-label="本地摘录侧栏" onKeyDown={e => {
        if (e.key === "Escape" && page?.picking) {
          e.preventDefault();
          void pageAction("cancel-pick");
        }
      }}>
        <MetadataImport showButton={false} onImported={result => {
          setLib(result.library);
          if (result.items.some(item => item.status === "saved" || item.status === "pending")) { setSearch(""); setTab("recent"); }
        }} />
        <nav className="tabs">
          {(
            [
              ["recent", "clock", "最近网页"],
              ["tags", "tag", "标签"],
              ["current", "pen", "当前页面"],
              ...(showVideoTab ? ([["video", "eye", "视频"]] as const) : []),
            ] as const
          ).map(([key, icon, label]) => (
            <button
              key={key}
              className={tab === key ? "active" : ""}
              onClick={() => setTab(key)}
            >
              <Icon name={icon} size={15} />
              {label}
            </button>
          ))}
        </nav>
        {tab !== "current" && tab !== "video" && (
          <div className={`search search-collapsible${searchCollapsed ? " collapsed" : ""}`}>
            <div className="search-header">
              <button
                type="button"
                className="search-collapse-btn"
                aria-expanded={!searchCollapsed}
                onClick={() => {
                  setSearchCollapsed((prev) => {
                    const next = !prev;
                    try { localStorage.setItem("localmark.sidepanel.searchCollapsed", next ? "1" : "0"); } catch {}
                    return next;
                  });
                }}
              >
                <Icon name="arrow" size={12} />
                <b>搜索</b>
                <span>{searchCollapsed ? "展开" : "收起"}</span>
              </button>
              {search && (
                <button type="button" className="search-clear-btn" onClick={() => setSearch("")}>
                  清空
                </button>
              )}
            </div>
            {!searchCollapsed && (
              <input
                aria-label="搜索摘录"
                placeholder="搜索网页、摘录、评论、批注或标签…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            )}
          </div>
        )}
        {tab !== "current" && tab !== "video" && (
          <div className="sp-source-bar">
            <div className="sp-source-pills" role="group" aria-label="媒介筛选">
              {(
                [
                  ["", "全部"],
                  ["web", "网页"],
                  ["video_transcript", "视频"],
                  ["podcast_transcript", "播客"],
                  ["markdown_doc", "文档"],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val || "all"}
                  type="button"
                  className={`sp-source-pill${sourceFilter === val ? " active" : ""}`}
                  onClick={() => setSourceFilter(val)}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`sp-open-mode-btn${webOpenMode === "reader" ? " reader" : ""}`}
              title="切换点击卡片时的默认打开方式（已保存全文/整理稿时生效）"
              onClick={toggleWebOpenMode}
            >
              打开：{webOpenMode === "reader" ? "阅读器" : "原网页"}
            </button>
          </div>
        )}
        {tab === "video" && (
          <div className="video-tab">
            {typeof activeTab.current === "number" && onVideoPage ? (
              <SidePanelVideoTranscript
                key={`${activeTab.current}:${videoTarget(rawUrl)!.key}`}
                tabId={activeTab.current}
                target={videoTarget(rawUrl)!}
                href={rawUrl}
                title={current?.title ?? page?.title ?? ""}
              />
            ) : (
              <div className="page-unavailable" role="status">正在连接当前视频…</div>
            )}
          </div>
        )}
        <div className={tab === "tags" ? "scroll tag-scroll" : "scroll"} hidden={tab === "video"}>
          {tab === "recent" && (
            <>
              <div className="section-title">
                最近修改 · {pages.length} 个网页
              </div>
              {pages
                .filter((p) => matches(p))
                .map((p) => (
                  <PageCard
                    page={p}
                    key={p.id}
                    open={page => void openPageEntry(page)}
                    threadStats={threadStatsByPage[p.id]}
                  />
                ))}
            </>
          )}
          {tab === "tags" && (
            <TagBrowser
              taxonomy={lib.taxonomy}
              pages={pages}
              categories={allCategories}
              tags={allTags}
              filter={filter}
              change={setFilter}
              query={query}
              matches={matches}
              showRatingFilter
              open={(p) => void openPageEntry(p)}
              threadStatsByPage={threadStatsByPage}
            />
          )}
          {tab === "current" && !page && (
            <div className="page-unavailable" role="status">
              {pageError || "正在连接当前网页…"}
            </div>
          )}
          {tab === "current" && page && (
            <>
              <div className="page-head page-surface">
                <SiteIcon site={{ url, favicon: page.favicon || current?.favicon }} backdrop />
                <PageTitle
                  site={{ url, favicon: page.favicon || current?.favicon }}
                  key={`title:${url}`}
                  title={current?.title ?? page?.title ?? ""}
                  savedTitle={current?.title ?? null}
                  draft={titleDrafts[url]}
                  change={(value) =>
                    setTitleDrafts((all) => ({ ...all, [url]: value }))
                  }
                  cancel={() => {
                    setTitleDrafts((all) => {
                      const next = { ...all };
                      delete next[url];
                      return next;
                    });
                    void load(true);
                  }}
                  save={async (draft) => {
                    const next = await request({
                      type: "page-title",
                      url,
                      title: draft.value,
                      expectedTitle: draft.base,
                      favicon: page?.favicon ?? "",
                    });
                    setLib(next);
                    setTitleDrafts((all) => {
                      if (all[url] !== draft) return all;
                      const remaining = { ...all };
                      delete remaining[url];
                      return remaining;
                    });
                    tell(next.status);
                  }}
                />
                <div className="url">{url}</div>
                <div className="sp-stage-row">
                  <StageChevron
                    stage={inferPageContentStage(
                      current ?? { url, sourceType: undefined, videoMarks: [], article: undefined },
                    )}
                    variant="expanded"
                  />
                </div>
                <PageMetadataLocation key={`metadata:${url}`} pageId={current?.id} library={lib} tell={tell} onDeleted={setLib} />
                <div className="row tools wrap" style={{ marginTop: 4 }}>
                  <button
                    type="button"
                    disabled={articleBusy}
                    title={
                      current?.article
                        ? `已保存全文（${new Date(current.article.savedAt).toLocaleString("zh-CN")}），点击重新抓取并合入最新标注`
                        : "手动抓取当前网页正文与已有标注为 Markdown，供阅读器阅读"
                    }
                    onClick={() => void saveArticle()}
                  >
                    <Icon name="page" size={14} />
                    {articleBusy ? "保存全文中…" : current?.article ? "更新全文" : "保存全文"}
                  </button>
                  {current?.article?.markdown && (
                    <button
                      type="button"
                      title="在 LocalMark 通用 Markdown 阅读器中打开本文"
                      onClick={() => {
                        const base = cloudServerUrl.trim().replace(/\/+$/, "");
                        if (base) {
                          void request({ type: "open", url: `${base}/doc/${encodeURIComponent(current.id)}` }).catch((e) => tell(String(e)));
                        }
                      }}
                    >
                      <Icon name="page" size={14} />
                      阅读器查看
                    </button>
                  )}
                  {current && (current.annotations.length > 0 || (current.videoMarks?.length ?? 0) > 0) && (
                    <button
                      type="button"
                      title="生成只读分享链接并复制到剪贴板"
                      onClick={() => {
                        void chrome.runtime
                          .sendMessage({ type: "cloud-share-page", pageId: current.id, includeComment: false })
                          .then(async (reply) => {
                            if (!reply?.ok) throw Error(reply?.error || "生成分享链接失败");
                            const shareUrl = String(reply.data.shareUrl);
                            try {
                              await navigator.clipboard.writeText(shareUrl);
                              tell(`已复制分享链接：${shareUrl}`);
                            } catch {
                              tell(`分享链接已生成：${shareUrl}`);
                            }
                          })
                          .catch((e) => tell(e instanceof Error ? e.message : String(e)));
                      }}
                    >
                      <Icon name="link" size={14} />
                      分享此页
                    </button>
                  )}
                </div>
                {disabledMatch && (
                  <div className="sp-disable-row" role="group" aria-label="划词弹窗开关">
                    <button
                      type="button"
                      className={`sp-disable-btn${disabledMatch.byUrl ? " active" : ""}`}
                      aria-pressed={disabledMatch.byUrl}
                      title={disabledMatch.byUrl ? "点击恢复本页划词弹窗" : "仅在当前网页禁用划词自动弹窗"}
                      onClick={() => void toggleDisableUrl()}
                    >
                      {disabledMatch.byUrl ? "本页已禁用划词" : "本页禁用划词"}
                    </button>
                    <button
                      type="button"
                      className={`sp-disable-btn${disabledMatch.byHost ? " active" : ""}`}
                      aria-pressed={disabledMatch.byHost}
                      title={
                        disabledMatch.byHost
                          ? `已在 ${disabledMatch.host} 全站禁用划词弹窗，点击恢复`
                          : `在 ${disabledMatch.host} 全站禁用划词自动弹窗`
                      }
                      onClick={() => void toggleDisableHost()}
                    >
                      {disabledMatch.byHost ? `本域名已禁用 (${disabledMatch.host})` : "本域名禁用划词"}
                    </button>
                  </div>
                )}
                {typeof activeTab.current === "number" && videoTarget(rawUrl) && (
                  <VideoWorkbench
                    tabId={activeTab.current}
                    rawUrl={rawUrl}
                    canonicalPageUrl={url}
                    title={current?.title ?? page?.title ?? ""}
                    favicon={page?.favicon ?? ""}
                    page={current}
                    lib={lib}
                    onLibraryUpdated={setLib}
                    tell={tell}
                  />
                )}
                <PageRating
                  key={`rating:${url}`}
                  rating={current?.rating}
                  refresh={() => load(true)}
                  change={async (rating) => {
                    const next = await request({ type: "page-rating", url, title: page?.title ?? "", favicon: page?.favicon ?? "",
                      rating, expectedRating: current?.rating ?? null });
                    setLib(next);
                    tell(next.status);
                  }}
                />
                <PageCategory
                  compact
                  key={`category:${url}`}
                  category={current?.category ?? DEFAULT_CATEGORY}
                  categories={allCategories}
                  counts={categoryUsage}
                  browse={(name) => {
                    setSearch("");
                    setFilter({ category: lib.taxonomy?.categories.find(x => x.name === name)?.id ?? name, tags: [] });
                    setTab("tags");
                  }}
                  change={async (category) => {
                    const next = await request({
                      type: "page-category",
                      url,
                      title: page?.title ?? "",
                      favicon: page?.favicon ?? "",
                      category,
                      categoryId: lib.taxonomy?.categories.find(x => x.name === category)?.id,
                      expectedTaxonomy: taxonomyToken(lib),
                      expectedCategory: current?.category ?? DEFAULT_CATEGORY,
                    });
                    setLib(next);
                    tell(next.status);
                  }}
                />
                <PageTags
                  compact
                  key={url}
                  tags={current?.tags ?? []}
                  allTags={allTags}
                  counts={tagUsage}
                  browse={(t) => {
                    setSearch("");
                    setFilter({ category: "", tags: [lib.taxonomy?.tags.find(x => x.name === t)?.id ?? t] });
                    setTab("tags");
                  }}
                  change={async (tag, action) => {
                    const next = await request({
                      type: "page-tag",
                      url,
                      title: page?.title ?? "",
                      favicon: page?.favicon ?? "",
                      tag,
                      tagId: lib.taxonomy?.tags.find(x => x.name === tag)?.id,
                      expectedTaxonomy: taxonomyToken(lib),
                      action,
                    });
                    setLib(next);
                    tell(next.status);
                  }}
                />
                <PageComment
                  compact
                  key={`comment:${url}`}
                  comment={current?.comment ?? ""}
                  draft={commentDrafts[url]}
                  change={(value) =>
                    setCommentDrafts((all) => ({ ...all, [url]: value }))
                  }
                  reset={() => {
                    setCommentDrafts((all) => {
                      const next = { ...all };
                      delete next[url];
                      return next;
                    });
                    void load(true);
                  }}
                  save={async (draft) => {
                    const next = await request({
                      type: "page-comment",
                      url,
                      title: page?.title ?? "",
                      favicon: page?.favicon ?? "",
                      comment: draft.value,
                      expectedComment: draft.base,
                    });
                    setLib(next);
                    setCommentDrafts((all) => {
                      if (all[url] !== draft) return all;
                      const remaining = { ...all };
                      delete remaining[url];
                      return remaining;
                    });
                    tell(next.status);
                  }}
                />
              </div>
              {current?.annotations
                .slice()
                .sort((a, b) => {
                  const ai = page.located.indexOf(a.id), bi = page.located.indexOf(b.id);
                  return ai >= 0 && bi >= 0 ? ai - bi : ai >= 0 ? -1 : bi >= 0 ? 1 : compareMarks(a, b);
                })
                .filter((m) => matches(current, m))
                .map((m) => card(current, m))}
              {legacyCurrent?.annotations
                .filter((m) => matches(legacyCurrent, m))
                .map((m) => card(legacyCurrent, m))}
              {current?.videoMarks?.filter(mark => matches(current, undefined) || [mark.text, mark.note].join(" ").toLocaleLowerCase().includes(query))
                .slice().sort((a, b) => a.time - b.time).map(mark => videoCard(current, mark))}
              {standaloneThreads.map((t) => (
                <article
                  key={`thread:${t.id}`}
                  className="card current"
                  style={{ "--mark": colorInfo((t.color || "yellow") as Mark["color"]).hex } as React.CSSProperties}
                >
                  {t.headingContext && <small className="element-kind">{t.headingContext}</small>}
                  {t.quoteText && <div className="quote">{t.quoteText}</div>}
                  {t.question && <div className="note">{t.question}</div>}
                  {renderThreadDetails(t)}
                </article>
              ))}
              {!current?.annotations.length && !current?.videoMarks?.length && !legacyCurrent?.annotations.length && !standaloneThreads.length && (
                <div className="empty">
                  <Icon name="pen" size={30} />
                  <p>可以只给网页评分、添加标签或评论。</p>
                  <small>需要摘录时，选中网页文字即可高亮。</small>
                  <small>点击浮窗颜色保存，或直接输入批注后按 Enter。</small>
                </div>
              )}
            </>
          )}
          {!pages.length && tab === "recent" && (
            <div className="empty">
              尚未保存网页。
              <br />
              已有 JSON？连接目录后拖入此侧栏即可导入。
            </div>
          )}
        </div>
        <footer className="footer">
          <small
            className="footer-directory"
            title={
              lib.directoryName
                ? "目录：" + lib.directoryName
                : "本地文件夹未连接"
            }
          >
            {lib.directoryName ? "目录：" + lib.directoryName : "目录未连接"}
          </small>
          <p className="status" role="status" title={lib.status}>
            {lib.status}
          </p>
          <button
            aria-label="打开文章管理"
            title="打开仪表盘"
            onClick={() =>
              void request({ type: "dashboard" }).catch((e) => tell(String(e)))
            }
          >
            <Icon name="dashboard" size={14} />
            仪表盘
          </button>
          <button
            title="目录与同步设置"
            aria-label="目录与同步设置"
            onClick={() => void openSettings()}
          >
            <Icon name="settings" size={14} />
            设置
          </button>
          <small
            className="footer-version"
            title="侧栏与当前网页脚本版本相同时合并显示，不同时分别显示；更新扩展后请刷新网页核对"
          >
            {page?.version === __LOCALMARK_VERSION__
              ? `版本 ${__LOCALMARK_VERSION__}`
              : `侧栏 ${__LOCALMARK_VERSION__} · 网页 ${page?.version ?? "未连接"}`}
          </small>
        </footer>
      </aside>
      {toast && (
        <div className="toast" role="status" onClick={() => setToast("")}>
          {toast}
        </div>
      )}
    </>
  );
}
async function main() {
  const window = await chrome.windows.getCurrent();
  if (window.id === undefined) throw Error("无法定位侧栏所属窗口");
  const key = "sidepanel-drafts:" + window.id;
  const stored = await chrome.storage.session.get(key);
  createRoot(document.getElementById("root")!).render(
    <App
      windowId={window.id}
      initial={stored[key] ?? { comments: {}, titles: {} }}
    />,
  );
}
void main().catch((e) => {
  document.getElementById("root")!.textContent = "侧栏加载失败：" + String(e);
});
