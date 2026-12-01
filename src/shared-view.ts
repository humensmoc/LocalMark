import {
  AnchorSchema,
  ColorSchema,
  DEFAULT_CATEGORY,
  MarkSchema,
  VideoMarkSchema,
  canonicalUrl,
  folderName,
  pageId,
  type Color,
  type Library,
  type Mark,
  type MarkAnchor,
  type Page,
  type VideoCueRef,
  type VideoMark,
} from "./model";
import { UNCATEGORIZED } from "./taxonomy";

export type SharedAnnotation = {
  text: string;
  note: string;
  color: string;
  anchor?: MarkAnchor;
  imageUrl?: string;
};

export type SharedVideoMark = {
  kind: string;
  time: number;
  videoKey?: string;
  trackId?: string;
  from?: VideoCueRef;
  to?: VideoCueRef;
  text: string;
  note: string;
  color: string;
  imageUrl?: string;
};

export type SharedOverlay = {
  token: string;
  origin: string;
  shareUrl: string;
  webModeUrl: string;
  ownerName: string;
  title: string;
  url: string;
  canonicalTargetUrl: string;
  comment?: string;
  annotations: SharedAnnotation[];
  videoMarks: SharedVideoMark[];
  createdAt: number;
  expiresAt: number | null;
};

export type ShareImportSummary = {
  pageId: string;
  importedAnnotations: number;
  importedVideoMarks: number;
  skippedDuplicates: number;
};

export function normalizeSharedColor(raw: string): Color {
  const parsed = ColorSchema.safeParse(raw);
  return parsed.success ? parsed.data : "yellow";
}

export function buildSharedOverlay(
  origin: string,
  token: string,
  raw: Record<string, unknown>,
): SharedOverlay {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const url = typeof raw.url === "string" ? raw.url.trim() : "";
  if (!/^https?:\/\//.test(url)) {
    throw new Error("分享快照缺少有效的原网页链接");
  }
  const shareUrl = `${cleanOrigin}/share/${encodeURIComponent(token)}`;
  const webModeUrl = `${shareUrl}?mode=web`;
  const annotations: SharedAnnotation[] = Array.isArray(raw.annotations)
    ? raw.annotations
        .filter((item): item is Record<string, unknown> => !!item && typeof item === "object")
        .map((item) => {
          const parsedAnchor = AnchorSchema.safeParse(item.anchor);
          return {
            text: typeof item.text === "string" ? item.text : "",
            note: typeof item.note === "string" ? item.note : "",
            color: typeof item.color === "string" ? item.color : "yellow",
            anchor: parsedAnchor.success ? parsedAnchor.data : undefined,
            imageUrl: typeof item.imageUrl === "string" ? item.imageUrl : undefined,
          };
        })
    : [];
  const videoMarks: SharedVideoMark[] = Array.isArray(raw.videoMarks)
    ? raw.videoMarks
        .filter((item): item is Record<string, unknown> => !!item && typeof item === "object")
        .map((item) => ({
          kind: typeof item.kind === "string" ? item.kind : "subtitle",
          time: typeof item.time === "number" && Number.isFinite(item.time) ? Math.max(0, item.time) : 0,
          videoKey: typeof item.videoKey === "string" ? item.videoKey : undefined,
          trackId: typeof item.trackId === "string" ? item.trackId : undefined,
          from: item.from && typeof item.from === "object" ? (item.from as VideoCueRef) : undefined,
          to: item.to && typeof item.to === "object" ? (item.to as VideoCueRef) : undefined,
          text: typeof item.text === "string" ? item.text : "",
          note: typeof item.note === "string" ? item.note : "",
          color: typeof item.color === "string" ? item.color : "yellow",
          imageUrl: typeof item.imageUrl === "string" ? item.imageUrl : undefined,
        }))
    : [];

  return {
    token,
    origin: cleanOrigin,
    shareUrl,
    webModeUrl,
    ownerName:
      typeof raw.ownerName === "string" && raw.ownerName.trim()
        ? raw.ownerName.trim()
        : "LocalMark 用户",
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : url,
    url,
    canonicalTargetUrl: canonicalUrl(url),
    comment: typeof raw.comment === "string" && raw.comment.trim() ? raw.comment : undefined,
    annotations,
    videoMarks,
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : Math.floor(Date.now() / 1000),
    expiresAt: typeof raw.expiresAt === "number" ? raw.expiresAt : null,
  };
}

export function matchesSharedTargetUrl(currentHref: string, overlay: SharedOverlay): boolean {
  try {
    const curCanon = canonicalUrl(currentHref);
    if (curCanon === overlay.canonicalTargetUrl) return true;
    const cur = new URL(curCanon);
    const target = new URL(overlay.canonicalTargetUrl);
    // Allow http->https upgrade, www prefix difference, or added tracking query params on redirect
    const normHost = (h: string) => h.toLowerCase().replace(/^www\./, "");
    const normPath = (p: string) => p.replace(/\/+$/, "") || "/";
    return normHost(cur.hostname) === normHost(target.hostname) && normPath(cur.pathname) === normPath(target.pathname);
  } catch {
    return false;
  }
}

export function syntheticSharedMarkId(index: number): string {
  const hex = (index + 1).toString(16).padStart(12, "0").slice(-12);
  return `00000000-0000-4000-8000-${hex}`;
}

