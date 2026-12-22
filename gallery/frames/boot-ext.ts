import { initFrameThemeSync } from "../mock/theme-sync";
import { installChromeMock } from "../mock/chrome-bridge";
import { DEMO_VIDEO_KEY, DEMO_VIDEO_URL } from "../mock/fixtures";

initFrameThemeSync();

const page = document.documentElement.dataset.frame || "sidepanel";

if (page === "content") {
  installChromeMock({
    activeUrl: location.href,
    activeTitle: document.title,
    matchFirstPageToActiveUrl: true,
  });
  void import("../../src/content.tsx");
} else if (page === "sidepanel") {
  // ?video=1 opens the side panel on the demo video page (for the "视频" tab).
  installChromeMock(
    new URLSearchParams(location.search).has("video")
      ? { activeUrl: DEMO_VIDEO_URL, activeTitle: "多端知识工具如何做整体前端样式重构与设计系统落地", videoKey: DEMO_VIDEO_KEY }
      : {},
  );
  void import("../../src/sidepanel.tsx");
} else if (page === "dashboard") {
  installChromeMock();
  void import("../../src/dashboard.tsx");
} else if (page === "settings") {
  installChromeMock();
  void import("../../src/settings.tsx");
}
