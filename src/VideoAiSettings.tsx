import { useEffect, useState } from "react";
import {
  DEFAULT_VIDEO_AI_SETTINGS,
  loadVideoAiSettings,
  saveVideoAiSettings,
  type VideoAiSettings,
} from "./video-ai";

export function VideoAiSettingsPanel() {
  const [form, setForm] = useState<VideoAiSettings>(DEFAULT_VIDEO_AI_SETTINGS);
  const [showKey, setShowKey] = useState(false);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    void loadVideoAiSettings()
      .then((loaded) => {
        setForm(loaded);
        setReady(true);
      })
      .catch(() => {
        setError("视频整理与识别设置读取失败，请刷新设置页重试。");
        setReady(true);
      });
  }, []);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setStatus("");
    if (form.deepseekBaseUrl && !/^https?:\/\//.test(form.deepseekBaseUrl.trim())) {
      setError("DeepSeek API 地址必须以 http:// 或 https:// 开头。");
      return;
    }
    if (form.asrServerUrl && !/^https?:\/\//.test(form.asrServerUrl.trim())) {
      setError("语音识别服务地址必须以 http:// 或 https:// 开头，或留空以复用云端同步服务器。");
      return;
    }
    setSaving(true);
    try {
      const saved = await saveVideoAiSettings(form);
      setForm(saved);
      setStatus("已保存。可在视频页侧边栏直接整理文字版或发起语音识别。");
    } catch {
      setError("设置保存失败，请重试。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section>
      <h2>视频文字版整理与语音识别</h2>
      <p>
        使用 DeepSeek 将视频原始字幕整理为按自然段（20–35 秒）带真实时间戳的文字版；无官方字幕时可调用
        LocalMark 服务器的 SenseVoice 语音识别接口生成字幕。DeepSeek API Key 留空时默认使用服务器配置，无需在前端重复填写。
      </p>
      <form onSubmit={(event) => void save(event)} noValidate>
        <div className="transcript-setting">
          <label htmlFor="deepseek-api-key">DeepSeek API Key（可选，留空用服务器默认）</label>
          <input
            id="deepseek-api-key"
            type={showKey ? "text" : "password"}
            placeholder="留空默认使用服务端 Key（如需覆盖可填 sk-...）"
            value={form.deepseekApiKey}
            disabled={!ready || saving}
            onChange={(e) => {
              setForm((prev) => ({ ...prev, deepseekApiKey: e.target.value }));
              setError("");
              setStatus("");
            }}
          />
          <button
            type="button"
            disabled={!ready || saving}
            onClick={() => setShowKey((v) => !v)}
          >
            {showKey ? "隐藏" : "显示"}
          </button>
        </div>

        <div className="transcript-setting" style={{ marginTop: 8 }}>
          <label htmlFor="deepseek-model">DeepSeek 模型</label>
          <input
            id="deepseek-model"
            type="text"
            value={form.deepseekModel}
            disabled={!ready || saving}
            onChange={(e) => {
              setForm((prev) => ({ ...prev, deepseekModel: e.target.value }));
              setError("");
              setStatus("");
            }}
          />
        </div>

        <div className="transcript-setting" style={{ marginTop: 8 }}>
          <label htmlFor="deepseek-base-url">DeepSeek API 地址</label>
          <input
            id="deepseek-base-url"
            type="url"
            value={form.deepseekBaseUrl}
            disabled={!ready || saving}
            onChange={(e) => {
              setForm((prev) => ({ ...prev, deepseekBaseUrl: e.target.value }));
              setError("");
              setStatus("");
            }}
          />
        </div>

        <div className="transcript-setting" style={{ marginTop: 8 }}>
          <label htmlFor="asr-server-url">语音识别服务地址（可选）</label>
          <input
            id="asr-server-url"
            type="url"
            placeholder="留空则默认复用已登录的 LocalMark 云端服务器"
            value={form.asrServerUrl}
            disabled={!ready || saving}
            onChange={(e) => {
              setForm((prev) => ({ ...prev, asrServerUrl: e.target.value }));
              setError("");
              setStatus("");
            }}
          />
        </div>

        <div className="markdown-setting" style={{ marginTop: 8 }}>
          <label>
            <input
              type="checkbox"
              checked={form.autoUploadArticle}
              disabled={!ready || saving}
              onChange={(e) => {
                setForm((prev) => ({ ...prev, autoUploadArticle: e.target.checked }));
                setError("");
                setStatus("");
              }}
            />
            <span>整理完成后自动上传同步到云端（关闭则先在插件内预览，满意后手动点上传）</span>
          </label>
        </div>

        <div style={{ marginTop: 10 }}>
          <button type="submit" disabled={!ready || saving}>
            {saving ? "保存中…" : "保存视频整理设置"}
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        {status && <p role="status">{status}</p>}
      </form>
    </section>
  );
}
