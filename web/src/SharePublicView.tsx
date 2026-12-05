import React, { useEffect, useState } from "react";
import { colorInfo, type Color } from "../../src/model";
import { webApi, type PublicShareSnapshot } from "./api";

function formatHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function formatDate(ts: number): string {
  const d = new Date(ts * 1000);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" });
}

function formatTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function safeColorHex(raw: string): string {
  try {
    return colorInfo(raw as Color).hex;
  } catch {
    return "#ffe68b";
  }
}

export function SharePublicView({ token }: { token: string }) {
  const [snap, setSnap] = useState<PublicShareSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const shareMode = new URLSearchParams(window.location.search).get("mode") === "web" ? "web" : "auto";

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void webApi
      .getPublicShare(token)
      .then((data) => {
        if (active) setSnap(data);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : "分享链接不存在或已失效");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  function downloadSnapshotJson() {
    if (!snap) return;
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(snap.title || "localmark-share").replace(/[\\/:*?"<>|]/g, "_").slice(0, 60)}.share.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div
      className="shell detail-view"
      data-localmark-share-token={token}
      data-localmark-share-mode={shareMode}
    >
      <header className="topbar">
        <div className="brand-inline">
          <strong>LocalMark 分享</strong>
          {snap && <span className="muted small">由 {snap.ownerName} 分享</span>}
        </div>
        {snap && (
          <button className="btn ghost" onClick={downloadSnapshotJson}>
            导出快照 JSON
          </button>
        )}
      </header>

      <main className="content">
        {loading && <p className="muted">正在加载分享内容...</p>}
        {!loading && error && (
          <div className="reader">
            <h1 className="reader-title">链接已失效或不存在</h1>
            <p className="muted">{error}</p>
          </div>
        )}
        {snap && (
          <article className="reader">
            <h1 className="reader-title">{snap.title}</h1>
            <div className="reader-meta">
              <a href={snap.url} target="_blank" rel="noopener noreferrer" className="origin-link">
                {formatHost(snap.url)}
              </a>
              <span className="muted">分享于 {formatDate(snap.createdAt)}</span>
            </div>

            {snap.comment && (
              <section className="comment-box">
                <h2>网页评论</h2>
                <p className="prewrap">{snap.comment}</p>
              </section>
            )}

            {snap.annotations.length > 0 && (
              <section className="marks-section">
                <h2>精选高亮与批注（{snap.annotations.length}）</h2>
                {snap.annotations.map((m, idx) => (
                  <div
                    className="mark-card"
                    key={idx}
                    style={{ ["--mark-color" as string]: safeColorHex(m.color) }}
                  >
                    {m.imageUrl && (
                      <img
                        className="mark-img"
                        src={m.imageUrl}
                        alt={m.text}
                        loading="lazy"
                        onClick={() => setLightboxSrc(m.imageUrl!)}
                      />
                    )}
                    <blockquote className="mark-quote prewrap">{m.text}</blockquote>
                    {m.note && <p className="mark-note prewrap">{m.note}</p>}
                  </div>
                ))}
              </section>
            )}

            {snap.videoMarks.length > 0 && (
              <section className="marks-section">
                <h2>视频标注（{snap.videoMarks.length}）</h2>
                {snap.videoMarks.map((vm, idx) => (
                  <div
                    className="mark-card"
                    key={idx}
                    style={{ ["--mark-color" as string]: safeColorHex(vm.color) }}
                  >
                    <div className="video-meta">
                      <span className="pill">{formatTime(vm.time)}</span>
                      <span className="muted">{vm.kind}</span>
                    </div>
                    {vm.imageUrl && (
                      <img
                        className="mark-img"
                        src={vm.imageUrl}
                        alt="视频截图"
                        loading="lazy"
                        onClick={() => setLightboxSrc(vm.imageUrl!)}
                      />
                    )}
                    {vm.text && <blockquote className="mark-quote prewrap">{vm.text}</blockquote>}
                    {vm.note && <p className="mark-note prewrap">{vm.note}</p>}
                  </div>
                ))}
              </section>
            )}
          </article>
        )}
      </main>

      {lightboxSrc && (
        <div className="lightbox" onClick={() => setLightboxSrc(null)} role="dialog" aria-label="图片预览">
          <img src={lightboxSrc} alt="放大预览" />
        </div>
      )}
    </div>
  );
}
