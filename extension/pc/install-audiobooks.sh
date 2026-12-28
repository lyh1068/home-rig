#!/bin/bash
# Installs, or repairs, the audiobook software on the PC in ~/gpu-audiobooks (about 12 GB, plus the
# speech model shared with ~/gpu-transcripts). Run install-transcripts.sh first. Needs the PC on.
# Downloads and tests run inside the seal; only the linking step in the middle runs outside it.
set -eu
cd "$(dirname "$0")"
"$HOME/.local/bin/gpu" run 'set -e; cd ~; [ -d gpu-transcripts/model ] || { echo "run install-transcripts.sh first"; exit 1; }
mkdir -p gpu-audiobooks/listen; cd gpu-audiobooks/listen
for d in env model; do [ -d $d ] || cp -al ~/gpu-transcripts/$d $d; done'
"$HOME/.local/bin/gpu" push read-aloud.py gpu-audiobooks/ > /dev/null
"$HOME/.local/bin/gpu" push check-reading.py gpu-audiobooks/ > /dev/null
./sealed gpu-audiobooks yes 'set -eo pipefail; export PIP_CACHE_DIR=/tmp/pip CONDA_PKGS_DIRS=/tmp/conda HF_HOME=$PWD/hf HF_HUB_DISABLE_TELEMETRY=1
[ -x env/bin/python ] || ~/miniforge3/bin/conda create -y -q -p $PWD/env python=3.12 2>&1 | tail -2
env/bin/python -m pip install -q qwen-tts==0.1.1 2>&1 | tail -3
env/bin/python -c "from huggingface_hub import snapshot_download as s; s(\"Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice\")" 2>&1 | tail -c 200
env/bin/python -c "import torch, qwen_tts; print(\"ready, graphics card:\", torch.cuda.is_available())" 2>&1 | tail -1
rm -rf /tmp/pip /tmp/conda'
