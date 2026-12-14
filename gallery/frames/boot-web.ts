import { initFrameThemeSync } from "../mock/theme-sync";
import { installWebFetchMock } from "../mock/web-fetch-bridge";

initFrameThemeSync();
installWebFetchMock();

const route = document.documentElement.dataset.route || "/";
if (route && route !== "/") {
  try {
    history.replaceState(null, "", route);
  } catch {
    // ignore
  }
}

void import("../../web/src/main.tsx");
