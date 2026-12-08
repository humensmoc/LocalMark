import type { BilibiliAudioInfo } from "./video-transcript";

const CHUNK_SIZE = 512 * 1024; // 512 KiB — safely under default nginx 1 MiB limit

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(i + step, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

async function downloadAudioStream(
  urls: string[],
  onProgress: (loaded: number, total: number) => void,
): Promise<Uint8Array> {
  let lastErr: unknown = null;
  for (let idx = 0; idx < urls.length; idx++) {
    try {
      const resp = await fetch(urls[idx], {
        credentials: "omit",
        referrerPolicy: "strict-origin-when-cross-origin",
      });
      if (!resp.ok) {
        throw Error(`HTTP ${resp.status}`);
      }
      const total = Number(resp.headers.get("content-length") || 0);
      if (!resp.body) {
        const buf = new Uint8Array(await resp.arrayBuffer());
        if (buf.byteLength < 1024) throw Error("音频数据过短");
        onProgress(buf.byteLength, buf.byteLength);
        return buf;
      }
      const reader = resp.body.getReader();
      const parts: Uint8Array[] = [];
      let loaded = 0;
      let lastReport = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          parts.push(value);
          loaded += value.byteLength;
          const now = Date.now();
          if (now - lastReport >= 250) {
            lastReport = now;
            onProgress(loaded, total);
          }
        }
      }
      if (loaded < 1024) throw Error("音频数据过短");
      onProgress(loaded, total || loaded);
      const merged = new Uint8Array(loaded);
      let offset = 0;
      for (const part of parts) {
        merged.set(part, offset);
        offset += part.byteLength;
      }
      return merged;
    } catch (e) {
      lastErr = e;
    }
  }
  throw Error(
    `浏览器拉取 B 站音频流失败：${lastErr instanceof Error ? lastErr.message : String(lastErr)}`,
  );
}

export type BrowserAsrUploadResult = {
  jobId: string;
  serverUrl?: string;
  stage?: string;
};

/**
 * For paywalled/upower Bilibili videos (or when forceBrowser=true), downloads
 * the authenticated DASH audio inside the user's browser tab and uploads it
 * in 512 KiB chunks to the LocalMark ASR server. Returns null if server-side
 * direct download should be used instead.
 */
export async function tryBrowserBilibiliAsrUpload(
  videoKey: string,
  onStage: (stage: string) => void,
  forceBrowser = false,
): Promise<BrowserAsrUploadResult | null> {
  onStage("正在检测 B 站视频音频流权限…");
  const infoReply = await chrome.runtime.sendMessage({
    type: "video-bilibili-audio-info",
    videoKey,
  });
  if (!infoReply?.ok || !infoReply.data) {
    if (forceBrowser) {
      throw Error(infoReply?.error || "无法获取浏览器音频流信息。");
    }
    return null;
  }
  const info = infoReply.data as BilibiliAudioInfo;
  if (!info.isPaywalled && !forceBrowser) {
    return null;
  }
  if (!info.urls.length) {
    throw Error(
      "检测到这是 B 站充电/付费视频，但当前页面尚未捕获到完整音频流。请确认已登录且拥有观看权限，刷新视频页并点击播放后再试。",
    );
  }

  onStage("正在从浏览器拉取完整音频流…");
  const audioBytes = await downloadAudioStream(info.urls, (loaded, total) => {
    const mb = (loaded / (1024 * 1024)).toFixed(1);
    if (total > 0) {
      const pct = Math.min(99, Math.round((loaded * 100) / total));
      const totalMb = (total / (1024 * 1024)).toFixed(1);
      onStage(`正在从浏览器拉取完整音频…（${pct}%，${mb} / ${totalMb} MB）`);
    } else {
      onStage(`正在从浏览器拉取完整音频…（已下载 ${mb} MB）`);
    }
  });

  const totalChunks = Math.ceil(audioBytes.byteLength / CHUNK_SIZE);
  const ext = info.mimeType.includes("webm") ? "audio.webm" : "audio.m4s";
  onStage(`音频拉取完成（${(audioBytes.byteLength / (1024 * 1024)).toFixed(1)} MB），正在初始化上传…`);

  const initReply = await chrome.runtime.sendMessage({
    type: "video-asr-upload-init",
    videoKey,
    totalChunks,
    filename: ext,
  });
  if (!initReply?.ok || !initReply.data?.uploadId) {
    throw Error(initReply?.error || "初始化音频上传会话失败。");
  }
  const { uploadId, serverUrl } = initReply.data as {
    uploadId: string;
    serverUrl?: string;
  };

  for (let i = 0; i < totalChunks; i++) {
    const start = i * CHUNK_SIZE;
    const end = Math.min(start + CHUNK_SIZE, audioBytes.byteLength);
    const chunkBase64 = uint8ToBase64(audioBytes.subarray(start, end));
    let uploaded = false;
    let lastErr = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const resp = await chrome.runtime.sendMessage({
        type: "video-asr-upload-chunk",
        uploadId,
        index: i,
        chunkBase64,
        serverUrl,
      });
      if (resp?.ok) {
        uploaded = true;
        break;
      }
      lastErr = resp?.error || `分片 #${i + 1} 上传失败`;
    }
    if (!uploaded) {
      throw Error(`上传音频分片失败（${i + 1}/${totalChunks}）：${lastErr}`);
    }
    const pct = Math.round(((i + 1) * 100) / totalChunks);
    onStage(`正在上传完整音频到服务器…（${pct}%，${i + 1}/${totalChunks}）`);
  }

  onStage("音频上传完成，正在启动服务器语音识别…");
  const commitReply = await chrome.runtime.sendMessage({
    type: "video-asr-upload-commit",
    uploadId,
    serverUrl,
  });
  if (!commitReply?.ok || !commitReply.data?.jobId) {
    throw Error(commitReply?.error || "提交服务器语音识别任务失败。");
  }
  return {
    jobId: String(commitReply.data.jobId),
    serverUrl: commitReply.data.serverUrl || serverUrl,
    stage: commitReply.data.stage,
  };
}
