#!/bin/bash
# Installs, or repairs, the story search: the search model on the PC in ~/gpu-search (about 1.2 GB, software
# shared with ~/gpu-audiobooks) and a smaller copy with llama.cpp on this Mac (about 0.7 GB).
# Exact versions, checked against their published checksums. Run install-audiobooks.sh first. Needs the PC on.
set -euo pipefail
cd "$(dirname "$0")"
D="$HOME/Library/Application Support/gpu-jobs/search"; mkdir -p "$D/llama"; HF=https://huggingface.co/Qwen
get() {  # FILE CHECKSUM ADDRESS
  [ -f "$1" ] && echo "$2  $1" | shasum -a 256 -c - > /dev/null 2>&1 && return
  curl -sSL --fail -o "$1.part" "$3"; echo "$2  $1.part" | shasum -a 256 -c - > /dev/null || { echo "$1 does not match its checksum"; rm "$1.part"; exit 1; }
  mv "$1.part" "$1"
}
get "$D/model.gguf" 06507c7b42688469c4e7298b0a1e16deff06caf291cf0a5b278c308249c3e439 "$HF/Qwen3-Embedding-0.6B-GGUF/resolve/370f27d7550e/Qwen3-Embedding-0.6B-Q8_0.gguf"
if [ ! -x "$D/llama/llama-b13721/llama-server" ]; then
  get "$D/llama.tgz" 0eda63d9a9d1753cde83c7441f32f4dab3d63b7834a1c58cfa5655a7eebfeb3b https://github.com/ggml-org/llama.cpp/releases/download/b13721/llama-b13721-bin-macos-arm64.tar.gz
  tar xzf "$D/llama.tgz" -C "$D/llama"; rm "$D/llama.tgz"
fi
echo "Mac: ready"
"$HOME/.local/bin/gpu" run 'set -e; [ -d ~/gpu-audiobooks/env ] || { echo "run install-audiobooks.sh first"; exit 1; }
mkdir -p ~/gpu-search; cd ~/gpu-search; [ -d env ] || cp -al ~/gpu-audiobooks/env env'
"$HOME/.local/bin/gpu" push embed.py gpu-search/ > /dev/null
./sealed gpu-search yes 'set -eo pipefail; export HF_HOME=/tmp/hf HF_HUB_DISABLE_TELEMETRY=1
env/bin/python -c "from huggingface_hub import snapshot_download as s; s(\"Qwen/Qwen3-Embedding-0.6B\", revision=\"97b0c614be4d\", local_dir=\"model\")" 2>&1 | tail -c 100; rm -rf /tmp/hf; echo
echo "0437e45c94563b09e13cb7a64478fc406947a93cb34a7e05870fc8dcd48e23fd  model/model.safetensors" | sha256sum -c -'
