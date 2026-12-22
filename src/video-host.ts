// Bridge between the video transcript panel and the video page.
//
// The panel normally runs inside the video page (content script), where it can read the
// <video> element and message the extension background directly; the background then
// identifies the video tab from the message sender. The side panel's "视频" tab renders the
// same panel outside the page, so it uses a remote host: every extension message is relayed
// through the page's content script (so the background still sees the video tab as sender),
// and player state / seeking / keyframe capture are performed by a small agent in the page
// using exactly the same local implementation.

import type { VideoTarget } from "./video-transcript";
import type { CaptureRect } from "./video-capture";
import { tryBrowserBilibiliAsrUpload } from "./video-audio-upload";

declare const __LOCALMARK_VERSION__: string;

export const VIDEO_HOST_MESSAGE = "localmark-video-host";

export type VideoPageInfo = {
  href: string;
  title: string;
  description: string;
  author: string;
};

export type VideoCaptureKind = "subtitle" | "comment" | "keyframe" | "screenshot";

export type VideoCapture = {
  time: number;
  captureRect?: CaptureRect;
  token: string;
};

export type AsrUploadResult = Awaited<ReturnType<typeof tryBrowserBilibiliAsrUpload>>;

export interface VideoHost {
  readonly remote: boolean;
  /** chrome.runtime.sendMessage as seen from the video page. */
  send(message: object): Promise<any>;
  info(): VideoPageInfo;
  /** Live playback time of the native <video> (YouTube / Bilibili); undefined when unknown. */
  time(site: VideoTarget["site"]): number | undefined;
  /** Seek the native <video>; resolves to an error message, or "" on success. */
  seekVideo(site: VideoTarget["site"], seconds: number): Promise<string>;
  capture(site: VideoTarget["site"], videoKey: string, kind: VideoCaptureKind): Promise<VideoCapture>;
  release(token: string): Promise<void>;
  bilibiliAsrUpload(videoKey: string, onStage: (stage: string) => void): Promise<AsrUploadResult>;
  /** Native subtitle track changes inside the page. Returns an unsubscribe function. */
  onNativeSubtitles(callback: () => void): () => void;
  dispose(): void;
}

function videoElement(site: VideoTarget["site"]) {
  return document.querySelector<HTMLVideoElement>(
    site === "youtube"
      ? "#movie_player video.html5-main-video, #movie_player video"
      : ".bpx-player-video-wrap video, .bilibili-player-video video, .bpx-player-video-wrap bwp-video",
  );
}

function readPageInfo(): VideoPageInfo {
  return {
    href: location.href,
    title: document.title,
    description: document.querySelector('meta[name="description"]')?.getAttribute("content") ?? "",
    author: document.querySelector(".up-name, #owner #channel-name a")?.textContent?.trim() ?? "",
  };
}

async function runtimeSend(message: object) {
  return chrome.runtime.sendMessage(message);
}

type PlaybackState = {
  currentTime: number;
  wasPlaying: boolean;
  viewportWidth: number;
  viewportHeight: number;
  videoRect: { left: number; top: number; width: number; height: number };
};

async function gdcPlayerState(videoKey: string, action: "state" | "freeze" | "resume") {
  const response = await runtimeSend({ type: "video-playback", key: videoKey, action });
  if (!response?.ok) throw Error(response?.error || "播放器未响应。");
  return response.data as PlaybackState;
}

let pauseCleanup: (() => void) | null = null;
const releases = new Map<string, () => Promise<void>>();

async function localSeek(site: VideoTarget["site"], seconds: number): Promise<string> {
  const player = videoElement(site);
  if (!player || player.readyState === 0) return "播放器尚未准备好，请等待视频加载后再点击字幕。";
  if (document.querySelector("#movie_player.ad-showing")) return "正在播放广告，请在正片开始后点击字幕。";
  try {
    pauseCleanup?.();
    const pause = () => {
      player.pause();
      cleanup();
    };
    const timer = setTimeout(() => cleanup(), 5000);
    const cleanup = () => {
      player.removeEventListener("seeked", pause);
      clearTimeout(timer);
      pauseCleanup = null;
    };
    pauseCleanup = cleanup;
    player.addEventListener("seeked", pause, { once: true });
    player.pause();
    player.currentTime = seconds;
    player.pause();
    return "";
  } catch {
    pauseCleanup?.();
    return "播放器未接受跳转，请等待视频加载后重试。";
  }
}

