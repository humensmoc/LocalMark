import { inferPageSourceType, sourceTypeLabel, type Page, type SourceType } from "./model";

export type MediaBadgeKind = "web" | "video" | "podcast" | "ai_doc" | "hand_doc";

export type MediaBadgePageInput = {
  url?: string;
  sourceType?: SourceType;
  docOrigin?: Page["docOrigin"];
};

export function resolveMediaBadgeKind(page: MediaBadgePageInput): MediaBadgeKind {
  const st = inferPageSourceType({ ...page, url: page.url ?? "" });
  if (st === "video_transcript") return "video";
  if (st === "podcast_transcript") return "podcast";
  if (st === "markdown_doc") return page.docOrigin === "handwritten" ? "hand_doc" : "ai_doc";
  return "web";
}

function MediaIconSvg({ kind }: { kind: MediaBadgeKind }) {
  switch (kind) {
    case "video":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M5 4h14a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3Zm5 4.7v6.6a.7.7 0 0 0 1.05.6l5.6-3.3a.7.7 0 0 0 0-1.2l-5.6-3.3A.7.7 0 0 0 10 8.7Z" />
        </svg>
      );
    case "podcast":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 3a3.25 3.25 0 0 1 3.25 3.25v5a3.25 3.25 0 1 1-6.5 0v-5A3.25 3.25 0 0 1 12 3Zm-6 8.25a1 1 0 0 1 1 1 5 5 0 1 0 10 0 1 1 0 1 1 2 0 7 7 0 0 1-6 6.93V21h2.5a1 1 0 1 1 0 2h-7a1 1 0 1 1 0-2H11v-1.82a7 7 0 0 1-6-6.93 1 1 0 0 1 1-1Z" />
        </svg>
      );
    case "ai_doc":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 2.5l2.1 5.4 5.4 2.1-5.4 2.1L12 17.5l-2.1-5.4L4.5 10l5.4-2.1L12 2.5Zm6.8 12.2 1.1 2.7 2.7 1.1-2.7 1.1-1.1 2.7-1.1-2.7-2.7-1.1 2.7-1.1 1.1-2.7Z" />
        </svg>
      );
    case "hand_doc":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M15.86 3.55a2.6 2.6 0 0 1 3.68 0l.91.91a2.6 2.6 0 0 1 0 3.68L9.6 18.99a2 2 0 0 1-.86.5l-4.2 1.2a.8.8 0 0 1-.99-.99l1.2-4.2a2 2 0 0 1 .5-.86L15.86 3.55Zm-1.5 3.62 2.47 2.47 1.2-1.2-2.47-2.47-1.2 1.2Z" />
        </svg>
      );
    case "web":
    default:
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm6.93 6h-3.17a15.3 15.3 0 0 0-1.38-3.56A8.03 8.03 0 0 1 18.93 8ZM12 4.04c.83 1.2 1.48 2.53 1.91 3.96h-3.82c.43-1.43 1.08-2.76 1.91-3.96ZM4.26 14a8.1 8.1 0 0 1 0-4h3.38a16.5 16.5 0 0 0-.14 2c0 .68.05 1.35.14 2H4.26Zm.81 2h3.17c.33 1.25.8 2.45 1.38 3.56A8.03 8.03 0 0 1 5.07 16Zm3.17-8H5.07a8.03 8.03 0 0 1 4.55-3.56C9.04 5.55 8.57 6.75 8.24 8ZM12 19.96c-.83-1.2-1.48-2.53-1.91-3.96h3.82c-.43 1.43-1.08 2.76-1.91 3.96ZM14.34 14H9.66a14.7 14.7 0 0 1-.16-2c0-.68.06-1.35.16-2h4.68c.1.65.16 1.32.16 2 0 .68-.06 1.35-.16 2Zm.04 5.56c.58-1.11 1.05-2.31 1.38-3.56h3.17a8.03 8.03 0 0 1-4.55 3.56ZM16.36 14c.09-.65.14-1.32.14-2 0-.68-.05-1.35-.14-2h3.38a8.1 8.1 0 0 1 0 4h-3.38Z" />
        </svg>
      );
  }
}

export function MediaBadge({
  page,
  className = "",
}: {
  page: MediaBadgePageInput;
  className?: string;
}) {
  const normalized = { ...page, url: page.url ?? "" };
  const kind = resolveMediaBadgeKind(normalized);
  const label = sourceTypeLabel(normalized);
  return (
    <span
      className={`lm-media-badge lm-media-${kind}${className ? ` ${className}` : ""}`}
      title={`媒介类型：${label}`}
      aria-label={label}
      data-media-kind={kind}
    >
      <span className="lm-media-badge-icon">
        <MediaIconSvg kind={kind} />
      </span>
      <span className="lm-media-badge-text">{label}</span>
    </span>
  );
}
