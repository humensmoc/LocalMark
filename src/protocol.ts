import type { ArticleSnapshot, MarkAnchor, Color, Entry, Library, PageTool, VideoCueRef, VideoMark } from "./model";
import type { CaptureRect } from "./video-capture";
import type { BulkAction, TaxonomyAction } from "./taxonomy";
export type Mutation = {
  id?: string;
  expectedUpdatedAt?: string;
  expectedMark?: string;
  text: string;
  note: string;
  color: Color;
  anchor: MarkAnchor;
};
export type VideoMutation = {
  id?: string;
  expectedUpdatedAt?: string;
  expectedMark?: string;
  kind: VideoMark["kind"];
  time: number;
  trackId?: string;
  from?: VideoCueRef;
  to?: VideoCueRef;
  text: string;
  note: string;
  color: Color;
};
export type Request =
  | { type: "page-delete"; pageId: string; expectedUpdatedAt: string }
  | { type: "video-save"; videoKey: string; url: string; title: string; favicon: string; mark: VideoMutation; captureRect?: CaptureRect }
  | { type: "video-delete"; pageId: string; id: string; expectedUpdatedAt: string; expectedMark: string }
  | { type: "page-rating"; url: string; title: string; favicon: string; rating: number | null; expectedRating: number | null }
  | { type: "taxonomy"; action: TaxonomyAction; expected: string }
  | { type: "bulk-taxonomy"; selected: Record<string, string>; action: BulkAction; expected: string }
  | { type: "resolve-taxonomy"; choice: "local" | "disk" }
  | {
      type: "page-title";
      url: string;
      title: string;
      favicon: string;
      expectedTitle: string | null;
    }
  | {
      type: "page-category";
      url: string;
      title: string;
      favicon: string;
      category: string;
      expectedCategory: string;
      categoryId?: string;
      expectedTaxonomy?: string;
    }
  | {
      type: "page-comment";
      url: string;
      title: string;
      favicon: string;
      comment: string;
      expectedComment: string;
    }
  | {
      type: "page-article";
      url: string;
      title: string;
      favicon: string;
      article: ArticleSnapshot;
    }
  | {
      type: "page-tag";
      url: string;
      title: string;
      favicon: string;
      tag: string;
      action: "add" | "remove";
      tagId?: string;
      expectedTaxonomy?: string;
    }
  | { type: "snapshot"; refresh?: boolean }
  | { type: "page-snapshot"; url: string; refresh?: boolean }
  | { type: "highlight-palette"; colors: Color[] }
  | { type: "show-page-tools"; enabled: boolean; tool?: PageTool }
  | { type: "auto-generate-markdown"; enabled: boolean }
  | { type: "cloud-mirror-local"; enabled: boolean }
  | {
      type: "save";
      url: string;
      title: string;
      favicon: string;
      mark: Mutation;
      imageSource?: string;
    }
  | { type: "save-page"; url: string; title: string; favicon: string; mark: Mutation }
  | {
      type: "delete";
      pageId: string;
      id: string;
      expectedUpdatedAt: string;
      expectedMark: string;
    }
  | { type: "resolve"; pageId: string; choice: "local" | "disk" }
  | { type: "settings" }
  | { type: "dashboard" }
  | { type: "open"; url: string }
  | { type: "directory-connected" }
  | { type: "cloud-status" }
  | { type: "cloud-login"; serverUrl: string; email: string; password: string }
  | { type: "cloud-logout" }
  | { type: "cloud-sync-now" }
  | { type: "cloud-sync-to-local" }
  | { type: "share-open"; origin: string; token: string }
  | { type: "share-get-active"; url: string }
  | { type: "share-dismiss" }
  | { type: "share-import" };
export async function request(message: Request): Promise<Library> {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok)
    throw Error(response?.error || "插件连接已断开，请刷新网页");
  return response.data;
}
export async function requestPageSave(message: Extract<Request, { type: "save-page" }>): Promise<{ entry: Entry; status: string; lastColor: Color }> {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok)
    throw Error(response?.error || "插件连接已断开，请刷新网页");
  return response.data;
}
