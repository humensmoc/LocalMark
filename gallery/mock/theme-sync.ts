// Synchronizes candidate theme CSS and light/dark mode from the Gallery shell
// into both document.head and any ShadowRoot mounted inside the iframe.

const trackedRoots = new Set<ShadowRoot>();
let currentScheme = "original";
let currentMode: "dark" | "light" = "dark";
let currentCss = "";

const nativeAttachShadow = Element.prototype.attachShadow;
Element.prototype.attachShadow = function patchedAttachShadow(init: ShadowRootInit) {
  const shadow = nativeAttachShadow.call(this, init);
  trackedRoots.add(shadow);
  queueMicrotask(() => syncShadow(shadow));
  return shadow;
};

function syncShadow(shadow: ShadowRoot) {
  const host = shadow.host as HTMLElement | null;
  if (host) {
    host.dataset.scheme = currentScheme;
    if (host.id === "localmark-video-transcript") {
      host.setAttribute("data-theme", currentMode);
    }
  }
  let tag = shadow.querySelector<HTMLStyleElement>("style[data-lm-gallery-scheme]");
  if (!tag) {
    tag = document.createElement("style");
    tag.setAttribute("data-lm-gallery-scheme", "true");
    shadow.appendChild(tag);
  }
  if (tag.textContent !== currentCss) {
    tag.textContent = currentCss;
  }
}

export function applyGalleryTheme(scheme: string, mode: "dark" | "light", css: string) {
  currentScheme = scheme;
  currentMode = mode;
  currentCss = css;

  document.documentElement.dataset.scheme = scheme;
  document.documentElement.dataset.theme = mode;
  document.documentElement.classList.toggle("dark", mode === "dark");
  try {
    localStorage.setItem("localmark-web-theme", mode);
    localStorage.setItem("localmark.theme", mode);
  } catch {
    // ignore storage errors
  }

  let headStyle = document.head.querySelector<HTMLStyleElement>("style[data-lm-gallery-scheme]");
  if (!headStyle) {
    headStyle = document.createElement("style");
    headStyle.setAttribute("data-lm-gallery-scheme", "true");
    document.head.appendChild(headStyle);
  }
  if (headStyle.textContent !== css) {
    headStyle.textContent = css;
  }

  for (const shadow of trackedRoots) {
    syncShadow(shadow);
  }

  window.dispatchEvent(new CustomEvent("lm-gallery-theme-change", { detail: { scheme, mode } }));
}

export function initFrameThemeSync() {
  const params = new URLSearchParams(location.search);
  const mode = params.get("mode") === "light" ? "light" : "dark";
  const scheme = params.get("scheme") || "original";
  applyGalleryTheme(scheme, mode, "");

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.type === "gallery-theme") {
      applyGalleryTheme(
        typeof data.scheme === "string" ? data.scheme : "original",
        data.mode === "light" ? "light" : "dark",
        typeof data.css === "string" ? data.css : "",
      );
    }
  });

  // Ask parent shell for the active theme CSS immediately
  if (window.parent && window.parent !== window) {
    window.parent.postMessage({ type: "gallery-frame-ready" }, "*");
  }
}

export function getCurrentGalleryMode(): "dark" | "light" {
  return currentMode;
}
