#!/bin/bash
# Installs, or repairs, the speech-to-text software on the PC in ~/gpu-transcripts (about 6 GB).
# Everything runs inside the seal: it cannot see Windows drives or other files. Needs the PC on.
set -eu
cd "$(dirname "$0")"
B=$(base64 < transcribe.py | tr -d '\n')
./sealed gpu-transcripts yes "echo $B | base64 -d > transcribe.py
export PIP_CACHE_DIR=/tmp/pip HF_HOME=/tmp/hf HF_HUB_DISABLE_TELEMETRY=1 HF_HUB_DISABLE_XET=1
[ -x env/bin/python ] || ~/miniforge3/bin/python -m venv env
env/bin/pip install -q faster-whisper==1.2.1 nvidia-cublas-cu12 'nvidia-cudnn-cu12==9.*' 2>&1 | tail -3
env/bin/python -c \"from huggingface_hub import snapshot_download as s; s('Systran/faster-whisper-large-v3', revision='edaa852ec7e145841d8ffdb056a99866b5f0a478', local_dir='model')\" 2>&1 | tail -c 200
env/bin/python -c 'import ctranslate2 as c; print(\"ready, graphics cards:\", c.get_cuda_device_count())'
rm -rf /tmp/pip /tmp/hf"
