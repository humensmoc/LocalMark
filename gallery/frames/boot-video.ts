import { initFrameThemeSync } from "../mock/theme-sync";
import { installChromeMock } from "../mock/chrome-bridge";
import { DEMO_VIDEO_KEY, DEMO_VIDEO_URL } from "../mock/fixtures";

initFrameThemeSync();

(globalThis as any).__LOCALMARK_GALLERY_VIDEO_TARGET__ = {
  site: "bilibili",
  key: DEMO_VIDEO_KEY,
};

installChromeMock({
  activeUrl: DEMO_VIDEO_URL,
  activeTitle: "多端知识工具如何做整体前端样式重构与设计系统落地",
  videoKey: DEMO_VIDEO_KEY,
});

// Wire up a lightweight interactive fake video timeline so VideoTranscript tracks currentTime
const videoEl = document.querySelector<HTMLVideoElement>(".bpx-player-video-wrap video");
const playBtn = document.querySelector<HTMLButtonElement>("#mock-play-btn");
const scrubber = document.querySelector<HTMLInputElement>("#mock-scrubber");
const timeLabel = document.querySelector<HTMLElement>("#mock-time-label");

let fakeTime = 28;
let playing = false;
const DURATION = 210;

if (videoEl) {
  Object.defineProperty(videoEl, "duration", { configurable: true, get: () => DURATION });
  Object.defineProperty(videoEl, "currentTime", {
    configurable: true,
    get: () => fakeTime,
    set: (v: number) => {
      fakeTime = Math.max(0, Math.min(DURATION, Number(v) || 0));
      syncVideoUi();
      videoEl.dispatchEvent(new Event("timeupdate"));
    },
  });
  Object.defineProperty(videoEl, "paused", { configurable: true, get: () => !playing });
  videoEl.play = async () => {
    playing = true;
    syncVideoUi();
    videoEl.dispatchEvent(new Event("play"));
  };
  videoEl.pause = () => {
    playing = false;
    syncVideoUi();
    videoEl.dispatchEvent(new Event("pause"));
  };
}

function fmt(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function syncVideoUi() {
  if (scrubber) scrubber.value = String(Math.floor(fakeTime));
  if (timeLabel) timeLabel.textContent = `${fmt(fakeTime)} / ${fmt(DURATION)}`;
  if (playBtn) playBtn.textContent = playing ? "暂停模拟播放" : "开始模拟播放";
}

playBtn?.addEventListener("click", () => {
  playing = !playing;
  syncVideoUi();
  videoEl?.dispatchEvent(new Event(playing ? "play" : "pause"));
});

scrubber?.addEventListener("input", () => {
  fakeTime = Number(scrubber.value) || 0;
  syncVideoUi();
  videoEl?.dispatchEvent(new Event("timeupdate"));
});

setInterval(() => {
  if (!playing) return;
  fakeTime = fakeTime >= DURATION ? 0 : fakeTime + 1;
  syncVideoUi();
  videoEl?.dispatchEvent(new Event("timeupdate"));
}, 1000);

syncVideoUi();

void import("../../src/VideoTranscript.tsx").then(({ mountVideoTranscript }) => {
  mountVideoTranscript();
});
