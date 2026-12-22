import { useEffect, useMemo, useRef, useState } from "react";
import type { Library, Page } from "./model";
import { request } from "./protocol";
import { videoTarget, type Transcript } from "./video-transcript";
import { videoMarksForPage } from "./video-marks";
import {
  buildVideoArticleSnapshot,
  loadVideoAiSettings,
  snapshotToCleanedMarkdown,
  type VideoArticleDraft,
} from "./video-ai";

type Props = {
  tabId: number;
  rawUrl: string;
  canonicalPageUrl: string;
  title: string;
  favicon: string;
  page?: Page;
  lib: Library;
  onLibraryUpdated: (next: Library) => void;
  tell: (msg: string) => void;
};

type PendingCleanJob = {
  jobId: string;
  serverUrl?: string;
  url: string;
  title: string;
  source: "official" | "asr";
  sourceLabel: string;
};

const cleanJobStorageKey = (videoKey: string) => `localmark.pendingCleanJob.${videoKey}`;

export function VideoWorkbench({
  tabId,
  rawUrl,
  canonicalPageUrl,
  title,
  favicon,
  page,
  onLibraryUpdated,
  tell,
}: Props) {
  const target = useMemo(() => videoTarget(rawUrl), [rawUrl]);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [subSource, setSubSource] = useState<"official" | "asr" | "none">("none");
  const [meta, setMeta] = useState<{ title: string; author: string; description: string }>({
    title: title || "",
    author: "",
    description: "",
  });
  const [draft, setDraft] = useState<VideoArticleDraft | null>(null);
  const [asrBusy, setAsrBusy] = useState(false);
  const [asrStage, setAsrStage] = useState("");
  const [cleanBusy, setCleanBusy] = useState(false);
  const [cleanStage, setCleanStage] = useState("");
  const [uploadBusy, setUploadBusy] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function pollCleanJob(videoKey: string, pending: PendingCleanJob, autoUpload: boolean) {
    setCleanBusy(true);
    setError("");
    try {
      for (let i = 0; i < 240; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        if (!alive.current) return;
        const polled = await chrome.runtime.sendMessage({
          type: "video-clean-poll",
          jobId: pending.jobId,
          videoKey,
          serverUrl: pending.serverUrl,
          url: pending.url,
          title: pending.title,
          source: pending.source,
          sourceLabel: pending.sourceLabel,
        });
        if (!polled?.ok) {
          await chrome.storage.local.remove(cleanJobStorageKey(videoKey)).catch(() => {});
          throw Error(polled?.error || "查询 DeepSeek 整理进度失败。");
        }
        if (polled.data?.stage) setCleanStage(polled.data.stage);
        if (polled.data?.status === "done" && polled.data?.draft) {
          await chrome.storage.local.remove(cleanJobStorageKey(videoKey)).catch(() => {});
          if (!alive.current) return;
          const finished = polled.data.draft as VideoArticleDraft;
          setDraft(finished);
          setCleanStage("");
          tell(`DeepSeek 整理完成（${finished.wordCount} 字），点击「整理：已整理」可全屏精读与标注。`);
          if (autoUpload) {
            await uploadDraft(finished);
          }
          return;
        }
        if (polled.data?.status === "error") {
          await chrome.storage.local.remove(cleanJobStorageKey(videoKey)).catch(() => {});
          throw Error(polled.data?.error || "服务器 DeepSeek 整理失败。");
        }
      }
      throw Error("DeepSeek 整理轮询超时，请稍后重试。");
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) setCleanBusy(false);
    }
  }

  async function refreshState() {
    if (!target) return;
    setError("");
    let live: Transcript | null = null;
    let src: "official" | "asr" | "none" = "none";
    try {
      const resp = await chrome.tabs.sendMessage(
        tabId,
        { type: "video-get-live-transcript", videoKey: target.key },
        { frameId: 0 },
      );
      if (resp?.ok) {
        if (resp.transcript?.cues?.length) {
          live = resp.transcript as Transcript;
          src = resp.source === "asr" ? "asr" : "official";
        }
        setMeta({
          title: (resp.title as string) || title || "",
          author: (resp.author as string) || "",
          description: (resp.description as string) || "",
        });
      }
    } catch {
      // Content script might still be loading; fall back to cached ASR.
    }
    if (!live) {
      try {
        const cached = await chrome.runtime.sendMessage({
          type: "video-asr-cache-get",
          videoKey: target.key,
        });
        if (cached?.ok && cached.data?.cues?.length) {
          live = cached.data as Transcript;
          src = "asr";
        }
      } catch {
        // ignore
      }
    }
    let loadedDraft: VideoArticleDraft | null = null;
    try {
      const dr = await chrome.runtime.sendMessage({
        type: "video-draft-get",
        videoKey: target.key,
      });
      if (dr?.ok && dr.data) loadedDraft = dr.data as VideoArticleDraft;
    } catch {
      // ignore
    }
    if (!alive.current) return;
    setTranscript(live);
    setSubSource(src);
    setDraft(loadedDraft);

    // Auto-resume any server-side DeepSeek clean job still running for this video
    try {
      const key = cleanJobStorageKey(target.key);
      const stored = await chrome.storage.local.get(key);
      const pending = stored[key] as PendingCleanJob | undefined;
      if (pending?.jobId && !cleanBusy && alive.current) {
        const settings = await loadVideoAiSettings();
        setCleanStage("已恢复连接服务器后台整理任务…");
        void pollCleanJob(target.key, pending, settings.autoUploadArticle);
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    void refreshState();
    const onMessage = (m: { type?: string; videoKey?: string; stage?: string }) => {
      if (m?.type === "video-workbench-changed" && target && (!m.videoKey || m.videoKey === target.key)) {
        void refreshState();
      }
      if (m?.type === "video-asr-upload-progress" && target && m.videoKey === target.key && m.stage) {
        setAsrStage(m.stage);
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, [tabId, target?.key]);

  if (!target) return null;

  const syncedArticleMarkdown = page?.article?.markdown ? snapshotToCleanedMarkdown(page.article.markdown) : "";
  const cleanedMarkdown = draft?.markdown || syncedArticleMarkdown;
  const uploaded =
    Boolean(page?.article?.savedAt) &&
    (!draft?.updatedAt || (draft.uploadedAt && draft.uploadedAt >= draft.updatedAt));

  async function startAsr() {
    if (!target || asrBusy) return;
    setAsrBusy(true);
    setError("");
    setAsrStage("正在提交服务器语音识别任务…");
    try {
      let jobId = "";
      let serverUrl: string | undefined;
      let initialStage = "";

      if (target.site === "bilibili" && typeof tabId === "number") {
        const uploaded = await chrome.tabs
          .sendMessage(tabId, { type: "video-bilibili-asr-upload", videoKey: target.key })
          .catch(() => null);
        if (uploaded && !uploaded.ok) {
          throw Error(uploaded.error || "浏览器端拉取 B 站音频失败。");
        }
        if (uploaded?.ok && uploaded.result?.jobId) {
          jobId = String(uploaded.result.jobId);
          serverUrl = uploaded.result.serverUrl;
          initialStage = uploaded.result.stage || "";
        }
      }

      if (!jobId) {
        const started = await chrome.runtime.sendMessage({
          type: "video-asr-start",
          url: rawUrl,
          videoKey: target.key,
        });
        if (!started?.ok || !started.data?.jobId) {
          throw Error(started?.error || "启动服务器语音识别失败。");
        }
        jobId = String(started.data.jobId);
        serverUrl = started.data.serverUrl;
        initialStage = started.data.stage || "";
      }

      setAsrStage(initialStage || "任务已排队，等待服务器处理…");
      for (let i = 0; i < 600; i++) {
        await new Promise((r) => setTimeout(r, 2500));
        if (!alive.current) return;
        const polled = await chrome.runtime.sendMessage({
          type: "video-asr-poll",
          jobId,
          videoKey: target.key,
          serverUrl,
        });
        if (!polled?.ok) throw Error(polled?.error || "查询语音识别进度失败。");
        if (polled.data?.stage) setAsrStage(polled.data.stage);
        if (polled.data?.status === "done" && polled.data?.transcript) {
          setTranscript(polled.data.transcript as Transcript);
          setSubSource("asr");
          setAsrStage("");
          tell(`服务器语音识别完成（共 ${polled.data.transcript.cues.length} 段）`);
          return;
        }
        if (polled.data?.status === "error") {
          throw Error(polled.data?.error || "服务器语音识别失败。");
        }
      }
      throw Error("服务器语音识别超时（超过 25 分钟）。");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) setAsrBusy(false);
    }
  }

  async function uploadDraft(targetDraft?: VideoArticleDraft) {
    if (!target || uploadBusy) return;
    const md = targetDraft?.markdown || draft?.markdown || syncedArticleMarkdown;
    if (!md) {
      setError("尚未生成整理文字版，无法上传。");
      return;
    }
    setUploadBusy(true);
    setError("");
    try {
      const marks = videoMarksForPage(page, target.key);
      const snapshot = buildVideoArticleSnapshot({
        title: meta.title || title || page?.title || "",
        url: canonicalPageUrl,
        author: meta.author,
        site: target.site,
        cleanedMarkdown: md,
        marks,
      });
      const next = await request({
        type: "page-article",
        url: canonicalPageUrl,
        title: page?.title || meta.title || title || "",
        favicon,
        article: snapshot,
      });
      onLibraryUpdated(next);
      const uploadedAt = new Date().toISOString();
      const updatedDraft: VideoArticleDraft = {
        ...(targetDraft ??
          draft ?? {
            videoKey: target.key,
            url: canonicalPageUrl,
            title: meta.title || title || "",
            source: subSource === "asr" ? "asr" : "official",
            sourceLabel: transcript?.source || "视频字幕",
            markdown: md,
            updatedAt: uploadedAt,
            wordCount: snapshot.wordCount ?? md.length,
          }),
        uploadedAt,
      };
      await chrome.runtime.sendMessage({
        type: "video-draft-set",
        videoKey: target.key,
        draft: updatedDraft,
      });
      setDraft(updatedDraft);
      tell(`已上传视频文字版（${snapshot.wordCount ?? 0} 字）；${next.status}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) setUploadBusy(false);
    }
  }

  async function runDeepSeekClean(force = false) {
    if (!target || cleanBusy) return;
    let activeTranscript = transcript;
    if (!activeTranscript?.cues.length) {
      await refreshState();
      activeTranscript = transcript;
    }
    if (!activeTranscript?.cues.length) {
      setError("当前视频尚未获取字幕，请先点击「字幕」识别或等待官方字幕加载。");
      return;
    }
    setCleanBusy(true);
    setError("");
    setCleanStage("正在提交服务器 DeepSeek 整理任务…");
    try {
      const settings = await loadVideoAiSettings();
      const started = await chrome.runtime.sendMessage({
        type: "video-clean-start",
        videoKey: target.key,
        title: meta.title || title || "",
        author: meta.author,
        description: meta.description,
        cues: activeTranscript.cues,
        force,
      });
      if (!started?.ok || !started.data?.jobId) {
        throw Error(started?.error || "提交服务器 DeepSeek 整理任务失败。");
      }
      const pending: PendingCleanJob = {
        jobId: String(started.data.jobId),
        serverUrl: typeof started.data.serverUrl === "string" ? started.data.serverUrl : undefined,
        url: canonicalPageUrl,
        title: meta.title || title || "",
        source: subSource === "asr" ? "asr" : "official",
        sourceLabel: activeTranscript.source,
      };
      await chrome.storage.local.set({ [cleanJobStorageKey(target.key)]: pending });
      setCleanStage(started.data.stage || "服务器正在后台整理…");
      await pollCleanJob(target.key, pending, settings.autoUploadArticle);
    } catch (e) {
      if (alive.current) {
        setError(e instanceof Error ? e.message : String(e));
        setCleanBusy(false);
      }
    }
  }

  async function openFullscreenArticle() {
    if (!target) return;
    try {
      await chrome.tabs.sendMessage(
        tabId,
        { type: "video-open-article-view", videoKey: target.key, fullscreen: true },
        { frameId: 0 },
      );
    } catch {
      setError("无法打开全屏视图，请刷新视频页后重试。");
    }
  }

  const pillStyle: React.CSSProperties = {
    flex: "1 1 0",
    minWidth: 0,
    padding: "4px 6px",
    borderRadius: 999,
    border: "1px solid var(--border, #ccc)",
    fontSize: 11,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    textAlign: "center",
  };

  return (
    <div className="video-workbench" style={{ marginTop: 6 }}>
      <div
        className="video-steps"
        style={{ display: "flex", gap: 6, alignItems: "center" }}
      >
        <button
          type="button"
          style={{ ...pillStyle, opacity: transcript?.cues.length ? 1 : 0.85 }}
          disabled={asrBusy}
          title={
            transcript?.cues.length
              ? `字幕已就绪（${subSource === "official" ? "官方字幕" : "语音识别"}，共 ${transcript.cues.length} 段）`
              : "点击发起服务器语音识别生成字幕"
          }
          onClick={() => {
            if (!transcript?.cues.length) void startAsr();
            else void refreshState();
          }}
        >
          字幕：{asrBusy ? "识别中" : subSource === "official" ? "官方" : subSource === "asr" ? "已识别" : "未获取"}
        </button>

        <button
          type="button"
          style={{ ...pillStyle, opacity: cleanedMarkdown ? 1 : transcript?.cues.length ? 0.9 : 0.6 }}
          disabled={cleanBusy || asrBusy || (!transcript?.cues.length && !cleanedMarkdown)}
          title={
            cleanedMarkdown
              ? "点击全屏查看与标注整理文字版（按住 Shift 点击可重新整理）"
              : "点击提交服务器后台用 DeepSeek 整理文字版（切网页或关侧栏不会中断）"
          }
          onClick={(e) => {
            if (cleanedMarkdown && !e.shiftKey) void openFullscreenArticle();
            else void runDeepSeekClean(Boolean(cleanedMarkdown));
          }}
        >
          整理：{cleanBusy ? "整理中" : cleanedMarkdown ? "已整理" : "未整理"}
        </button>

        <button
          type="button"
          style={{ ...pillStyle, opacity: uploaded ? 1 : cleanedMarkdown ? 0.9 : 0.6 }}
          disabled={uploadBusy || cleanBusy || !cleanedMarkdown}
          title={
            uploaded
              ? "已同步到云端，点击可更新最新标注"
              : cleanedMarkdown
                ? "点击上传文字版与标注到云端"
                : "请先完成 DeepSeek 整理"
          }
          onClick={() => void uploadDraft()}
        >
          云端：{uploadBusy ? "上传中" : uploaded ? "已同步" : cleanedMarkdown ? "待上传" : "未上传"}
        </button>
      </div>

      {cleanBusy && (
        <p style={{ margin: "6px 0 0", fontSize: 11, opacity: 0.85 }} role="status">
          {cleanStage || "服务器正在后台整理…"}（切网页或关闭侧边栏都不会中断）
        </p>
      )}
      {!cleanBusy && asrStage && (
        <p style={{ margin: "6px 0 0", fontSize: 11, opacity: 0.85 }} role="status">
          {asrStage}
        </p>
      )}
      {error && (
        <p style={{ margin: "6px 0 0", fontSize: 11, color: "#d93025" }} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
