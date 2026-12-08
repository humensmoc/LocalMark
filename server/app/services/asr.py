from __future__ import annotations

import gc
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable
from urllib.parse import parse_qs, urlparse, urlunparse

from app.config import Settings
from app.services.auth import ServiceError

SENSEVOICE_DIR_NAME = "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17"
VAD_FILE_NAME = "silero_vad.onnx"


MAX_UPLOAD_CHUNK_BYTES = 1024 * 1024  # 1 MiB per chunk (safe under default nginx 1m)
MAX_UPLOAD_CHUNKS = 600  # up to ~300 MiB at 512 KiB/chunk


@dataclass
class AsrUploadSession:
    upload_id: str
    user_id: str
    video_key: str
    filename: str
    total_chunks: int
    tmpdir: Path
    received: set[int] = field(default_factory=set)
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)


@dataclass
class AsrJob:
    job_id: str
    user_id: str
    url: str
    video_key: str
    status: str = "queued"  # queued | running | done | error
    stage: str = "任务已排队，等待服务器处理…"
    cues: list[dict[str, Any]] = field(default_factory=list)
    engine: str = "SenseVoice-Small (int8)"
    duration_sec: float = 0.0
    error: str = ""
    local_audio_path: Path | None = None
    local_tmpdir: Path | None = None
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "jobId": self.job_id,
            "status": self.status,
            "stage": self.stage,
            "engine": self.engine,
        }
        if self.status == "done":
            payload["cues"] = self.cues
            payload["durationSec"] = round(self.duration_sec, 2)
        if self.status == "error" and self.error:
            payload["error"] = self.error
        return payload


def _validate_video_url(url: str) -> str:
    cleaned = url.strip()
    parsed = urlparse(cleaned)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ServiceError(400, "请输入有效的 http/https 视频链接")
    host = (parsed.hostname or "").lower()
    if host in {"localhost", "127.0.0.1", "0.0.0.0", "::1"} or host.endswith(".local"):
        raise ServiceError(400, "不支持内网或本机地址")
    return cleaned


