import {
  computeThreadStats,
  createInitialLibrary,
  createInitialThreads,
  DEMO_TRANSCRIPT,
  DEMO_VIDEO_DRAFT,
  DEMO_VIDEO_KEY,
  DEMO_WEB_URL,
} from "./fixtures";
import type { Color, Library, Mark, Page, VideoMark } from "../../src/model";
import type { CloudAnnotationThread } from "../../src/cloud-store";
import { CLOUD_AUTH_STORAGE_KEY, DEFAULT_CLOUD_SERVER } from "../../src/cloud-store";

type Listener = (...args: any[]) => any;

export interface ChromeMockOptions {
  activeUrl?: string;
  activeTitle?: string;
  videoKey?: string;
  matchFirstPageToActiveUrl?: boolean;
}

declare const __LOCALMARK_VERSION__: string;
let galleryVideoTime = 28;

export function installChromeMock(options: ChromeMockOptions = {}) {
  let library: Library = createInitialLibrary();
  if (options.matchFirstPageToActiveUrl && options.activeUrl) {
    const first = Object.values(library.entries)[0];
    if (first) first.page.url = options.activeUrl;
  }
  let threads: CloudAnnotationThread[] = createInitialThreads();
  let videoDraft = { ...DEMO_VIDEO_DRAFT };

  const allPages = () => Object.values(library.entries).map((e) => e.page);

  const activeUrl = options.activeUrl || DEMO_WEB_URL;
  const activeTitle =
    options.activeTitle ||
    allPages().find((p) => p.url === activeUrl)?.title ||
    "Interoperable Context: 设计跨工具的本地知识架构";

  const localStore: Record<string, any> = {
    dashboardOpenMode: "tab",
    [CLOUD_AUTH_STORAGE_KEY]: {
      serverUrl: DEFAULT_CLOUD_SERVER,
      token: "demo-gallery-token",
      email: "demo@localmark.local",
      displayName: "Demo User",
    },
  };
  const sessionStore: Record<string, any> = {};

  const messageListeners = new Set<Listener>();
  const storageListeners = new Set<Listener>();

  function cloneLib(): Library {
    return JSON.parse(JSON.stringify(library));
  }

  function broadcast(msg: any) {
    const sender = { id: "localmark-gallery-mock" };
    for (const fn of messageListeners) {
      try {
        fn(msg, sender, () => {});
      } catch {
        // ignore listener errors in mock
      }
    }
  }

  function findOrCreatePage(url: string, title: string, favicon = ""): Page {
    let page = allPages().find((p) => p.url === url);
    if (!page) {
      const now = new Date().toISOString();
      page = {
        schemaVersion: 5,
        id: `page-${Date.now()}`,
        url,
        title: title || url,
        favicon,
        category: library.taxonomy?.categories[0]?.name || "AI 工程",
        categoryId: library.taxonomy?.categories[0]?.id || "cat-ai",
        tags: [],
        tagIds: [],
        annotations: [],
        videoMarks: [],
        createdAt: now,
        updatedAt: now,
      } as Page;
      library.entries[page.id] = {
        page,
        baseJson: null,
        baseMd: null,
        dirty: false,
        mdDirty: false,
      };
    }
    return page;
  }

  function syncEntries() {
    // entries map is mutated in place
  }

  async function handleMessage(msg: any): Promise<any> {
    if (!msg || typeof msg !== "object") return { ok: true, data: cloneLib() };

    switch (msg.type) {
      case "snapshot":
      case "page-snapshot":
        return { ok: true, data: cloneLib() };

      case "cloud-status":
        return {
          ok: true,
          data: {
            loggedIn: true,
            serverUrl: DEFAULT_CLOUD_SERVER,
            email: "demo@localmark.local",
            displayName: "Demo User",
            lastSyncAt: new Date().toISOString(),
            pendingCount: 0,
            syncing: false,
          },
        };

      case "cloud-sync-now":
      case "cloud-sync-to-local":
        return { ok: true, data: cloneLib() };

      case "cloud-threads-stats":
        return { ok: true, stats: computeThreadStats(threads) };

      case "cloud-threads-list": {
        const list = msg.pageId ? threads.filter((t) => t.pageId === msg.pageId) : threads;
        return { ok: true, threads: JSON.parse(JSON.stringify(list)) };
      }

      case "cloud-thread-create": {
        const now = Date.now();
        const created: CloudAnnotationThread = {
          id: `thread-${now}`,
          pageId: msg.pageId,
          annotationId: msg.annotationId || "",
          quoteText: msg.quoteText || "",
          headingContext: msg.headingContext || "",
          color: msg.color || "amber",
          question: msg.question || "",
          needAi: Boolean(msg.needAi),
          status: msg.needAi ? "open" : "note",
          createdAt: now,
          updatedAt: now,
          replies: [],
        };
        threads.unshift(created);
        broadcast({ type: "threads-changed", pageId: msg.pageId });
        return { ok: true, thread: created };
      }

      case "cloud-thread-patch": {
        const t = threads.find((x) => x.id === msg.threadId);
        if (t) {
          if (msg.status) t.status = msg.status;
          if (typeof msg.question === "string") t.question = msg.question;
          if (typeof msg.needAi === "boolean") t.needAi = msg.needAi;
          t.updatedAt = Date.now();
          broadcast({ type: "threads-changed", pageId: t.pageId });
        }
        return { ok: true, thread: t };
      }

      case "cloud-thread-reply": {
        const t = threads.find((x) => x.id === msg.threadId);
        if (t) {
          const reply = {
            id: `reply-${Date.now()}`,
            threadId: t.id,
            parentReplyId: null,
            role: msg.role || "user",
            bodyMarkdown: msg.bodyMarkdown || "",
            modelName: msg.role === "assistant" ? "deepseek-chat" : "",
            createdAt: Date.now(),
          };
          t.replies.push(reply);
          if (msg.role === "user") t.status = "open";
          t.updatedAt = Date.now();
          broadcast({ type: "threads-changed", pageId: t.pageId });
          return { ok: true, reply, thread: t };
        }
        return { ok: false, error: "Thread not found" };
      }

      case "save":
      case "save-page": {
        const page = findOrCreatePage(msg.url, msg.title, msg.favicon);
        const now = new Date().toISOString();
        const m = msg.mark;
        const existing = m.id ? page.annotations.find((a) => a.id === m.id) : undefined;
        if (existing) {
          existing.text = m.text;
          existing.note = m.note;
          existing.color = m.color;
          existing.updatedAt = now;
        } else {
          const created: Mark = {
            id: `mark-${Date.now()}`,
            text: m.text,
            note: m.note,
            color: m.color,
            anchor: m.anchor,
            createdAt: now,
            updatedAt: now,
          };
          page.annotations.push(created);
        }
        library.lastColor = m.color as Color;
        page.updatedAt = now;
        syncEntries();
        broadcast({ type: "library-changed", data: cloneLib() });
        if (msg.type === "save-page") {
          const entry = library.entries[page.id];
          return { ok: true, data: { entry, status: "synced", lastColor: library.lastColor } };
        }
        return { ok: true, data: cloneLib() };
      }

      case "delete": {
        const page = library.entries[msg.pageId]?.page;
        if (page) {
          page.annotations = page.annotations.filter((a) => a.id !== msg.id);
          page.updatedAt = new Date().toISOString();
          syncEntries();
          broadcast({ type: "library-changed", data: cloneLib() });
        }
        return { ok: true, data: cloneLib() };
      }

      case "video-save": {
        const page = findOrCreatePage(msg.url, msg.title, msg.favicon);
        const now = new Date().toISOString();
        const m = msg.mark;
        page.videoMarks ||= [];
        const existing = m.id ? page.videoMarks.find((a) => a.id === m.id) : undefined;
        if (existing) {
          existing.text = m.text;
          existing.note = m.note;
          existing.color = m.color;
          existing.updatedAt = now;
        } else {
          const created: VideoMark = {
            id: `vmark-${Date.now()}`,
            videoKey: msg.videoKey || DEMO_VIDEO_KEY,
            kind: m.kind,
            time: m.time,
            trackId: m.trackId,
            from: m.from,
            to: m.to,
            text: m.text,
            note: m.note,
            color: m.color,
            createdAt: now,
            updatedAt: now,
          };
          page.videoMarks.push(created);
        }
        library.lastColor = m.color as Color;
        page.updatedAt = now;
        syncEntries();
        broadcast({ type: "library-changed", data: cloneLib() });
        return { ok: true, data: cloneLib() };
      }

      case "video-delete": {
        const page = library.entries[msg.pageId]?.page;
        if (page && page.videoMarks) {
          page.videoMarks = page.videoMarks.filter((a) => a.id !== msg.id);
          page.updatedAt = new Date().toISOString();
          syncEntries();
          broadcast({ type: "library-changed", data: cloneLib() });
        }
        return { ok: true, data: cloneLib() };
      }

      case "page-rating": {
        const page = findOrCreatePage(msg.url, msg.title, msg.favicon);
        page.rating = msg.rating ?? undefined;
        page.updatedAt = new Date().toISOString();
        syncEntries();
        return { ok: true, data: cloneLib() };
      }

      case "page-category": {
        const page = findOrCreatePage(msg.url, msg.title, msg.favicon);
        page.category = msg.category;
        if (msg.categoryId) page.categoryId = msg.categoryId;
        page.updatedAt = new Date().toISOString();
        syncEntries();
        return { ok: true, data: cloneLib() };
      }

      case "page-tag": {
        const page = findOrCreatePage(msg.url, msg.title, msg.favicon);
        if (msg.action === "add" && !page.tags.includes(msg.tag)) {
          page.tags.push(msg.tag);
        } else if (msg.action === "remove") {
          page.tags = page.tags.filter((t) => t !== msg.tag);
        }
        page.updatedAt = new Date().toISOString();
        syncEntries();
        return { ok: true, data: cloneLib() };
      }

      case "page-comment": {
        const page = findOrCreatePage(msg.url, msg.title, msg.favicon);
        page.comment = msg.comment;
        page.updatedAt = new Date().toISOString();
        syncEntries();
        return { ok: true, data: cloneLib() };
      }

      case "page-title": {
        const page = findOrCreatePage(msg.url, msg.title, msg.favicon);
        page.title = msg.title;
        page.updatedAt = new Date().toISOString();
        syncEntries();
        return { ok: true, data: cloneLib() };
      }

      case "highlight-palette": {
        library.highlightPalette = msg.colors;
        syncEntries();
        return { ok: true, data: cloneLib() };
      }

      case "show-page-tools": {
        if (msg.tool) {
          library.pageTools = { ...(library.pageTools || {}), [msg.tool]: msg.enabled } as any;
        } else {
          library.showPageTools = msg.enabled;
        }
        syncEntries();
        return { ok: true, data: cloneLib() };
      }

      case "auto-generate-markdown": {
        library.autoGenerateMarkdown = msg.enabled;
        syncEntries();
        return { ok: true, data: cloneLib() };
      }

      case "cloud-mirror-local": {
        library.cloudMirrorLocal = msg.enabled;
        syncEntries();
        return { ok: true, data: cloneLib() };
      }

      case "video-transcript-ping":
        return { ok: true, version: __LOCALMARK_VERSION__ };

      case "video-draft-get":
        return { ok: true, data: videoDraft };

      case "video-asr-cache-get":
        return { ok: true, data: DEMO_TRANSCRIPT };

      case "video-transcript":
      case "video-transcript-read":
        return { ok: true, data: DEMO_TRANSCRIPT };

      case "share-get-active":
        return { ok: true, data: null };

      case "settings":
      case "dashboard":
      case "open":
        return { ok: true, data: cloneLib() };

      default:
        return { ok: true, data: cloneLib() };
    }
  }

  function makeStorage(backing: Record<string, any>) {
    return {
      async get(keys?: string | string[] | Record<string, any> | null) {
        if (!keys) return { ...backing };
        if (typeof keys === "string") {
          return keys in backing ? { [keys]: backing[keys] } : {};
        }
        if (Array.isArray(keys)) {
          const out: Record<string, any> = {};
          for (const k of keys) if (k in backing) out[k] = backing[k];
          return out;
        }
        const out: Record<string, any> = {};
        for (const [k, def] of Object.entries(keys)) {
          out[k] = k in backing ? backing[k] : def;
        }
        return out;
      },
      async set(items: Record<string, any>) {
        const changes: Record<string, { oldValue: any; newValue: any }> = {};
        for (const [k, v] of Object.entries(items)) {
          changes[k] = { oldValue: backing[k], newValue: v };
          backing[k] = v;
        }
        for (const fn of storageListeners) {
          try {
            fn(changes, "local");
          } catch {
            // ignore
          }
        }
      },
      async remove(keys: string | string[]) {
        for (const k of Array.isArray(keys) ? keys : [keys]) delete backing[k];
      },
    };
  }

  const mockTab = {
    id: 101,
    windowId: 1,
    active: true,
    url: activeUrl,
    title: activeTitle,
    favIconUrl: "",
  };

  const mockChrome = {
    runtime: {
      id: "localmark-gallery-mock",
      lastError: null as any,
      getManifest: () => ({ version: "0.4.12", name: "本地摘录 · Web Clipper" }),
      getURL: (p: string) => p,
      sendMessage: (msg: any) => handleMessage(msg),
      onMessage: {
        addListener: (fn: Listener) => messageListeners.add(fn),
        removeListener: (fn: Listener) => messageListeners.delete(fn),
      },
      onConnect: {
        addListener: () => {},
        removeListener: () => {},
      },
    },
    storage: {
      local: makeStorage(localStore),
      session: makeStorage(sessionStore),
      onChanged: {
        addListener: (fn: Listener) => storageListeners.add(fn),
        removeListener: (fn: Listener) => storageListeners.delete(fn),
      },
    },
    tabs: {
      query: async () => [mockTab],
      create: async () => mockTab,
      connect: () => ({
        name: "localmark-sidepanel-presence",
        disconnect: () => {},
        onDisconnect: { addListener: () => {}, removeListener: () => {} },
        onMessage: { addListener: () => {}, removeListener: () => {} },
        postMessage: () => {},
      }),
      sendMessage: async (_tabId: number, msg: any) => {
        // Side panel "视频" tab -> page agent (src/video-host.ts). The gallery has no real
        // video tab, so answer as the agent would, relaying to the mock background.
        if (msg?.type === "localmark-video-host") {
          const req = msg.request ?? {};
          if (req.op === "relay") return { ok: true, data: await handleMessage(req.message) };
          if (req.op === "state") {
            galleryVideoTime = Math.min(galleryVideoTime + 0.3, 210);
            return {
              ok: true,
              data: { href: activeUrl, title: activeTitle, description: "", author: "LocalMark Design Lab",
                time: galleryVideoTime, nativeVersion: 0, version: __LOCALMARK_VERSION__ },
            };
          }
          if (req.op === "seek") { galleryVideoTime = Number(req.seconds) || 0; return { ok: true, data: "" }; }
          if (req.op === "capture") return { ok: true, data: { time: galleryVideoTime, token: "gallery" } };
          if (req.op === "release") return { ok: true };
          return { ok: false, error: "样式工作台不支持该操作。" };
        }
        if (msg?.type === "ping" || msg?.type === "page-info") {
          const p = allPages().find((x) => x.url === activeUrl);
          return {
            ready: true,
            url: activeUrl,
            title: activeTitle,
            favicon: "",
            version: "0.4.12",
            located: p ? p.annotations.map((a) => a.id) : [],
          };
        }
        return { ok: true };
      },
      onActivated: { addListener: () => {}, removeListener: () => {} },
      onUpdated: { addListener: () => {}, removeListener: () => {} },
    },
    windows: {
      getCurrent: async () => ({ id: 1 }),
    },
    commands: {
      getAll: async () => [
        { name: "_execute_action", description: "打开 / 收起本地摘录侧边栏", shortcut: "⌘B" },
        { name: "video-keyframe", description: "在当前视频时间点快速打标（关键帧）", shortcut: "⌥B" },
      ],
    },
    sidePanel: {
      open: async () => {},
    },
    scripting: {
      insertCSS: async () => {},
      executeScript: async () => [],
    },
  };

  (globalThis as any).chrome = mockChrome;
}
