import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { THEME_SCHEMES } from "./themes";
import "./gallery.css";

declare const __LOCALMARK_VERSION__: string;

interface SurfaceSpec {
  id: string;
  name: string;
  group: "ext" | "web";
  desc: string;
  src: string;
  naturalWidth: number;
  naturalHeight: number;
  focusMaxWidth?: number;
}

const SURFACES: SurfaceSpec[] = [
  {
    id: "sidepanel",
    name: "扩展 · 侧边栏",
    group: "ext",
    desc: "380px 窄栏 · 当前页 / 最近 / 标签 / 视频工作台",
    src: "./frames/sidepanel.html",
    naturalWidth: 390,
    naturalHeight: 720,
    focusMaxWidth: 420,
  },
  {
    id: "video",
    name: "扩展 · 视频字幕悬浮窗",
    group: "ext",
    desc: "B 站模拟播放器 + 右侧字幕/整理稿 + 全屏阅读",
    src: "./frames/video.html",
    naturalWidth: 1120,
    naturalHeight: 740,
  },
  {
    id: "content",
    name: "扩展 · 网页划词浮层",
    group: "ext",
    desc: "模拟网页正文 + 真实划词标注浮层 + 右侧工具条",
    src: "./frames/content.html",
    naturalWidth: 960,
    naturalHeight: 720,
  },
  {
    id: "dashboard",
    name: "扩展 · 仪表盘",
    group: "ext",
    desc: "全部网页 / 目录树图 / 高亮卡片流 / 右侧详情",
    src: "./frames/dashboard.html",
    naturalWidth: 1320,
    naturalHeight: 820,
  },
  {
    id: "settings",
    name: "扩展 · 设置页",
    group: "ext",
    desc: "高亮配色 / 云同步 / 视频 AI / 快捷键",
    src: "./frames/settings.html",
    naturalWidth: 1040,
    naturalHeight: 780,
  },
  {
    id: "web-list",
    name: "网页端 · 主列表 & 悬浮球",
    group: "web",
    desc: "卡片流 / 右下角 FAB 筛选 / 详情与分享管理",
    src: "./frames/web-list.html",
    naturalWidth: 1280,
    naturalHeight: 820,
  },
  {
    id: "web-reader",
    name: "网页端 · 全文阅读器",
    group: "web",
    desc: "Markdown 全文 / 左侧进度条 / 内联批注 / AI 问答",
    src: "./frames/web-reader.html",
    naturalWidth: 1320,
    naturalHeight: 820,
  },
  {
    id: "web-share",
    name: "网页端 · 公开分享页",
    group: "web",
    desc: "只读分享视图（/s/:token）",
    src: "./frames/web-share.html",
    naturalWidth: 1040,
    naturalHeight: 760,
  },
];