class AsrService:
    """Single-worker async ASR service using yt-dlp + ffmpeg + sherpa-onnx SenseVoice-Small (int8).

    Designed for low-RAM servers (e.g. 2C/4G): concurrency is capped at 1, and the ONNX recognizer
    is unloaded automatically after `asr_idle_unload_sec` of inactivity to reclaim ~500-700 MB RAM.
    """

    def __init__(
        self,
        settings: Settings,
        runner: Callable[[str, Callable[[str], None]], tuple[list[dict[str, Any]], float]] | None = None,
    ) -> None:
        self._settings = settings
        self._runner = runner
        self._lock = threading.Lock()
        self._jobs: dict[str, AsrJob] = {}
        self._uploads: dict[str, AsrUploadSession] = {}
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="localmark-asr")
        self._recognizer: Any = None
        self._unload_timer: threading.Timer | None = None

    def submit_job(self, user_id: str, url: str, video_key: str = "") -> dict[str, Any]:
        clean_url = _validate_video_url(url)
        clean_key = video_key.strip()
        with self._lock:
            self._prune_old_jobs_locked()
            if clean_key:
                for existing in self._jobs.values():
                    if (
                        existing.user_id == user_id
                        and existing.video_key == clean_key
                        and existing.status in {"queued", "running", "done"}
                    ):
                        return existing.to_dict()
            job_id = uuid.uuid4().hex[:16]
            job = AsrJob(job_id=job_id, user_id=user_id, url=clean_url, video_key=clean_key)
            self._jobs[job_id] = job
        self._executor.submit(self._execute_job, job_id)
        return job.to_dict()

    def get_job(self, user_id: str, job_id: str) -> dict[str, Any]:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job or job.user_id != user_id:
                raise ServiceError(404, "未找到该语音识别任务")
            return job.to_dict()

    def create_upload(
        self, user_id: str, video_key: str, total_chunks: int, filename: str = "audio.m4s"
    ) -> dict[str, Any]:
        if total_chunks < 1 or total_chunks > MAX_UPLOAD_CHUNKS:
            raise ServiceError(400, f"音频分片数量无效（需在 1–{MAX_UPLOAD_CHUNKS} 之间）")
        ext = Path(filename or "audio.m4s").suffix.lower()
        if ext not in {".m4s", ".m4a", ".mp4", ".mp3", ".webm", ".ogg", ".opus", ".wav", ".aac", ".flac"}:
            ext = ".m4s"
        safe_name = f"uploaded_audio{ext}"
        tmpdir = Path(tempfile.mkdtemp(prefix="localmark-asr-upload-"))
        upload_id = uuid.uuid4().hex[:16]
        session = AsrUploadSession(
            upload_id=upload_id,
            user_id=user_id,
            video_key=video_key.strip(),
            filename=safe_name,
            total_chunks=total_chunks,
            tmpdir=tmpdir,
        )
        with self._lock:
            self._prune_old_jobs_locked()
            self._uploads[upload_id] = session
        return {
            "uploadId": upload_id,
            "totalChunks": total_chunks,
            "maxChunkBytes": MAX_UPLOAD_CHUNK_BYTES,
        }

    def append_upload_chunk(self, user_id: str, upload_id: str, index: int, data: bytes) -> dict[str, Any]:
        if not data:
            raise ServiceError(400, "音频分片内容为空")
        if len(data) > MAX_UPLOAD_CHUNK_BYTES:
            raise ServiceError(413, f"单个音频分片超过上限（{MAX_UPLOAD_CHUNK_BYTES} 字节）")
        with self._lock:
            session = self._uploads.get(upload_id)
            if not session or session.user_id != user_id:
                raise ServiceError(404, "未找到该音频上传会话")
            if index < 0 or index >= session.total_chunks:
                raise ServiceError(400, f"分片序号越界：{index}")
            chunk_path = session.tmpdir / f"chunk_{index:06d}.part"
        chunk_path.write_bytes(data)
        with self._lock:
            session = self._uploads.get(upload_id)
            if not session or session.user_id != user_id:
                raise ServiceError(404, "音频上传会话已失效")
            session.received.add(index)
            session.updated_at = time.time()
            return {
                "uploadId": upload_id,
                "index": index,
                "receivedCount": len(session.received),
                "totalChunks": session.total_chunks,
            }

    def commit_upload(self, user_id: str, upload_id: str) -> dict[str, Any]:
        with self._lock:
            session = self._uploads.get(upload_id)
            if not session or session.user_id != user_id:
                raise ServiceError(404, "未找到该音频上传会话")
            missing = [i for i in range(session.total_chunks) if i not in session.received]
            if missing:
                raise ServiceError(400, f"音频分片不完整，缺少 {len(missing)} 片（首个缺失 #{missing[0]}）")
            self._uploads.pop(upload_id, None)

        assembled = session.tmpdir / session.filename
        try:
            with assembled.open("wb") as out_fp:
                for i in range(session.total_chunks):
                    part = session.tmpdir / f"chunk_{i:06d}.part"
                    with part.open("rb") as in_fp:
                        shutil.copyfileobj(in_fp, out_fp, length=256 * 1024)
                    part.unlink(missing_ok=True)
            if not assembled.is_file() or assembled.stat().st_size == 0:
                raise ServiceError(400, "合并后的音频文件为空")
        except Exception:
            shutil.rmtree(session.tmpdir, ignore_errors=True)
            raise

        job_id = uuid.uuid4().hex[:16]
        job = AsrJob(
            job_id=job_id,
            user_id=user_id,
            url=f"upload://{assembled}",
            video_key=session.video_key,
            stage="音频已上传至服务器，排队等待识别…",
            local_audio_path=assembled,
            local_tmpdir=session.tmpdir,
        )
        with self._lock:
            self._prune_old_jobs_locked()
            self._jobs[job_id] = job
        self._executor.submit(self._execute_job, job_id)
        return job.to_dict()

    def _prune_old_jobs_locked(self) -> None:
        cutoff = time.time() - 3600
        stale = [jid for jid, j in self._jobs.items() if j.status in {"done", "error"} and j.updated_at < cutoff]
        for jid in stale:
            self._jobs.pop(jid, None)
        stale_uploads = [uid for uid, s in self._uploads.items() if s.updated_at < cutoff]
        for uid in stale_uploads:
            s = self._uploads.pop(uid, None)
            if s:
                shutil.rmtree(s.tmpdir, ignore_errors=True)

    def _set_stage(self, job_id: str, stage: str, status: str | None = None) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return
            job.stage = stage
            if status:
                job.status = status
            job.updated_at = time.time()

    def _execute_job(self, job_id: str) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return
            job.status = "running"
            job.stage = "正在转码已上传的音频…" if job.local_audio_path else "正在准备下载纯音频…"
            job.updated_at = time.time()
            url = job.url
            local_audio_path = job.local_audio_path
            local_tmpdir = job.local_tmpdir

        try:
            if self._runner is not None:
                cues, duration = self._runner(url, lambda s: self._set_stage(job_id, s))
            elif local_audio_path is not None:
                cues, duration = self._transcribe_audio_file(
                    local_audio_path,
                    local_tmpdir or local_audio_path.parent,
                    lambda s: self._set_stage(job_id, s),
                )
            else:
                cues, duration = self._run_sensevoice_pipeline(url, lambda s: self._set_stage(job_id, s))
            if not cues:
                raise RuntimeError("语音识别未检测到有效人声字幕。")
            with self._lock:
                job = self._jobs.get(job_id)
                if job:
                    job.status = "done"
                    job.stage = f"语音识别完成，共 {len(cues)} 段"
                    job.cues = cues
                    job.duration_sec = duration
                    job.updated_at = time.time()
        except Exception as exc:
            with self._lock:
                job = self._jobs.get(job_id)
                if job:
                    job.status = "error"
                    job.stage = "语音识别失败"
                    job.error = str(exc) or "未知错误"
                    job.updated_at = time.time()
        finally:
            if local_tmpdir is not None:
                shutil.rmtree(local_tmpdir, ignore_errors=True)
            self._schedule_unload()

    def _schedule_unload(self) -> None:
        delay = max(30, int(self._settings.asr_idle_unload_sec))
        with self._lock:
            if self._unload_timer is not None:
                self._unload_timer.cancel()
            timer = threading.Timer(delay, self._unload_model_if_idle)
            timer.daemon = True
            self._unload_timer = timer
            timer.start()

    def _unload_model_if_idle(self) -> None:
        with self._lock:
            if any(j.status in {"queued", "running"} for j in self._jobs.values()):
                return
            if self._recognizer is not None:
                self._recognizer = None
                gc.collect()

    def _get_recognizer(self) -> tuple[Any, Path]:
        try:
            import sherpa_onnx  # type: ignore
        except ImportError as exc:
            raise RuntimeError("服务器未安装 sherpa-onnx，请先运行 server/scripts/setup_asr_models.sh") from exc

        model_root = self._settings.asr_model_dir
        sv_dir = model_root / SENSEVOICE_DIR_NAME
        model_path = sv_dir / "model.int8.onnx"
        tokens_path = sv_dir / "tokens.txt"
        vad_path = model_root / VAD_FILE_NAME

        if not model_path.is_file() or not tokens_path.is_file() or not vad_path.is_file():
            raise RuntimeError(
                f"服务器缺少 SenseVoice 模型文件（期望路径：{model_root}），请先运行 server/scripts/setup_asr_models.sh"
            )

        with self._lock:
            if self._unload_timer is not None:
                self._unload_timer.cancel()
                self._unload_timer = None
            if self._recognizer is None:
                self._recognizer = sherpa_onnx.OfflineRecognizer.from_sense_voice(
                    model=str(model_path),
                    tokens=str(tokens_path),
                    num_threads=max(1, int(self._settings.asr_threads)),
                    use_itn=True,
                    language="auto",
                )
            return self._recognizer, vad_path

    def _download_bilibili_audio_direct(self, url: str, tmpdir: Path, on_stage: Callable[[str], None]) -> Path | None:
        """Bypass Bilibili webpage/view 412 WAF on cloud IPs via pagelist + playurl DASH audio."""
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower()
        if not (host == "bilibili.com" or host.endswith(".bilibili.com")):
            return None
        m = re.search(r"/video/(BV[0-9A-Za-z]+|av\d+)", parsed.path, re.IGNORECASE)
        if not m:
            return None
        vid = m.group(1)
        qs = parse_qs(parsed.query)
        try:
            page_no = max(1, int((qs.get("p") or ["1"])[0]))
        except ValueError:
            page_no = 1

        headers = {
            "User-Agent": (
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            ),
            "Referer": "https://www.bilibili.com/",
        }

        def fetch_json(api_url: str) -> dict[str, Any]:
            req = urllib.request.Request(api_url, headers=headers)
            with urllib.request.urlopen(req, timeout=20) as resp:
                return json.loads(resp.read().decode("utf-8"))

        id_param = f"bvid={vid}" if vid.upper().startswith("BV") else f"aid={vid[2:]}"
        on_stage("正在通过 B 站播放器接口解析音频流…")
        pagelist = fetch_json(f"https://api.bilibili.com/x/player/pagelist?{id_param}")
        pages = pagelist.get("data") if pagelist.get("code") == 0 else None
        if not isinstance(pages, list) or not pages:
            raise RuntimeError(f"B 站 pagelist 解析失败：{pagelist.get('message') or pagelist.get('code')}")
        target_page = next((p for p in pages if int(p.get("page", 0)) == page_no), pages[0])
        cid = target_page.get("cid")
        if not cid:
            raise RuntimeError("未能获取视频 CID")

        playurl = fetch_json(
            f"https://api.bilibili.com/x/player/playurl?{id_param}&cid={cid}&fnval=16&fourk=1"
        )
        if playurl.get("code") != 0 or not isinstance(playurl.get("data"), dict):
            raise RuntimeError(f"B 站 playurl 解析失败：{playurl.get('message') or playurl.get('code')}")
        data = playurl["data"]
        dash_audios = (data.get("dash") or {}).get("audio") or []
        candidate_urls: list[str] = []
        if isinstance(dash_audios, list) and dash_audios:
            dash_audios = sorted(dash_audios, key=lambda item: int(item.get("bandwidth") or 0))
            best = dash_audios[0]
            raw_urls: list[str] = []
            for key in ("baseUrl", "base_url"):
                if best.get(key):
                    raw_urls.append(str(best[key]))
            for key in ("backupUrl", "backup_url"):
                if isinstance(best.get(key), list):
                    raw_urls.extend(str(u) for u in best[key] if u)
            # Cloud/overseas IPs often get assigned cosov/akam mirrors that return 403/567;
            # Bilibili's signed upos URLs work directly on mainland ali/cos mirrors.
            if raw_urls:
                first_parsed = urlparse(raw_urls[0])
                for mirror_host in (
                    "upos-sz-mirrorali.bilivideo.com",
                    "upos-sz-mirrorcos.bilivideo.com",
                    "upos-sz-estgcos.bilivideo.com",
                ):
                    candidate_urls.append(urlunparse(first_parsed._replace(netloc=mirror_host)))
            candidate_urls.extend(raw_urls)
        elif isinstance(data.get("durl"), list) and data["durl"]:
            first = data["durl"][0]
            timelength_ms = int(data.get("timelength") or 0)
            durl_len_ms = int(first.get("length") or 0)
            if timelength_ms > 0 and durl_len_ms > 0 and durl_len_ms < timelength_ms * 0.85:
                raise RuntimeError(
                    f"B 站匿名接口仅返回了免费试看片段（{durl_len_ms / 60000:.1f} / {timelength_ms / 60000:.1f} 分钟），"
                    "请使用已登录的浏览器端拉取完整音频后再识别。"
                )
            if first.get("url"):
                candidate_urls.append(str(first["url"]))

        # Deduplicate preserving order
        candidate_urls = list(dict.fromkeys(candidate_urls))

        if not candidate_urls:
            raise RuntimeError("B 站播放器未返回可下载的音频流地址")

        out_path = tmpdir / "audio.m4s"
        last_err: Exception | None = None
        for idx, stream_url in enumerate(candidate_urls[:5]):
            try:
                on_stage(f"正在下载 B 站纯音频流（线路 {idx + 1}）…")
                req = urllib.request.Request(stream_url, headers=headers)
                with urllib.request.urlopen(req, timeout=180) as resp, open(out_path, "wb") as fp:
                    shutil.copyfileobj(resp, fp, length=256 * 1024)
                if out_path.is_file() and out_path.stat().st_size > 1024:
                    return out_path
            except Exception as exc:
                last_err = exc
                continue
        raise RuntimeError(f"B 站音频流下载失败：{last_err}")

    def transcribe_url(
        self, url: str, on_stage: Callable[[str], None]
    ) -> tuple[list[dict[str, Any]], float]:
        if self._runner is not None:
            return self._runner(url, on_stage)
        return self._run_sensevoice_pipeline(url, on_stage)

    def _download_direct_audio_url(
        self, url: str, tmpdir: Path, on_stage: Callable[[str], None]
    ) -> Path | None:
        parsed = urlparse(url)
        ext = Path(parsed.path).suffix.lower()
        if ext not in {".mp3", ".m4a", ".wav", ".aac", ".ogg", ".flac", ".opus"}:
            return None
        on_stage("正在直连下载播客音频文件…")
        target = tmpdir / f"audio{ext}"
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": (
                    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
                ),
            },
        )
        with urllib.request.urlopen(req, timeout=300) as resp, target.open("wb") as fp:
            shutil.copyfileobj(resp, fp, length=1024 * 256)
        if target.stat().st_size == 0:
            raise RuntimeError("下载的音频文件为空")
        return target

    def _run_sensevoice_pipeline(
        self, url: str, on_stage: Callable[[str], None]
    ) -> tuple[list[dict[str, Any]], float]:
        try:
            import numpy as np  # type: ignore
            import sherpa_onnx  # type: ignore
            import soundfile as sf  # type: ignore
        except ImportError as exc:
            raise RuntimeError("服务器缺少 sherpa-onnx / soundfile / numpy 依赖") from exc

        yt_dlp = shutil.which(self._settings.asr_yt_dlp_bin) or self._settings.asr_yt_dlp_bin
        ffmpeg = shutil.which(self._settings.asr_ffmpeg_bin) or self._settings.asr_ffmpeg_bin
        if not shutil.which(ffmpeg):
            raise RuntimeError(f"服务器未安装 ffmpeg（{ffmpeg}）")

        tmpdir = Path(tempfile.mkdtemp(prefix="localmark-asr-"))
        try:
            audio_file: Path | None = None
            bili_err: Exception | None = None
            audio_file = self._download_direct_audio_url(url, tmpdir, on_stage)
            if audio_file is None:
                try:
                    audio_file = self._download_bilibili_audio_direct(url, tmpdir, on_stage)
                except Exception as exc:
                    bili_err = exc

            if audio_file is None:
                if not shutil.which(yt_dlp):
                    if bili_err:
                        raise bili_err
                    raise RuntimeError(f"服务器未安装 yt-dlp（{yt_dlp}）")
                on_stage("正在下载最低码率纯音频流…")
                audio_tpl = str(tmpdir / "audio.%(ext)s")
                env = {k: v for k, v in os.environ.items() if k.lower() not in {"http_proxy", "https_proxy", "all_proxy"}}
                dl = subprocess.run(
                    [
                        yt_dlp,
                        "--no-warnings",
                        "-f",
                        "30216/worstaudio[ext=m4a]/worstaudio/bestaudio",
                        "--no-playlist",
                        "-o",
                        audio_tpl,
                        url,
                    ],
                    capture_output=True,
                    text=True,
                    timeout=300,
                    env=env,
                )
                if dl.returncode != 0:
                    err_lines = [
                        line.strip()
                        for line in (dl.stderr or dl.stdout or "").splitlines()
                        if line.strip() and "Deprecated Feature:" not in line
                    ]
                    err_tail = err_lines[-3:] if err_lines else ["未知下载错误"]
                    if bili_err:
                        raise RuntimeError(f"下载音频失败（直连：{bili_err}；yt-dlp：{' | '.join(err_tail)}）")
                    raise RuntimeError(f"下载音频失败：{' | '.join(err_tail)}")

                audio_files = [p for p in tmpdir.iterdir() if p.is_file() and p.name.startswith("audio.")]
                if not audio_files:
                    raise RuntimeError("音频下载完成但未找到输出文件")
                audio_file = audio_files[0]

            return self._transcribe_audio_file(audio_file, tmpdir, on_stage)
        finally:
            shutil.rmtree(tmpdir, ignore_errors=True)

    def _transcribe_audio_file(
        self, audio_file: Path, tmpdir: Path, on_stage: Callable[[str], None]
    ) -> tuple[list[dict[str, Any]], float]:
        try:
            import numpy as np  # type: ignore
            import sherpa_onnx  # type: ignore
            import soundfile as sf  # type: ignore
        except ImportError as exc:
            raise RuntimeError("服务器缺少 sherpa-onnx / soundfile / numpy 依赖") from exc

        ffmpeg = shutil.which(self._settings.asr_ffmpeg_bin) or self._settings.asr_ffmpeg_bin
        if not shutil.which(ffmpeg):
            raise RuntimeError(f"服务器未安装 ffmpeg（{ffmpeg}）")

        on_stage("正在转码为 16kHz 单声道 WAV…")
        wav_path = tmpdir / "audio_16k.wav"
        conv = subprocess.run(
            [ffmpeg, "-y", "-i", str(audio_file), "-ar", "16000", "-ac", "1", str(wav_path)],
            capture_output=True,
            text=True,
            timeout=180,
        )
        if conv.returncode != 0 or not wav_path.is_file():
            raise RuntimeError("ffmpeg 音频转码失败")

        on_stage("正在加载 SenseVoice-Small (int8) 模型并识别…")
        recognizer, vad_path = self._get_recognizer()
        samples, sr = sf.read(str(wav_path), dtype="float32")
        if sr != 16000:
            raise RuntimeError(f"音频采样率异常：{sr}")
        duration_sec = len(samples) / float(sr)

        vad_config = sherpa_onnx.VadModelConfig()
        vad_config.silero_vad.model = str(vad_path)
        vad_config.silero_vad.min_silence_duration = 0.35
        vad_config.silero_vad.min_speech_duration = 0.25
        vad_config.silero_vad.max_speech_duration = 10.0
        vad_config.sample_rate = sr

        vad = sherpa_onnx.VoiceActivityDetector(vad_config, buffer_size_in_seconds=100)
        window_size = vad_config.silero_vad.window_size
        cues: list[dict[str, Any]] = []

        def decode_pending() -> None:
            while not vad.empty():
                seg = vad.front
                start = seg.start / float(sr)
                end = (seg.start + len(seg.samples)) / float(sr)
                stream = recognizer.create_stream()
                stream.accept_waveform(sr, seg.samples)
                recognizer.decode_stream(stream)
                tx = (stream.result.text or "").strip()
                if tx:
                    cues.append(
                        {
                            "start": round(start, 2),
                            "end": round(max(end, start + 0.2), 2),
                            "text": tx,
                        }
                    )
                vad.pop()

        total_samples = len(samples)
        last_pct = -1
        for i in range(0, total_samples, window_size):
            chunk = samples[i : i + window_size]
            if len(chunk) < window_size:
                chunk = np.pad(chunk, (0, window_size - len(chunk)))
            vad.accept_waveform(chunk)
            decode_pending()
            pct = int((i * 100) / max(1, total_samples))
            if pct >= last_pct + 10:
                last_pct = pct
                on_stage(f"正在用 SenseVoice 识别语音…（{pct}%）")

        vad.flush()
        decode_pending()
        return cues, duration_sec
