#!/bin/sh
# Builds the speech model the app downloads for reciting from memory:
# deepdml/whisper-small-ar-quran-mix-norm (Whisper small fine-tuned on Quran recitation,
# Apache-2.0), converted to whisper.cpp's GGML and quantized to q5_0 (175 MB). It hears
# reciters at their own pace far better than Tarteel's whisper-base-ar-quran did.
# The app pins the result's size and sha256 in apps/desktop/src-tauri/src/recite/model.rs;
# it goes on the `models-v1` release, with the model's LICENSE beside it.
#
# usage: tools/recite-model/convert.sh <work dir>   (needs git, uv, cmake)
set -eu

work=$(cd "${1:?a work dir}" && pwd)
cd "$work"

[ -d whisper.cpp ] || git clone --depth 1 https://github.com/ggml-org/whisper.cpp
[ -d whisper ] || git clone --depth 1 https://github.com/openai/whisper
[ -d venv ] || uv venv -q -p 3.11 venv
VIRTUAL_ENV="$work/venv" uv pip install -q torch numpy transformers safetensors huggingface_hub

venv/bin/python -I -c '
from huggingface_hub import snapshot_download
snapshot_download("deepdml/whisper-small-ar-quran-mix-norm", local_dir="small",
                  revision="2d0929ee4d62cf3642e4184c16e9cb939d86ea78",
                  allow_patterns=["*.json", "*.txt", "model.safetensors"])
'

# whisper.cpp's converter takes the text context from `max_length` (the generation
# limit) where whisper.cpp expects `max_target_positions` (448), and the model then fails
# to load. Convert from a copy whose config says 448.
rm -rf fixed && mkdir fixed
for file in small/*; do ln -s "$work/$file" fixed/; done
rm fixed/config.json
venv/bin/python -I -c '
import json, sys
config = json.load(open(sys.argv[1]))
config["max_length"] = config["max_target_positions"]
json.dump(config, open(sys.argv[2], "w"))
' small/config.json fixed/config.json

venv/bin/python -I whisper.cpp/models/convert-h5-to-ggml.py fixed whisper .
cmake -S whisper.cpp -B whisper.cpp/build -DCMAKE_BUILD_TYPE=Release >/dev/null
cmake --build whisper.cpp/build --target whisper-quantize -j >/dev/null
whisper.cpp/build/bin/whisper-quantize ggml-model.bin ggml-small-quran-q5_0.bin q5_0 >/dev/null
rm ggml-model.bin
ls -l ggml-small-quran-q5_0.bin
shasum -a 256 ggml-small-quran-q5_0.bin