function ScaledFrameCard({
  surface,
  schemeId,
  mode,
  css,
  reloadKey,
  onFocus,
}: {
  surface: SurfaceSpec;
  schemeId: string;
  mode: "dark" | "light";
  css: string;
  reloadKey: number;
  onFocus: (id: string) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [boxWidth, setBoxWidth] = useState(560);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setBoxWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pushTheme = useCallback(() => {
    iframeRef.current?.contentWindow?.postMessage(
      { type: "gallery-theme", scheme: schemeId, mode, css },
      "*",
    );
  }, [schemeId, mode, css]);

  useEffect(() => {
    pushTheme();
  }, [pushTheme]);

  const isNarrow = surface.naturalWidth <= 440;
  const scale = isNarrow ? 1 : Math.min(1, boxWidth / surface.naturalWidth);
  const frameHeight = isNarrow ? 560 : Math.min(560, Math.round(surface.naturalHeight * scale));

  return (
    <div className={`frame-card ${isNarrow ? "narrow-card" : ""}`}>
      <div className="frame-card-header">
        <div className="frame-card-title">
          <span className={`frame-tag ${surface.group}`}>
            {surface.group === "ext" ? "扩展" : "网页"}
          </span>
          <span className="name">{surface.name}</span>
          <span className="desc">{surface.desc}</span>
        </div>
        <button
          type="button"
          className="gallery-action-btn"
          onClick={() => onFocus(surface.id)}
        >
          1:1 交互
        </button>
      </div>
      <div
        ref={wrapRef}
        className={`frame-viewport ${isNarrow ? "" : "scaled"}`}
        style={{ height: `${frameHeight}px` }}
      >
        <iframe
          key={`${surface.id}-${reloadKey}`}
          ref={iframeRef}
          title={surface.name}
          src={`${surface.src}?scheme=${encodeURIComponent(schemeId)}&mode=${mode}`}
          onLoad={pushTheme}
          style={
            isNarrow
              ? { width: `${surface.naturalWidth}px`, height: "100%" }
              : {
                  width: `${surface.naturalWidth}px`,
                  height: `${Math.round(frameHeight / scale)}px`,
                  transform: `scale(${scale})`,
                }
          }
        />
      </div>
    </div>
  );
}

function GalleryApp() {
  const [viewMode, setViewMode] = useState<"overview" | "focus">("overview");
  const [groupFilter, setGroupFilter] = useState<"all" | "ext" | "web">("all");
  const [activeSurfaceId, setActiveSurfaceId] = useState<string>("sidepanel");
  const [schemeId, setSchemeId] = useState<string>("original");
  const [mode, setMode] = useState<"dark" | "light">("dark");
  const [reloadKey, setReloadKey] = useState(0);
  const focusIframeRef = useRef<HTMLIFrameElement>(null);

  const activeScheme = useMemo(
    () => THEME_SCHEMES.find((s) => s.id === schemeId) || THEME_SCHEMES[0],
    [schemeId],
  );

  const visibleSurfaces = useMemo(
    () =>
      groupFilter === "all"
        ? SURFACES
        : SURFACES.filter((s) => s.group === groupFilter),
    [groupFilter],
  );

  const activeSurface = useMemo(
    () => SURFACES.find((s) => s.id === activeSurfaceId) || SURFACES[0],
    [activeSurfaceId],
  );

  // Reply when any child iframe announces readiness
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "gallery-frame-ready" && event.source) {
        (event.source as Window).postMessage(
          {
            type: "gallery-theme",
            scheme: activeScheme.id,
            mode,
            css: activeScheme.css,
          },
          "*",
        );
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [activeScheme, mode]);

  useEffect(() => {
    focusIframeRef.current?.contentWindow?.postMessage(
      {
        type: "gallery-theme",
        scheme: activeScheme.id,
        mode,
        css: activeScheme.css,
      },
      "*",
    );
  }, [activeScheme, mode, activeSurfaceId, viewMode]);

  return (
    <div className="gallery-shell">
      <header className="gallery-topbar">
        <div className="gallery-brand">
          <h1>LocalMark 样式工作台</h1>
          <span className="gallery-version">v{__LOCALMARK_VERSION__}</span>
        </div>

        <div className="gallery-controls">
          <div className="pill-group" role="group" aria-label="视图模式">
            <button
              type="button"
              className={`pill-btn ${viewMode === "overview" ? "active" : ""}`}
              onClick={() => setViewMode("overview")}
            >
              总览墙
            </button>
            <button
              type="button"
              className={`pill-btn ${viewMode === "focus" ? "active" : ""}`}
              onClick={() => setViewMode("focus")}
            >
              单页 1:1 交互
            </button>
          </div>

          <div className="pill-group" role="group" aria-label="视觉方案">
            {THEME_SCHEMES.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`pill-btn ${schemeId === s.id ? "active" : ""}`}
                onClick={() => setSchemeId(s.id)}
              >
                {s.label}
              </button>
            ))}
          </div>

          <div className="pill-group" role="group" aria-label="明暗模式">
            <button
              type="button"
              className={`pill-btn ${mode === "dark" ? "active" : ""}`}
              onClick={() => setMode("dark")}
            >
              暗色
            </button>
            <button
              type="button"
              className={`pill-btn ${mode === "light" ? "active" : ""}`}
              onClick={() => setMode("light")}
            >
              亮色
            </button>
          </div>

          <button
            type="button"
            className="gallery-action-btn"
            onClick={() => setReloadKey((k) => k + 1)}
          >
            重置假数据
          </button>
        </div>
      </header>

      <div className="gallery-subbar">
        <div>
          <strong>{activeScheme.label}</strong>：{activeScheme.tagline}
        </div>
        {viewMode === "overview" ? (
          <div className="gallery-tabs">
            {(
              [
                ["all", `全部 (${SURFACES.length})`],
                ["ext", "扩展端 (5)"],
                ["web", "网页端 (3)"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={`surface-tab ${groupFilter === k ? "active" : ""}`}
                onClick={() => setGroupFilter(k)}
              >
                {label}
              </button>
            ))}
          </div>
        ) : (
          <div className="gallery-tabs">
            {SURFACES.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`surface-tab ${activeSurfaceId === s.id ? "active" : ""}`}
                onClick={() => setActiveSurfaceId(s.id)}
              >
                {s.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <main className={`gallery-body ${viewMode === "focus" ? "focus-mode" : ""}`}>
        {viewMode === "overview" ? (
          <div className="gallery-grid">
            {visibleSurfaces.map((surface) => (
              <ScaledFrameCard
                key={surface.id}
                surface={surface}
                schemeId={activeScheme.id}
                mode={mode}
                css={activeScheme.css}
                reloadKey={reloadKey}
                onFocus={(id) => {
                  setActiveSurfaceId(id);
                  setViewMode("focus");
                }}
              />
            ))}
          </div>
        ) : (
          <div className="focus-stage">
            <iframe
              key={`focus-${activeSurface.id}-${reloadKey}`}
              ref={focusIframeRef}
              title={activeSurface.name}
              src={`${activeSurface.src}?scheme=${encodeURIComponent(activeScheme.id)}&mode=${mode}`}
              style={{
                width: activeSurface.focusMaxWidth
                  ? `${activeSurface.focusMaxWidth}px`
                  : "100%",
              }}
              onLoad={() => {
                focusIframeRef.current?.contentWindow?.postMessage(
                  {
                    type: "gallery-theme",
                    scheme: activeScheme.id,
                    mode,
                    css: activeScheme.css,
                  },
                  "*",
                );
              }}
            />
          </div>
        )}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<GalleryApp />);