export function buildSharedMarks(overlay: SharedOverlay): Mark[] {
  const iso = new Date((overlay.createdAt || Math.floor(Date.now() / 1000)) * 1000).toISOString();
  const marks: Mark[] = [];
  overlay.annotations.forEach((ann, index) => {
    if (!ann.anchor) return;
    const text = ann.text.trim() || ann.anchor.exact;
    if (!text) return;
    const parsed = MarkSchema.safeParse({
      id: syntheticSharedMarkId(index),
      text,
      note: ann.note,
      tags: [],
      color: normalizeSharedColor(ann.color),
      anchor: ann.anchor,
      createdAt: iso,
      updatedAt: iso,
    });
    if (parsed.success) {
      marks.push(parsed.data);
    }
  });
  return marks;
}

function annotationFingerprint(text: string, note: string, anchor: MarkAnchor): string {
  if (anchor.kind === "element") {
    return `el|${anchor.tag}|${anchor.path}|${text}|${note}`;
  }
  return `txt|${anchor.start}|${anchor.end}|${anchor.exact}|${text}|${note}`;
}

function videoMarkFingerprint(kind: string, time: number, text: string, note: string): string {
  return `vm|${kind}|${Math.round(time * 10)}|${text}|${note}`;
}

export async function mergeSharedOverlayIntoLibrary(
  lib: Library,
  overlay: SharedOverlay,
  options?: {
    now?: string;
    createId?: () => string;
    imagePathsByUrl?: ReadonlyMap<string, { id: string; path: string }>;
  },
): Promise<ShareImportSummary> {
  const now = options?.now ?? new Date().toISOString();
  const createId = options?.createId ?? (() => crypto.randomUUID());
  const url = canonicalUrl(overlay.url);
  const id = await pageId(url);

  let entry = lib.entries[id];
  if (!entry) {
    const title = (overlay.title || new URL(url).hostname).slice(0, 1000);
    const page: Page = {
      schemaVersion: 2,
      id,
      url,
      originalUrl: overlay.url,
      title,
      favicon: "",
      folderName: folderName(title, id),
      createdAt: now,
      updatedAt: now,
      annotations: [],
      tags: [],
      category: DEFAULT_CATEGORY,
      categoryId: UNCATEGORIZED,
      tagIds: [],
    };
    entry = lib.entries[id] = {
      page,
      baseJson: null,
      baseMd: null,
      dirty: true,
      mdDirty: true,
    };
  }

  const existingAnnKeys = new Set(
    entry.page.annotations.map((m) => annotationFingerprint(m.text, m.note, m.anchor)),
  );
  const existingVmKeys = new Set(
    (entry.page.videoMarks ?? []).map((vm) =>
      videoMarkFingerprint(vm.kind, vm.time, vm.text, vm.note),
    ),
  );

  let importedAnnotations = 0;
  let importedVideoMarks = 0;
  let skippedDuplicates = 0;

  for (const ann of overlay.annotations) {
    if (!ann.anchor) continue;
    const text = ann.text.trim() || ann.anchor.exact;
    if (!text) continue;
    const fp = annotationFingerprint(text, ann.note, ann.anchor);
    if (existingAnnKeys.has(fp)) {
      skippedDuplicates += 1;
      continue;
    }
    const imgInfo = ann.imageUrl ? options?.imagePathsByUrl?.get(ann.imageUrl) : undefined;
    const canAttachImg = ann.anchor.kind === "element" && ann.anchor.tag === "img" && imgInfo;
    const parsed = MarkSchema.safeParse({
      id: canAttachImg ? imgInfo.id : createId(),
      text,
      note: ann.note,
      tags: [],
      color: normalizeSharedColor(ann.color),
      anchor: ann.anchor,
      imagePath: canAttachImg ? imgInfo.path : undefined,
      createdAt: now,
      updatedAt: now,
    });
    if (parsed.success) {
      entry.page.annotations.push(parsed.data);
      existingAnnKeys.add(fp);
      importedAnnotations += 1;
      if (parsed.data.anchor.kind === "element" && entry.page.schemaVersion < 3) {
        entry.page.schemaVersion = 3;
      }
    }
  }

  for (const vm of overlay.videoMarks) {
    const fp = videoMarkFingerprint(vm.kind, vm.time, vm.text, vm.note);
    if (existingVmKeys.has(fp)) {
      skippedDuplicates += 1;
      continue;
    }
    const imgInfo = vm.imageUrl ? options?.imagePathsByUrl?.get(vm.imageUrl) : undefined;
    const candidate = {
      id: vm.kind === "screenshot" && imgInfo ? imgInfo.id : createId(),
      kind: vm.kind,
      videoKey: vm.videoKey || url,
      time: vm.time,
      trackId: vm.trackId,
      from: vm.from,
      to: vm.to,
      text: vm.text,
      note: vm.note,
      color: normalizeSharedColor(vm.color),
      imagePath: vm.kind === "screenshot" && imgInfo ? imgInfo.path : undefined,
      createdAt: now,
      updatedAt: now,
    };
    const parsed = VideoMarkSchema.safeParse(candidate);
    if (parsed.success) {
      entry.page.videoMarks = entry.page.videoMarks ?? [];
      entry.page.videoMarks.push(parsed.data);
      existingVmKeys.add(fp);
      importedVideoMarks += 1;
      const needsV5 = parsed.data.kind === "comment" || !parsed.data.text;
      if (needsV5) entry.page.schemaVersion = 5;
      else if (entry.page.schemaVersion < 4) entry.page.schemaVersion = 4;
    }
  }

  if (overlay.comment && !entry.page.comment?.trim()) {
    entry.page.comment = overlay.comment;
  }

  entry.page.updatedAt = now;
  entry.dirty = true;
  entry.mdDirty = true;

  return {
    pageId: id,
    importedAnnotations,
    importedVideoMarks,
    skippedDuplicates,
  };
}
