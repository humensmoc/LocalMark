import { initFrameThemeSync } from "../mock/theme-sync";
import { installChromeMock } from "../mock/chrome-bridge";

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
  installChromeMock();
  void import("../../src/sidepanel.tsx");
} else if (page === "dashboard") {
  installChromeMock();
  void import("../../src/dashboard.tsx");
} else if (page === "settings") {
  installChromeMock();
  void import("../../src/settings.tsx");
}