async function localCapture(site: VideoTarget["site"], videoKey: string, kind: VideoCaptureKind): Promise<VideoCapture> {
  let resume = false,
    savedScroll: [number, number] | null = null,
    time: number,
    captureRect: CaptureRect | undefined;
  const release = async () => {
    if (resume) {
      if (site === "gdcvault") await gdcPlayerState(videoKey, "resume").catch(() => {});
      else void videoElement(site)?.play().catch(() => {});
    }
    if (savedScroll) scrollTo(savedScroll[0], savedScroll[1]);
  };
  try {
    if (site === "gdcvault") {
      const iframe = document.querySelector<HTMLIFrameElement>("#player #container iframe, #player .left_column iframe");
      const state = await gdcPlayerState(videoKey, kind === "screenshot" ? "freeze" : "state");
      resume = kind === "screenshot" && state.wasPlaying;
      time = state.currentTime;
      if (kind === "screenshot" && iframe) {
        savedScroll = [scrollX, scrollY];
        iframe.scrollIntoView({ block: "center" });
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      if (kind === "screenshot") {
        const frame = iframe?.getBoundingClientRect();
        if (!frame) throw Error("无法找到 GDC Vault 视频画面。");
        const sx = frame.width / state.viewportWidth,
          sy = frame.height / state.viewportHeight;
        captureRect = {
          left: frame.left + state.videoRect.left * sx,
          top: frame.top + state.videoRect.top * sy,
          width: state.videoRect.width * sx,
          height: state.videoRect.height * sy,
          viewportWidth: innerWidth,
          viewportHeight: innerHeight,
        };
      }
    } else {
      const player = videoElement(site);
      if (!player || !player.readyState) throw Error("播放器尚未准备好。");
      time = player.currentTime;
      if (kind === "screenshot") {
        resume = !player.paused;
        player.pause();
        savedScroll = [scrollX, scrollY];
        player.scrollIntoView({ block: "center" });
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const rect = player.getBoundingClientRect();
        captureRect = {
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          viewportWidth: innerWidth,
          viewportHeight: innerHeight,
        };
      }
    }
  } catch (error) {
    await release();
    throw error;
  }
  const token = crypto.randomUUID();
  releases.set(token, release);
  return { time, captureRect, token };
}

async function localRelease(token: string) {
  const release = releases.get(token);
  releases.delete(token);
  await release?.();
}

export function createLocalVideoHost(): VideoHost {
  return {
    remote: false,
    send: runtimeSend,
    info: readPageInfo,
    time: (site) => videoElement(site)?.currentTime,
    seekVideo: localSeek,
    capture: localCapture,
    release: localRelease,
    bilibiliAsrUpload: tryBrowserBilibiliAsrUpload,
    onNativeSubtitles(callback) {
      document.addEventListener("localmark-native-subtitles", callback);
      return () => document.removeEventListener("localmark-native-subtitles", callback);
    },
    dispose() {},
  };
}

type HostRequest =
  | { op: "relay"; message: object }
  | { op: "state"; site: VideoTarget["site"] }
  | { op: "seek"; site: VideoTarget["site"]; seconds: number }
  | { op: "capture"; site: VideoTarget["site"]; videoKey: string; kind: VideoCaptureKind }
  | { op: "release"; token: string }
  | { op: "asr-upload"; videoKey: string };

type HostState = VideoPageInfo & { time?: number; nativeVersion: number; version: string };

let nativeVersion = 0;

/** Installed once per video page (content script, top frame) to serve the side panel. */
export function installVideoHostAgent() {
  const bump = () => {
    nativeVersion++;
  };
  document.addEventListener("localmark-native-subtitles", bump);
  const listener = (
    message: { type?: string; request?: HostRequest },
    sender: chrome.runtime.MessageSender,
    reply: (value: unknown) => void,
  ) => {
    if (message?.type !== VIDEO_HOST_MESSAGE || sender.id !== chrome.runtime.id || sender.tab) return false;
    const request = message.request;
    if (!request) return false;
    const run = async (): Promise<unknown> => {
      switch (request.op) {
        case "relay":
          return runtimeSend(request.message);
        case "state": {
          const time = request.site === "gdcvault" ? undefined : videoElement(request.site)?.currentTime;
          const state: HostState = { ...readPageInfo(), time, nativeVersion, version: __LOCALMARK_VERSION__ };
          return state;
        }
        case "seek":
          return localSeek(request.site, request.seconds);
        case "capture":
          return localCapture(request.site, request.videoKey, request.kind);
        case "release":
          return localRelease(request.token);
        case "asr-upload":
          return tryBrowserBilibiliAsrUpload(request.videoKey, (stage) => {
            void chrome.runtime
              .sendMessage({ type: "video-asr-upload-progress", videoKey: request.videoKey, stage })
              .catch(() => {});
          });
      }
    };
    run().then(
      (data) => reply({ ok: true, data }),
      (error) => reply({ ok: false, error: error instanceof Error ? error.message : String(error) }),
    );
    return true;
  };
  chrome.runtime.onMessage?.addListener(listener);
  return () => {
    document.removeEventListener("localmark-native-subtitles", bump);
    chrome.runtime.onMessage?.removeListener(listener);
  };
}

function friendlyRelayError(error: unknown) {
  const text = error instanceof Error ? error.message : String(error);
  if (/Receiving end does not exist|message port closed|message channel closed|Could not establish connection/i.test(text))
    return Error("无法连接视频网页，请刷新视频页后重试。");
  return error instanceof Error ? error : Error(text);
}

/** Host used by the side panel: talks to the agent in the video tab. */
export function createRemoteVideoHost(
  tabId: number,
  site: VideoTarget["site"],
  initial: { href: string; title: string },
): VideoHost {
  let info: VideoPageInfo = { href: initial.href, title: initial.title, description: "", author: "" };
  let liveTime: number | undefined;
  let lastNative = -1;
  let disposed = false;
  // A video page opened before the extension was reloaded keeps the old content script.
  let mismatch = "";
  const nativeListeners = new Set<() => void>();
  const stageListeners = new Set<(stage: string) => void>();

  async function call<T>(request: HostRequest): Promise<T> {
    let response: { ok?: boolean; data?: T; error?: string } | undefined;
    try {
      response = await chrome.tabs.sendMessage(tabId, { type: VIDEO_HOST_MESSAGE, request }, { frameId: 0 });
    } catch (error) {
      throw friendlyRelayError(error);
    }
    if (!response) throw Error("视频网页未响应，请刷新视频页后重试。");
    if (!response.ok) throw Error(response.error || "视频网页处理失败。");
    return response.data as T;
  }

  let polling = false;
  async function poll() {
    if (polling || disposed) return;
    polling = true;
    try {
      const state = await call<HostState>({ op: "state", site });
      if (disposed) return;
      mismatch = state.version === __LOCALMARK_VERSION__
        ? ""
        : `视频网页脚本 v${state.version} 与侧边栏 v${__LOCALMARK_VERSION__} 不一致，请刷新视频网页。`;
      info = { href: state.href, title: state.title, description: state.description, author: state.author };
      liveTime = state.time;
      if (lastNative >= 0 && state.nativeVersion !== lastNative) nativeListeners.forEach((listener) => listener());
      lastNative = state.nativeVersion;
    } catch {
      // Page reloading or not reachable; the panel reports errors from its own requests.
    } finally {
      polling = false;
    }
  }
  void poll();
  const timer = setInterval(() => void poll(), 300);
  const onRuntime = (message: { type?: string; stage?: string }) => {
    if (message?.type === "video-asr-upload-progress" && typeof message.stage === "string")
      stageListeners.forEach((listener) => listener(message.stage!));
  };
  chrome.runtime.onMessage.addListener(onRuntime);

  return {
    remote: true,
    send: (message) => {
      if (mismatch) return Promise.reject(Error(mismatch));
      return call({ op: "relay", message });
    },
    info: () => info,
    time: () => liveTime,
    async seekVideo(targetSite, seconds) {
      const error = await call<string>({ op: "seek", site: targetSite, seconds });
      liveTime = seconds;
      return error;
    },
    capture: (targetSite, videoKey, kind) => call<VideoCapture>({ op: "capture", site: targetSite, videoKey, kind }),
    release: (token) => call<void>({ op: "release", token }),
    async bilibiliAsrUpload(videoKey, onStage) {
      stageListeners.add(onStage);
      try {
        return await call<AsrUploadResult>({ op: "asr-upload", videoKey });
      } finally {
        stageListeners.delete(onStage);
      }
    },
    onNativeSubtitles(callback) {
      nativeListeners.add(callback);
      return () => nativeListeners.delete(callback);
    },
    dispose() {
      disposed = true;
      clearInterval(timer);
      chrome.runtime.onMessage.removeListener(onRuntime);
    },
  };
}
