import { colorInfo } from "./model";
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  highlightPalette,
  initialHighlightColor,
  canonicalUrl,
  emptyLibrary,
  pageToolEnabled,
  textLink,
  type MarkAnchor,
  type Color,
  type Library,
  type Mark,
  type Page,
} from "./model";
import { captureSelection, HOST, Painter } from "./anchors";
import { caretAt, edgeRects, extensionCandidate, markSpan, resizeRange, type ResizeEdge } from "./mark-resize";
import { captureArticleSnapshot } from "./article-capture";
import { captureElement, locateElement } from "./element-anchors";
import { ElementOverlays, ElementPicker, ElementPickButton, AnnotationVisibilityButton, SidePanelButton } from "./ElementUI";
import { request, requestPageSave } from "./protocol";
import { Icon } from "./Icon";
import { Floating, FloatingPresence } from "./Floating";
import style from "./ui.css?inline";
import { type PageInfo, type PageAction } from "./page-bridge";
import { useSidePanelToggle } from "./useSidePanelToggle";
import { mountVideoTranscript } from "./VideoTranscript";
import { mountFavBulk } from "./fav-bulk";
import {
  buildSharedMarks,
  type ShareImportSummary,
  type SharedOverlay,
} from "./shared-view";
import {
  matchSelectionPopoverDisabled,
  normalizeSelectionPopoverRules,
  watchSelectionPopoverRules,
  type SelectionPopoverDisabledRules,
} from "./selection-popover-rules";
import type { CloudAnnotationThread } from "./cloud-store";
// Embed this content script's build version, even if the extension is later reloaded.
declare const __LOCALMARK_VERSION__: string;
type Draft = {
  anchor: MarkAnchor;
  element?: HTMLElement;
  validateElement?: boolean;
  text?: string;
  note: string;
  color: Color;
  id?: string;
  expectedUpdatedAt?: string;
  expectedMark?: string;
  x: number;
  y: number;
  expanded: boolean;
  url: string;
  preserveSelection?: boolean;
  /** Live text range while an existing highlight's edges are being adjusted. */
  range?: Range;
  /** The draft's range differs from the saved highlight; that mark is hidden meanwhile. */
  resized?: boolean;
  /** A new selection that overlaps or touches this existing highlight. */
  merge?: { id: string; range: Range };
};
const painter = new Painter();
// Set after an edge drag so the trailing click doesn't open or close a note.
let suppressClickUntil = 0;
const hiddenMarkId = (d: Draft | null | undefined) => d?.resized && d.id ? d.id : undefined;
const paintable = (marks: Mark[], d: Draft | null | undefined) => {
  const id = hiddenMarkId(d);
  return id ? marks.filter(m => m.id !== id) : marks;
};
function ResizeHandles({ range, onPreview, onCommit }: {
  range: Range;
  onPreview: (range: Range) => void;
  onCommit: (range: Range, origin: Range) => void;
}) {
  const [dragging, setDragging] = useState<ResizeEdge | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const edges = edgeRects(range);
  if (!edges) return null;
  const begin = (edge: ResizeEdge, event: React.PointerEvent) => {
    if (event.button !== 0) return;
    // Also suppresses the compatibility mousedown, so the page starts no selection.
    event.preventDefault();
    event.stopPropagation();
    const origin = range.cloneRange();
    let latest: Range | null = null;
    const move = (e: PointerEvent) => {
      const point = caretAt(e.clientX, e.clientY);
      const next = point && resizeRange(origin, edge, point);
      if (next) { latest = next; onPreview(next); }
    };
    const end = () => {
      stop.current?.();
      suppressClickUntil = Date.now() + 400;
      if (latest) onCommit(latest, origin);
    };
    stop.current = () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
      stop.current = null;
      setDragging(null);
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
    setDragging(edge);
  };
  return (
    <div className={"resize-handles" + (dragging ? " dragging" : "")}>
      <span className="resize-handle start" role="slider" aria-label="拖动调整高亮起点"
        title="拖动调整高亮起点"
        style={{ left: edges.start.left, top: edges.start.top, height: edges.start.height }}
        onPointerDown={e => begin("start", e)} />
      <span className="resize-handle end" role="slider" aria-label="拖动调整高亮终点"
        title="拖动调整高亮终点"
        style={{ left: edges.end.right, top: edges.end.top, height: edges.end.height }}
        onPointerDown={e => begin("end", e)} />
    </div>
  );
}
const instance = {
  host: null as HTMLElement | null,
  shadow: null as ShadowRoot | null,
  dispose: () => {},
};
function App() {
  const [lib, setLib] = useState<Library>(emptyLibrary()),
    [url, setUrl] = useState(canonicalUrl(location.href)),
    [draft, setDraft] = useState<Draft | null>(null),
    [hover, setHover] = useState<{
      ids: string[];
      x: number;
      y: number;
    } | null>(null),
    [overlaps, setOverlaps] = useState<{
      ids: string[];
      x: number;
      y: number;
    } | null>(null),
    [rebind, setRebind] = useState<Mark | null>(null),
    [picking, setPicking] = useState(false),
    [libraryReady, setLibraryReady] = useState(false),
    [marksVisible, setMarksVisible] = useState(true),
    [focused, setFocused] = useState<string | undefined>(),
    [toast, setToast] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [geometry, setGeometry] = useState(0),
    [sharedOverlay, setSharedOverlay] = useState<SharedOverlay | null>(null),
    [sharedBusy, setSharedBusy] = useState(false),
    [sharedExpanded, setSharedExpanded] = useState(false),
    [disabledRules, setDisabledRules] = useState<SelectionPopoverDisabledRules>(() =>
      normalizeSelectionPopoverRules(null),
    ),
    [pageThreads, setPageThreads] = useState<CloudAnnotationThread[]>([]);
  const selectionDisabled = useMemo(
    () => matchSelectionPopoverDisabled(disabledRules, url).disabled,
    [disabledRules, url],
  );
  const threadByMarkId = useMemo(() => {
    const map = new Map<string, CloudAnnotationThread>();
    for (const t of pageThreads) {
      if (t.annotationId) map.set(t.annotationId, t);
    }
    return map;
  }, [pageThreads]);
  const current = Object.values(lib.entries).find(
    (e) => e.page.url === url,
  )?.page;
  const sharedMarks = useMemo(
    () => (sharedOverlay ? buildSharedMarks(sharedOverlay) : []),
    [sharedOverlay],
  );
  const activeAnnotations = sharedOverlay ? sharedMarks : (current?.annotations ?? []);
  // Notes and sync status do not change painted geometry. Snapshots deserialize
  // fresh objects, so object identity would unnecessarily restore every mark.
  const paintKey = useMemo(() => JSON.stringify(activeAnnotations.map(
    ({ id, anchor, text, color }) => [id, anchor, text, color],
  )), [activeAnnotations]);
  const commentKey = useMemo(() => JSON.stringify(activeAnnotations.map(
    ({ id, note }) => [id, !!note.trim()],
  )), [activeAnnotations]);
  const snapshot = useRef({ lib, current, activeAnnotations, sharedOverlay, draft, rebind, url, picking, marksVisible, selectionDisabled });
  snapshot.current = { lib, current, activeAnnotations, sharedOverlay, draft, rebind, url, picking, marksVisible, selectionDisabled };
  const refreshGeneration = useRef(0),
    elementButtonRef = useRef<HTMLButtonElement>(null),
    hoverPoint = useRef({ x: 0, y: 0 }),
    selectedRange = useRef<Range | null>(null),
    noteRef = useRef<HTMLTextAreaElement>(null),
    toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const keepHover = () => { clearTimeout(hoverTimer.current); hoverTimer.current = undefined; };
  const leaveHover = () => {
    if (hoverTimer.current) return;
    hoverTimer.current = setTimeout(() => {
      hoverTimer.current = undefined;
      setHover(null);
    }, 60);
  };
  const tell = (text: string) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 4500);
  };
  const sidebar = useSidePanelToggle(tell);
  useLayoutEffect(() => {
    const api = (CSS as unknown as { highlights?: { set(name: string, value: unknown): void; delete(name: string): void } }).highlights;
    const H = (window as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
    const range = draft?.preserveSelection && !draft.note ? selectedRange.current : null;
    if (api && H && range?.commonAncestorContainer.isConnected)
      api.set("wc-draft-selection", new H(range));
    else api?.delete("wc-draft-selection");
    return () => api?.delete("wc-draft-selection");
  }, [draft?.anchor, draft?.preserveSelection, !!draft?.note]);
  useLayoutEffect(() => {
    const api = (CSS as unknown as { highlights?: { set(name: string, value: unknown): void; delete(name: string): void } }).highlights;
    const H = (window as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
    const show = (name: string, range?: Range) => {
      if (api && H && range?.commonAncestorContainer.isConnected) api.set(name, new H(range));
      else api?.delete(name);
    };
    show("wc-draft-resize", draft?.resized ? draft.range : undefined);
    show("wc-draft-merge", draft?.merge?.range);
    return () => { api?.delete("wc-draft-resize"); api?.delete("wc-draft-merge"); };
  }, [draft?.range, draft?.resized, draft?.merge]);
  const showElementButton = pageToolEnabled(lib, "element");
  const showVisibilityButton = pageToolEnabled(lib, "visibility");
  async function load(refresh = false) {
    const g = ++refreshGeneration.current;
    try {
      const [next, shareResp] = await Promise.all([
        request({ type: "page-snapshot", url: location.href, refresh }),
        chrome.runtime
          .sendMessage({ type: "share-get-active", url: location.href })
          .catch(() => null),
      ]);
      if (g === refreshGeneration.current) {
        setLib(next);
        setLibraryReady(true);
        setSharedOverlay(shareResp?.ok ? (shareResp.data as SharedOverlay | null) : null);
      }
    } catch (e) {
      tell(String(e));
    }
  }
  useEffect(() => {
    let handoffStarted = false;
    const tryHandoff = () => {
      if (handoffStarted) return true;
      const el = document.querySelector<HTMLElement>("[data-localmark-share-token]");
      if (!el) return false;
      const token = el.getAttribute("data-localmark-share-token")?.trim();
      const mode = el.getAttribute("data-localmark-share-mode");
      if (!token || mode === "web") return true;
      handoffStarted = true;
      void chrome.runtime
        .sendMessage({ type: "share-open", origin: location.origin, token })
        .then((resp) => {
          if (resp?.ok && typeof resp.data?.url === "string") {
            window.location.replace(resp.data.url);
          }
        })
        .catch(() => {});
      return true;
    };
    if (tryHandoff()) return;
    const obs = new MutationObserver(() => {
      if (tryHandoff()) obs.disconnect();
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    const stopTimer = setTimeout(() => obs.disconnect(), 8000);
    return () => {
      obs.disconnect();
      clearTimeout(stopTimer);
    };
  }, [url]);
  const pageInfo = (): PageInfo => ({ ready: true, url: canonicalUrl(location.href), title: document.title,
    favicon: document.querySelector<HTMLLinkElement>('link[rel~="icon"]')?.href ?? "",
    version: __LOCALMARK_VERSION__, located: painter.orderedIds(), approximate: [...painter.approximate], excerpts: Object.fromEntries(painter.excerpts), picking: snapshot.current.picking });
  const publish = () => { void chrome.runtime.sendMessage({ type: "page-updated", page: pageInfo() }).catch(() => {}); };
  useEffect(() => { publish(); }, [picking]);
  useEffect(() => {
    if (!focused) return;
    const timer = setTimeout(() => setFocused(undefined), 1600);
    return () => clearTimeout(timer);
  }, [focused]);
  function beginPick(mark: Mark | null = null) {
    if (snapshot.current.draft) throw Error("请先保存或取消当前批注，再选择元素。");
    clearTimeout(hoverTimer.current);
    setRebind(mark);
    setHover(null);
    setOverlaps(null);
    setError("");
    getSelection()?.removeAllRanges();
    setPicking(true);
  }
  function cancelPick() { setPicking(false); setRebind(null); }
  function changeMarkVisibility(visible: boolean) {
    clearTimeout(hoverTimer.current);
    setMarksVisible(visible);
    setHover(null);
    setOverlaps(null);
    setFocused(undefined);
  }
  useEffect(() => {
    if (!showElementButton) cancelPick();
    if (!showVisibilityButton) changeMarkVisibility(true);
  }, [showElementButton, showVisibilityButton]);
  useEffect(() => watchSelectionPopoverRules(setDisabledRules), []);
  useEffect(() => {
    if (selectionDisabled) {
      setDraft((active) => (active && !active.id && active.anchor.kind !== "element" ? null : active));
    }
  }, [selectionDisabled]);
  async function loadPageThreads(pid?: string) {
    const targetId = pid ?? snapshot.current.current?.id;
    if (!targetId) {
      setPageThreads([]);
      return;
    }
    try {
      const resp = await chrome.runtime.sendMessage({
        type: "cloud-threads-list",
        pageId: targetId,
      });
      if (resp?.ok && Array.isArray(resp.data?.threads)) {
        setPageThreads(resp.data.threads as CloudAnnotationThread[]);
      }
    } catch {
      // Ignore when offline or cloud not configured
    }
  }
  useEffect(() => {
    void loadPageThreads(current?.id);
  }, [current?.id]);
  useEffect(() => {
    const statusMap = new Map<string, string>();
    for (const [markId, t] of threadByMarkId) {
      statusMap.set(markId, t.status);
    }
    painter.updateThreadIndicators(statusMap);
  }, [url, paintKey, marksVisible, threadByMarkId]);
  const nearestHeadingForNode = (node: Node | null): string => {
    if (!node) return "";
    const headings = Array.from(document.querySelectorAll<HTMLElement>("h1,h2,h3,h4"));
    let last = "";
    for (const h of headings) {
      if (h.closest("#" + HOST) || h.closest("#localmark-video-transcript")) continue;
      const pos = h.compareDocumentPosition(node);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING || h.contains(node)) {
        const txt = h.textContent?.replace(/\s+/g, " ").trim() ?? "";
        if (txt) last = txt.slice(0, 200);
      } else {
        break;
      }
    }
    return last;
  };
  function selectElement(element: HTMLElement) {
    try {
      const anchor = captureElement(element);
      const selectionUrl = canonicalUrl(location.href);
      const binding = snapshot.current.url === selectionUrl ? snapshot.current.rebind : null;
      const rect = element.getBoundingClientRect();
      setUrl(selectionUrl);
      setDraft({ anchor, element, validateElement: true, text: binding?.text ?? anchor.exact,
        note: binding?.note ?? "", color: binding?.color ?? initialHighlightColor(snapshot.current.lib),
        id: binding?.id, expectedUpdatedAt: binding?.updatedAt,
        expectedMark: binding ? JSON.stringify(binding) : undefined,
        x: Math.max(12, Math.min(rect.right + 12, innerWidth - 340)),
        y: Math.max(12, Math.min(rect.top, innerHeight - 350)), expanded: true, url: selectionUrl });
      setPicking(false);
      setRebind(null);
    } catch (error) { tell(error instanceof Error ? error.message : String(error)); }
  }
  useEffect(() => {
    // A selection can arrive before the SPA URL poll. Keep a draft captured on
    // the new URL while discarding only drafts belonging to the previous page.
    setDraft((active) => active?.url === url ? active : null);
    setRebind(null);
    setPicking(false);
    setFocused(undefined);
    setMarksVisible(true);
    setHover(null);
    setOverlaps(null);
    painter.clear();
    void load(true);
  }, [url]);
  useEffect(() => {
    const onMessage = (
      m: { type: string } | PageAction,
      sender: chrome.runtime.MessageSender,
      reply: (value: unknown) => void,
    ) => {
      if (sender.id !== chrome.runtime.id) return;
      if (m.type === "changed") void load();
      if (m.type === "threads-changed") {
        void loadPageThreads(snapshot.current.current?.id);
      }
      if (m.type === "ping") {
        setUrl(canonicalUrl(location.href));
        reply(pageInfo());
      }
      if (m.type === "capture-article") {
        const expectedUrl = "url" in m && typeof m.url === "string" ? m.url : "";
        const actualUrl = canonicalUrl(location.href);
        if (expectedUrl && expectedUrl !== actualUrl) {
          reply({ ok: false, error: "页面已切换，请稍后重试。" });
          return;
        }
        try {
          const marks = snapshot.current.current?.annotations ?? [];
          const article = captureArticleSnapshot(document, actualUrl, marks);
          reply({ ok: true, article });
        } catch (error) {
          reply({ ok: false, error: error instanceof Error ? error.message : String(error) });
        }
        return;
      }
      if (m.type === "page-action" && "action" in m) {
        if (m.url !== canonicalUrl(location.href)) { reply({ ok: false, error: "页面已切换，请稍后重试。" }); return; }
        if (m.action === "pick-element" || m.action === "cancel-pick") {
          try { m.action === "cancel-pick" ? cancelPick() : beginPick(); reply({ ok: true }); }
          catch (error) { reply({ ok: false, error: String(error) }); }
          return;
        }
        const mark = snapshot.current.current?.annotations.find(a => a.id === m.id);
        if (!mark) { reply({ ok: false, error: "标注已改变，请刷新侧栏后重试。" }); return; }
        if (m.action === "jump" && !painter.jump(mark.id)) { reply({ ok: false, error: "暂未找到原文，请使用重新绑定。" }); return; }
        if (m.action === "jump") setFocused(mark.id);
        if (m.action === "edit") edit(mark);
        if (m.action === "rebind") {
          if (snapshot.current.draft) { reply({ ok: false, error: "请先保存或取消当前批注。" }); return; }
          if (mark.anchor.kind === "element") beginPick(mark);
          else { setRebind(mark); setPicking(false); }
        }
        reply({ ok: true });
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    let paintTimer: ReturnType<typeof setTimeout> | undefined;
    let lastUrl = canonicalUrl(location.href);
    const repaint = () => {
      if (paintTimer) return;
      paintTimer = setTimeout(() => {
        paintTimer = undefined;
        painter.paint(paintable(snapshot.current.activeAnnotations, snapshot.current.draft), true);
        setGeometry((v) => v + 1);
        publish();
      }, 250);
    };
    const observer = new MutationObserver((records) => {
      if (
        records.some(
          (r) =>
            !(
              r.target instanceof Element ? r.target : r.target.parentElement
            )?.closest("#" + HOST),
        )
      ) {
        painter.invalidate();
        repaint();
      }
    });
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    const interval = setInterval(() => {
      if (!chrome.runtime.id || !instance.host?.isConnected) {
        instance.dispose();
        return;
      }
      const next = canonicalUrl(location.href);
      if (next !== lastUrl) {
        lastUrl = next;
        setUrl(next);
        publish();
      }
    }, 500);
    let frame = 0;
    let lastPointer: { x: number; y: number } | null = null;
    const layout = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          setGeometry((v) => v + 1);
          // A scroll can arrive after mousemove (including browser auto-scroll).
          // Recheck the stationary pointer instead of erasing its freshly opened note.
          if (lastPointer) move(new MouseEvent("mousemove", { clientX: lastPointer.x, clientY: lastPointer.y }));
        });
    };
    document.addEventListener("scroll", layout, true);
    window.addEventListener("resize", layout);
    document.addEventListener("load", layout, true);
    let selectionClickPending = false;
    let videoSelectionPending = false;
    const down = (e: MouseEvent) => {
      selectionClickPending = false;
      videoSelectionPending = e.composedPath().some(n => n instanceof Element && n.id === "localmark-video-transcript");
    };
    const up = (e: MouseEvent) => {
      if (!chrome.runtime?.id) {
        instance.dispose();
        return;
      }
      if (Date.now() < suppressClickUntil) return;
      const fromVideoTranscript = videoSelectionPending;
      videoSelectionPending = false;
      if (
        snapshot.current.selectionDisabled ||
        fromVideoTranscript || snapshot.current.picking || snapshot.current.rebind?.anchor.kind === "element" || snapshot.current.draft?.anchor.kind === "element" ||
        e.button !== 0 ||
        e.composedPath().some((n) => n instanceof Element && (n.id === HOST || n.id === "localmark-video-transcript"))
      )
        return;
      const target = e.target as Element;
      if (
        target.closest?.(
          'input,textarea,select,[contenteditable]:not([contenteditable="false"])',
        )
      )
        return;
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || !selection.rangeCount) return;
      const r = selection.getRangeAt(0).cloneRange();
      if (r.commonAncestorContainer.parentElement?.closest("#" + HOST)) return;
      const captured = captureSelection(r);
      if (!captured) return;
      selectedRange.current = r;
      selectionClickPending = true;
      const a = captured.anchor;
      if (captured.warning) tell(captured.warning);
      const selectionUrl = canonicalUrl(location.href);
      const binding = snapshot.current.url === selectionUrl ? snapshot.current.rebind : null;
      const extension = binding || snapshot.current.sharedOverlay ? null : extensionCandidate(r,
        (snapshot.current.current?.annotations ?? [])
          .filter(m => m.anchor.kind !== "element" && !painter.approximate.has(m.id))
          .map(m => ({ id: m.id, ranges: painter.exactRanges(m.id) })));
      setUrl(selectionUrl);
      setError("");
      setHover(null);
      setOverlaps(null);
      setDraft({
        anchor: a,
        text: binding && binding.text !== binding.anchor.exact ? binding.text : captured.text,
        note: binding?.note ?? "",
        color: binding?.color ?? initialHighlightColor(snapshot.current.lib),
        id: binding?.id,
        expectedUpdatedAt: binding?.updatedAt,
        expectedMark: binding ? JSON.stringify(binding) : undefined,
        x: e.clientX + 8,
        y: e.clientY + 8,
        expanded: !!binding,
        url: selectionUrl,
        preserveSelection: true,
        merge: extension ? { id: extension.id, range: extension.union } : undefined,
      });
    };
    const move = (e: MouseEvent) => {
      lastPointer = { x: e.clientX, y: e.clientY };
      const pointPath = (skipOverlay = false): EventTarget[] => {
        const path: EventTarget[] = [];
        let element: Element | null = document.elementsFromPoint(e.clientX, e.clientY)
          .find(element => !skipOverlay || element !== instance.host) ?? null;
        while (element) { path.push(element); element = element.parentElement; }
        return path;
      };
      let path = e.composedPath();
      if (!path.length) path = pointPath();
      if (
        !snapshot.current.marksVisible ||
        snapshot.current.picking ||
        snapshot.current.draft
      )
        return;
      let overTooltip = false;
      if (path.some((n) => n instanceof Element && n.id === HOST)) {
        const target = instance.shadow?.elementFromPoint(e.clientX, e.clientY);
        if (target?.closest(".tooltip")) {
          // Fast diagonal motion can catch the previous popup. Keep tracking if
          // the mark is still underneath; otherwise allow reading/scrolling it.
          overTooltip = true;
          path = pointPath(true);
        } else {
          if (target?.closest(".element-note-button, .rail")) keepHover();
          else leaveHover();
          return;
        }
      }
      // Use the actual event path so covered elements do not claim hover.
      // Keep nested marks separate, with the innermost element first.
      const elements = [...painter.elements].filter(([, element]) => path.includes(element))
        .sort((a, b) => path.indexOf(a[1]) - path.indexOf(b[1])).map(([id]) => id);
      const ids = [...painter.hit(e.clientX, e.clientY), ...elements];
      if (!ids.length) {
        if (overTooltip) keepHover();
        else leaveHover();
        return;
      }
      keepHover();
      hoverPoint.current = { x: e.clientX, y: e.clientY };
      // Coordinates go directly to the floating layer; only target changes rerender marks.
      setHover(previous => previous && previous.ids.join(",") === ids.join(",")
        ? previous : { ids, x: e.clientX, y: e.clientY });
    };
    const click = (e: MouseEvent) => {
      if (Date.now() < suppressClickUntil &&
        !e.composedPath().some((n) => n instanceof Element && n.id === HOST)) {
        suppressClickUntil = 0;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      // Focusing the note may collapse the page selection before its trailing click.
      if (selectionClickPending) { selectionClickPending = false; return; }
      if (snapshot.current.picking) return;
      if (e.composedPath().some((n) => n instanceof Element && n.id === HOST))
        return;
      // A marked link keeps its native navigation. The mark remains editable
      // from highlighted text outside the link or from the side panel.
      if (e.composedPath().some((n) => n instanceof Element && n.matches("a[href], area[href]")))
        return;
      if (!getSelection()?.isCollapsed) return;
      const hits = painter.hit(e.clientX, e.clientY);
      if (!hits.length) {
        setHover(null);
        if (snapshot.current.draft?.anchor.kind !== "element") setDraft(null);
        setOverlaps(null);
        return;
      }
      e.preventDefault();
      if (snapshot.current.sharedOverlay) {
        keepHover();
        hoverPoint.current = { x: e.clientX, y: e.clientY };
        setHover({ ids: hits, x: e.clientX, y: e.clientY });
        return;
      }
      setOverlaps({
        ids: hits,
        x: e.clientX + 8,
        y: e.clientY + 8,
      });
      setHover(null);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) {
        clearTimeout(hoverTimer.current);
        setDraft(null);
        setHover(null);
        setOverlaps(null);
        setRebind(null);
        setPicking(false);
      }
    };
    const leavePage = () => { lastPointer = null; keepHover(); setHover(null); };
    document.addEventListener("mouseleave", leavePage);
    window.addEventListener("blur", leavePage);
    document.addEventListener("mousedown", down, true);
    document.addEventListener("mouseup", up);
    document.addEventListener("mousemove", move);
    document.addEventListener("click", click, true);
    document.addEventListener("keydown", key, true);
    return () => {
      try {
        chrome.runtime.onMessage.removeListener(onMessage);
      } catch {}
      observer.disconnect();
      clearInterval(interval);
      clearTimeout(paintTimer);
      clearTimeout(hoverTimer.current);
      clearTimeout(toastTimer.current);
      cancelAnimationFrame(frame);
      document.removeEventListener("scroll", layout, true);
      window.removeEventListener("resize", layout);
      document.removeEventListener("load", layout, true);
      document.removeEventListener("mousedown", down, true);
      document.removeEventListener("mouseup", up);
      document.removeEventListener("mousemove", move);
      document.removeEventListener("click", click, true);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("mouseleave", leavePage);
      window.removeEventListener("blur", leavePage);
      painter.clear();
    };
  }, []);
  useEffect(() => {
    painter.setVisible(marksVisible);
    painter.paint(paintable(activeAnnotations, draft), true);
    publish();
    setGeometry((v) => v + 1);
  }, [url, paintKey, marksVisible, hiddenMarkId(draft)]);
  useEffect(() => {
    painter.updateCommentIndicators(activeAnnotations);
  }, [url, commentKey]);
  const edit = (m: Mark, x = innerWidth / 2 - 160, y = 100) => {
    clearTimeout(hoverTimer.current);
    setError("");
    setPicking(false);
    setRebind(null);
    setDraft({
      anchor: m.anchor,
      element: painter.elements.get(m.id),
      text: m.text,
      note: m.note,
      color: m.color,
      id: m.id,
      expectedUpdatedAt: m.updatedAt,
      expectedMark: JSON.stringify(m),
      x,
      y,
      expanded: !!m.note,
      url: snapshot.current.url,
    });
    setOverlaps(null);
    setHover(null);
  };
  useEffect(() => {
    if (overlaps?.ids.length === 1) {
      const m = current?.annotations.find((a) => a.id === overlaps.ids[0]);
      if (!m) return;
      // Open below the highlight's last line so the editor never covers its end handle.
      const span = m.anchor.kind === "element" ? null : markSpan(painter.exactRanges(m.id));
      const last = span && edgeRects(span)?.end;
      edit(m, overlaps.x, last && last.bottom + 12 > overlaps.y ? last.bottom + 12 : overlaps.y);
    }
  }, [overlaps]);
  async function save(color?: Color, options?: { needAi?: boolean; draft?: Draft }) {
    const d = options?.draft ?? draft;
    if (!d || busy) return;
    const needAi = Boolean(options?.needAi);
    if (d.url !== canonicalUrl(location.href)) {
      setError("页面已改变，请重新选择文字");
      return;
    }
    if (d.anchor.kind === "element" && d.validateElement && locateElement(d.anchor) !== d.element) {
      setError("所选元素已改变，请取消后重新选择。批注内容尚未保存。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const payload = {
        url: location.href,
        title: document.title,
        favicon:
          document.querySelector<HTMLLinkElement>('link[rel~="icon"]')?.href ??
          "",
        imageSource: d.validateElement && d.element instanceof HTMLImageElement
          ? d.element.currentSrc || d.element.src : undefined,
        mark: {
          id: d.id,
          expectedUpdatedAt: d.expectedUpdatedAt,
          expectedMark: d.expectedMark,
          text: d.text ?? d.anchor.exact,
          anchor: d.anchor,
          note: d.note,
          color: color ?? d.color,
        },
      };
      let savedPageId = current?.id ?? "";
      let savedMarkId = d.id ?? "";
      let savedAnnotations: Mark[] = current?.annotations ?? [];
      let hasArticle = Boolean(current?.article?.markdown);
      const status = d.anchor.kind !== "element"
        ? await requestPageSave({ ...payload, type: "save-page" }).then(result => {
            savedPageId = result.entry.page.id;
            savedAnnotations = result.entry.page.annotations;
            hasArticle = Boolean(result.entry.page.article?.markdown);
            const matched = d.id
              ? savedAnnotations.find((a) => a.id === d.id)
              : savedAnnotations[savedAnnotations.length - 1];
            if (matched) savedMarkId = matched.id;
            setLib(previous => ({ ...previous, status: result.status, lastColor: result.lastColor,
              entries: { ...previous.entries, [result.entry.page.id]: result.entry } }));
            return result.status;
          })
        : await request({ ...payload, type: "save" }).then(next => {
            const found = Object.values(next.entries).find((e) => e.page.url === d.url)?.page;
            if (found) {
              savedPageId = found.id;
              savedAnnotations = found.annotations;
              hasArticle = Boolean(found.article?.markdown);
              const matched = d.id
                ? found.annotations.find((a) => a.id === d.id)
                : found.annotations[found.annotations.length - 1];
              if (matched) savedMarkId = matched.id;
            }
            setLib(next);
            return next.status;
          });
      if (needAi && savedPageId) {
        let autoArticle: ReturnType<typeof captureArticleSnapshot> | undefined;
        if (!hasArticle) {
          try {
            autoArticle = captureArticleSnapshot(document, d.url, savedAnnotations);
          } catch {
            // Optional fallback: continue creating thread with quote + headingContext
          }
        }
        const headingContext = nearestHeadingForNode(
          selectedRange.current?.startContainer ?? d.element ?? null,
        );
        const aiResp = await chrome.runtime.sendMessage({
          type: "cloud-thread-ask",
          pageId: savedPageId,
          url: location.href,
          annotationId: savedMarkId,
          quoteText: d.text ?? d.anchor.exact,
          headingContext,
          color: color ?? d.color,
          question: d.note.trim(),
          needAi: true,
          article: autoArticle,
        });
        if (!aiResp?.ok) {
          throw Error(aiResp?.error || "提交 AI 待处理失败");
        }
        void loadPageThreads(savedPageId);
      }
      setDraft((active) => active === d ? null : active);
      setRebind(null);
      getSelection()?.removeAllRanges();
      tell(needAi ? "已保存并加入待 AI 处理队列" : status);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setError(message);
      if (!d.expanded) tell(message);
      setDraft((current) => current === d ? { ...d, color: color ?? d.color, expanded: true } : current);
    } finally {
      setBusy(false);
    }
  }
  /** Turn a new overlapping selection into an extension of the existing highlight and save it. */
  function extendMerge() {
    const d = draft;
    if (!d?.merge || busy) return;
    const mark = current?.annotations.find(m => m.id === d.merge!.id);
    const captured = mark && captureSelection(d.merge.range);
    if (!mark || !captured) {
      setError("无法扩展这条高亮，请重新选择文字");
      return;
    }
    const next: Draft = {
      anchor: captured.anchor,
      text: captured.text,
      note: d.note.trim() ? (mark.note.trim() ? mark.note + "\n" + d.note : d.note) : mark.note,
      color: mark.color,
      id: mark.id,
      expectedUpdatedAt: mark.updatedAt,
      expectedMark: JSON.stringify(mark),
      x: d.x,
      y: d.y,
      expanded: d.expanded,
      url: d.url,
      range: d.merge.range,
      resized: true,
    };
    selectedRange.current = d.merge.range;
    setDraft(next);
    void save(undefined, { draft: next });
  }
  function previewResize(range: Range) {
    setDraft(d => d && { ...d, range, resized: true });
  }
  function commitResize(range: Range, origin: Range) {
    const captured = captureSelection(range);
    if (!captured) {
      tell("这段范围无法作为高亮，请换个位置");
      setDraft(d => d && { ...d, range: origin });
      return;
    }
    if (captured.warning) tell(captured.warning);
    setDraft(d => d && { ...d, anchor: captured.anchor, text: captured.text, range, resized: true, expanded: true });
  }
  function restoreResize() {
    const mark = current?.annotations.find(m => m.id === draft?.id);
    if (!mark) return;
    setDraft(d => d && { ...d, anchor: mark.anchor, text: mark.text, range: undefined, resized: false });
  }
  const resizeSpan = draft?.id && draft.anchor.kind !== "element" && marksVisible && !sharedOverlay &&
    !picking && !painter.approximate.has(draft.id)
    ? draft.range ?? markSpan(painter.exactRanges(draft.id)) : null;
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
      setDraft(null);
      tell("已删除标注；" + next.status);
    } catch (e) {
      tell(String(e));
    }
  }
  function jump(p: Page, m: Mark) {
    if (p.url !== url) {
      void request({ type: "open", url: textLink(p, m.anchor) }).catch((e) =>
        tell(String(e)),
      );
      return;
    }
    if (!painter.jump(m.id))
      tell("暂未找到原文。可点击“重新绑定”后选择对应文字。");
    else setFocused(m.id);
  }
  async function importShared() {
    if (!sharedOverlay || sharedBusy) return;
    setSharedBusy(true);
    try {
      const resp = await chrome.runtime.sendMessage({ type: "share-import" });
      if (!resp?.ok) throw new Error(resp?.error || "保存失败");
      const summary = resp.data as ShareImportSummary;
      setSharedOverlay(null);
      setSharedExpanded(false);
      await load(false);
      const added = summary.importedAnnotations + summary.importedVideoMarks;
      if (added > 0) {
        tell(`已保存到我的库（新增 ${added} 条标注）`);
      } else if (summary.skippedDuplicates > 0) {
        tell("这些分享标注已在你的库中");
      } else {
        tell("已保存到我的库");
      }
    } catch (e) {
      tell(e instanceof Error ? e.message : String(e));
    } finally {
      setSharedBusy(false);
    }
  }
  async function dismissShared() {
    if (sharedBusy) return;
    setSharedOverlay(null);
    setSharedExpanded(false);
    await chrome.runtime.sendMessage({ type: "share-dismiss" }).catch(() => {});
  }
  function seekVideo(sec: number) {
    const video = document.querySelector<HTMLVideoElement>("video");
    if (!video) {
      tell("当前页面未检测到可跳转的视频播放器");
      return;
    }
    video.currentTime = Math.max(0, sec);
    void video.play().catch(() => {});
  }
  const hoverComments = (hover?.ids ?? []).flatMap(id => {
    const mark = activeAnnotations.find(annotation => annotation.id === id);
    return mark ? [mark] : [];
  });
  const sharedLocatedCount = sharedOverlay ? painter.orderedIds().length : 0;
  return (
    <>
      {sharedOverlay && (
        <div className="share-banner" role="region" aria-label="分享标注视图">
          <div className="share-banner-main">
            <span className="share-banner-title">
              正在查看 <strong>{sharedOverlay.ownerName}</strong> 分享的标注
            </span>
            <span className="share-banner-meta">
              {sharedOverlay.annotations.length > 0 && (
                <>已定位 {sharedLocatedCount}/{sharedOverlay.annotations.length} 条</>
              )}
              {sharedOverlay.annotations.length > 0 && sharedOverlay.videoMarks.length > 0 && " · "}
              {sharedOverlay.videoMarks.length > 0 && (
                <>视频标注 {sharedOverlay.videoMarks.length} 条</>
              )}
            </span>
            <div className="share-banner-actions">
              {(sharedOverlay.comment || sharedOverlay.videoMarks.length > 0) && (
                <button
                  type="button"
                  disabled={sharedBusy}
                  onClick={() => setSharedExpanded((v) => !v)}
                >
                  {sharedExpanded ? "收起详情" : "查看详情"}
                </button>
              )}
              <button
                type="button"
                className="primary"
                disabled={sharedBusy}
                onClick={() => void importShared()}
              >
                {sharedBusy ? "保存中…" : "保存到我的库"}
              </button>
              <button
                type="button"
                disabled={sharedBusy}
                onClick={() => { window.location.href = sharedOverlay.webModeUrl; }}
              >
                纯享版分享页
              </button>
              <button
                type="button"
                disabled={sharedBusy}
                onClick={() => void dismissShared()}
              >
                退出
              </button>
            </div>
          </div>
          {sharedExpanded && (
            <div className="share-banner-details">
              {sharedOverlay.comment && (
                <div className="share-banner-comment">
                  <strong>网页评论：</strong>
                  <span>{sharedOverlay.comment}</span>
                </div>
              )}
              {sharedOverlay.videoMarks.length > 0 && (
                <div className="share-banner-videos">
                  {sharedOverlay.videoMarks.map((vm, idx) => {
                    const sec = Math.max(0, Math.floor(vm.time));
                    const mm = String(Math.floor(sec / 60)).padStart(2, "0");
                    const ss = String(sec % 60).padStart(2, "0");
                    return (
                      <button
                        key={idx}
                        type="button"
                        className="share-video-item"
                        onClick={() => seekVideo(vm.time)}
                      >
                        <span className="share-video-time">{mm}:{ss}</span>
                        <span className="share-video-text">{vm.note || vm.text || vm.kind}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {libraryReady && <div className="page-tools" role="group" aria-label="网页工具">
      {showVisibilityButton && <AnnotationVisibilityButton visible={marksVisible} toggle={() => changeMarkVisibility(!marksVisible)} />}
      {showElementButton && <ElementPickButton picking={picking} toggle={() => {
        try { picking ? cancelPick() : beginPick(); }
        catch (error) { tell(error instanceof Error ? error.message : String(error)); }
      }} />}
      {pageToolEnabled(lib, "sidebar") && <SidePanelButton {...sidebar} />}
      </div>}
      {marksVisible && !picking && <ElementOverlays focused={focused}
        hovered={!draft && !overlaps ? hover?.ids : []} buttonRef={elementButtonRef}
        keepHover={keepHover} leaveHover={leaveHover}
        items={activeAnnotations.flatMap(m => {
          const element = painter.elements.get(m.id);
          return element && draft?.id !== m.id ? [{ id: m.id, element, color: m.color, label: m.text }] : [];
        })}
        edit={(id, x, y) => {
          if (sharedOverlay) {
            keepHover();
            hoverPoint.current = { x, y };
            setHover({ ids: [id], x, y });
            return;
          }
          const mark = current?.annotations.find(m => m.id === id);
          if (mark) edit(mark, x, y);
        }} />}
      {draft?.anchor.kind === "element" && draft.element && <ElementOverlays preview items={[
        { id: "draft", element: draft.element, color: draft.color },
      ]} />}
      {picking && <ElementPicker color={rebind?.color ?? initialHighlightColor(lib)} select={selectElement} cancel={cancelPick} />}
      {marksVisible && <div
        className="rail"
        style={{ left: "2px" }}
        data-geometry={geometry}
      >
        {activeAnnotations.map((m) => {
          const range = painter.target(m.id);
          if (!range) return null;
          const top = Math.max(
            0,
            Math.min(
              100,
              ((range.getBoundingClientRect().top + scrollY) /
                Math.max(document.documentElement.scrollHeight, 1)) *
                100,
            ),
          );
          return (
            <button
              key={m.id}
              aria-label={"定位：" + m.text.slice(0, 25)}
              style={{ top: top + "%", background: colorInfo(m.color).hex }}
              onMouseEnter={(e) => {
                if (draft || picking) return;
                keepHover();
                hoverPoint.current = { x: e.clientX, y: e.clientY };
                setHover({ ids: [m.id], x: e.clientX, y: e.clientY });
              }}
              onMouseMove={e => { hoverPoint.current = { x: e.clientX, y: e.clientY }; }}
              onMouseLeave={leaveHover}
              onFocus={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                keepHover();
                hoverPoint.current = { x: rect.right, y: rect.top };
                setHover({ ids: [m.id], x: rect.right, y: rect.top });
              }}
              onBlur={() => setHover(null)}
              onClick={() => {
                if (sharedOverlay) {
                  if (!painter.jump(m.id)) tell("暂未找到原文位置，可点击「纯享版分享页」查看完整内容");
                  else setFocused(m.id);
                } else if (current) {
                  jump(current, m);
                }
              }}
            />
          );
        })}
      </div>}
      {rebind && !draft && !picking && (
        <div className="rebind row">
          请在原文重新选中这条标注对应的文字
          <button onClick={() => setRebind(null)}>取消</button>
        </div>
      )}
      {resizeSpan?.commonAncestorContainer.isConnected && !busy && <ResizeHandles key={draft!.id}
        range={resizeSpan} onPreview={previewResize} onCommit={commitResize} />}
      <FloatingPresence>{draft && (
        <Floating className="editor" x={draft.x} y={draft.y}
          focusRef={noteRef} draggable positionKey={draft.anchor}>
          <div className={"annotation-composer" + (draft.expanded ? " composer-expanded" : "")}
            role="dialog" aria-label={draft.id ? "编辑标注" : "新建标注"}
            onKeyDown={event => event.stopPropagation()}>
            <div className="editor-header" data-floating-drag-handle title="按住空白处拖动浮窗">
              <div className="colors" role="group" aria-label="高亮颜色">
                {(draft.id && !highlightPalette(lib).includes(draft.color)
                  ? [...highlightPalette(lib), draft.color] : highlightPalette(lib)).map(color => (
                  <button key={color} type="button" disabled={busy}
                    title={colorInfo(color).name + " · 点击保存高亮和批注"}
                    aria-label={colorInfo(color).name} aria-pressed={draft.color === color}
                    className={"swatch " + (draft.color === color ? "selected" : "")}
                    style={{ "--mark": colorInfo(color).hex } as React.CSSProperties}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => void save(color)} />
                ))}
              </div>
              <span className="composer-grip" aria-hidden="true" />
              {draft.id && current && <button className="danger composer-delete" disabled={busy} onClick={() => {
                const mark = current.annotations.find(mark => mark.id === draft.id);
                if (mark) void remove(current, mark);
              }}>删除</button>}
              <button aria-label="关闭编辑窗" disabled={busy} onClick={() => setDraft(null)}>
                <Icon name="close" size={15} />
              </button>
            </div>
            {draft.merge && !draft.id && (
              <div className="composer-range" role="status">
                <span>与已有高亮相连，可直接并入</span>
                <button type="button" className="primary" disabled={busy}
                  title="把这段文字并入原高亮，保留原批注和颜色"
                  onMouseDown={event => event.preventDefault()}
                  onClick={extendMerge}>扩展原高亮</button>
              </div>
            )}
            {draft.resized && draft.id && (
              <div className="composer-range" role="status">
                <span className="composer-range-text">范围已调整：{(draft.text ?? draft.anchor.exact).slice(0, 40)}</span>
                <button type="button" disabled={busy} onClick={restoreResize}>还原</button>
              </div>
            )}
            <div className="composer-input">
            <textarea ref={noteRef} id="wc-note" aria-label="批注" rows={1} maxLength={100000}
              placeholder="写下想法或向 AI 提问（Enter 保存，Cmd/Ctrl+Enter 待处理）…" value={draft.note} disabled={busy}
              onClick={() => setDraft({ ...draft, expanded: true })}
              onChange={event => setDraft({ ...draft, note: event.target.value, expanded: true, preserveSelection: false })}
              onCopy={event => {
                const input = event.currentTarget;
                if (!draft.preserveSelection || draft.note || input.selectionStart !== input.selectionEnd) return;
                event.preventDefault();
                event.clipboardData.setData("text/plain", draft.text ?? draft.anchor.exact);
              }}
              onKeyDown={event => {
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                  event.preventDefault(); void save(undefined, { needAi: true });
                } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                  event.preventDefault(); void save();
                }
              }} />
            {draft.expanded && (
              <div className="composer-actions">
                <button disabled={busy} className="primary composer-save" aria-busy={busy}
                  onClick={() => void save()}>保存</button>
                <button disabled={busy} className="composer-ai-btn" aria-busy={busy}
                  title="保存并交给 AI 解答（Cmd/Ctrl+Enter）"
                  onClick={() => void save(undefined, { needAi: true })}>待处理</button>
              </div>
            )}
            {draft.id && threadByMarkId.get(draft.id) && (() => {
              const t = threadByMarkId.get(draft.id!)!;
              const label = t.status === "open" ? "待 AI 回复" : t.status === "pending_review" ? "待我验收" : t.status === "resolved" ? "已解决" : "笔记";
              return (
                <div className="composer-thread-status">
                  <span className={`composer-thread-pill status-${t.status}`}>{label}</span>
                  <span>{t.replies.length > 0 ? `${t.replies.length} 条回复 · 在侧栏查看` : "可在侧栏查看进度"}</span>
                </div>
              );
            })()}
            </div>
            {error && <p className="error" role="alert">{error}</p>}
          </div>
        </Floating>
      )}</FloatingPresence>
      <FloatingPresence>{overlaps && overlaps.ids.length > 1 && (
        <Floating className="overlaps" x={overlaps.x} y={overlaps.y}>
          <b>此处有 {overlaps.ids.length} 条重叠标注</b>
          {overlaps.ids.map((id) => {
            const m = current?.annotations.find((m) => m.id === id);
            return (
              m && (
                <button
                  key={id}
                  onClick={() => edit(m, overlaps.x, overlaps.y)}
                >
                  <span style={{ color: colorInfo(m.color).hex }}>
                    {colorInfo(m.color).name} ·{" "}
                  </span>
                  {m.note || m.text}
                </button>
              )
            );
          })}
        </Floating>
      )}</FloatingPresence>
      <FloatingPresence>{hover && hoverComments.length > 0 && !draft && !overlaps && (
        <Floating
          className="tooltip"
          x={hover.x}
          y={hover.y}
          pointerPosition={hoverPoint}
          positionKey={hover.ids.join(",")}
          onMouseEnter={keepHover}
          onMouseLeave={leaveHover}
        >
          {hoverComments.map(mark => (
            <p key={mark.id} data-hover-mark={mark.id} data-has-comment={!!mark.note.trim()} className="hover-note">
              {mark.note.trim() ? mark.note : "无评论"}
            </p>
          ))}
        </Floating>
      )}</FloatingPresence>
      {toast && (
        <div className="toast" role="status" onClick={() => setToast("")}>
          {toast}
        </div>
      )}
    </>
  );
}
{
  const scope = globalThis as typeof globalThis & {
    __localWebClipperDispose?: () => void;
  };
  scope.__localWebClipperDispose?.();
  // A host surviving an extension reload is not proof of a live content script.
  document.getElementById(HOST)?.remove();
  const host = document.createElement("div");
  instance.host = host;
  host.id = HOST;
  host.style.cssText =
    'all:initial!important;color:#e2e8f0!important;font:14px/1.55 system-ui,"Microsoft YaHei",sans-serif!important;color-scheme:dark!important;position:fixed!important;inset:0!important;z-index:2147483646!important;pointer-events:none!important;';
  document.documentElement.append(host);
  const shadow = host.attachShadow({ mode: "closed" }),
    sheet = document.createElement("style");
  instance.shadow = shadow;
  sheet.textContent = style;
  shadow.append(sheet);
  const mount = document.createElement("div");
  shadow.append(mount);
  const root = createRoot(mount);
  const disposeTranscript = mountVideoTranscript();
  const disposeFavBulk = mountFavBulk();
  let disposed = false;
  instance.dispose = () => {
    if (disposed) return;
    disposed = true;
    disposeTranscript();
    disposeFavBulk();
    root.unmount();
    host.remove();
  };
  scope.__localWebClipperDispose = instance.dispose;
  root.render(<App />);
}
