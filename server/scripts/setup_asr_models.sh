#!/usr/bin/env bash
set -euo pipefail

# One-command ASR dependency & SenseVoice-Small (int8) model installer for liserverlite (2C/4G).
MODEL_DIR="${LOCALMARK_ASR_MODEL_DIR:-/opt/apps/localmark-data/asr-models}"
VENV_PIP="${LOCALMARK_VENV_PIP:-/opt/apps/localmark/.venv/bin/pip}"

echo "[1/3] Installing Python ASR dependencies (sherpa-onnx, soundfile, numpy, yt-dlp)..."
if [ -x "$VENV_PIP" ]; then
  "$VENV_PIP" install --upgrade sherpa-onnx soundfile numpy yt-dlp
else
  pip3 install --upgrade sherpa-onnx soundfile numpy yt-dlp
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "[2/3] Installing ffmpeg via apt..."
  apt-get update && apt-get install -y ffmpeg
else
  echo "[2/3] ffmpeg already installed: $(command -v ffmpeg)"
fi

echo "[3/3] Downloading SenseVoice-Small (int8) & Silero VAD into $MODEL_DIR..."
mkdir -p "$MODEL_DIR"
if [ ! -f "$MODEL_DIR/silero_vad.onnx" ]; then
  curl -fL --retry 3 -o "$MODEL_DIR/silero_vad.onnx" \
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx"
fi

SV_DIR="$MODEL_DIR/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17"
if [ ! -f "$SV_DIR/model.int8.onnx" ]; then
  TMP_TAR="$MODEL_DIR/sense-voice-int8.tar.bz2"
  curl -fL --retry 3 -o "$TMP_TAR" \
    "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2"
  tar -xjf "$TMP_TAR" -C "$MODEL_DIR"
  rm -f "$TMP_TAR"
fi

echo "Done! ASR models ready in $MODEL_DIR"
ls -lh "$MODEL_DIR" "$SV_DIR"
