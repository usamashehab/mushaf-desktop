"""Builds the speech model's encoder for Core ML, for phones whose GPU can't run the model
(an iPhone 11's): Core ML hears with it on the processor several times as fast as
whisper.cpp does. Run after convert.sh, in the same work dir:

    uv venv -p 3.11 venv-coreml
    VIRTUAL_ENV=venv-coreml uv pip install "torch==2.7.0" "numpy<2" "transformers<5" safetensors coremltools
    venv-coreml/bin/python -I <repo>/tools/recite-model/encoder.py small
    xcrun coremlcompiler compile ggml-small-quran-encoder.mlpackage .

The files of ggml-small-quran-encoder.mlmodelc go on the `models-v1` release, under the
names and with the sizes and sha256s in apps/desktop/src-tauri/src/recite/model.rs.
"""

import sys

import coremltools as ct
import coremltools.optimize.coreml as cto
import numpy as np
import torch
from torch.nn.functional import gelu
from transformers import WhisperForConditionalGeneration

# As long as `PHONE_FRAMES` in recite/mod.rs. One fixed length: with a length left open,
# Core ML is five times slower.
FRAMES = 768


class Encoder(torch.nn.Module):
    """Whisper small's encoder, its attention written out in operations Core ML has."""

    def __init__(self, encoder):
        super().__init__()
        self.encoder = encoder
        self.register_buffer("positions", encoder.embed_positions.weight[:FRAMES].clone().unsqueeze(0))

    def forward(self, mel):
        x = gelu(self.encoder.conv2(gelu(self.encoder.conv1(mel)))).permute(0, 2, 1) + self.positions
        for layer in self.encoder.layers:
            attention = layer.self_attn
            h = layer.self_attn_layer_norm(x)
            q, k, v = (
                project(h).view(1, -1, 12, 64).transpose(1, 2)
                for project in (attention.q_proj, attention.k_proj, attention.v_proj)
            )
            weights = torch.softmax(q @ k.transpose(-1, -2) * 64**-0.5, -1)
            x = x + attention.out_proj((weights @ v).transpose(1, 2).reshape(1, -1, 768))
            x = x + layer.fc2(gelu(layer.fc1(layer.final_layer_norm(x))))
        return self.encoder.layer_norm(x)


model = WhisperForConditionalGeneration.from_pretrained(sys.argv[1], torch_dtype=torch.float32, attn_implementation="eager")
encoder = Encoder(model.eval().model.encoder).eval()
mel = torch.randn(1, 80, 2 * FRAMES)
with torch.no_grad():
    traced = torch.jit.trace(encoder, mel)
    expected = encoder(mel).numpy()

# whisper.cpp gives and takes 32-bit floats, under these names.
converted = ct.convert(
    traced,
    inputs=[ct.TensorType(name="logmel_data", shape=mel.shape)],
    outputs=[ct.TensorType(name="output", dtype=np.float32)],
    minimum_deployment_target=ct.target.iOS16,
    compute_precision=ct.precision.FLOAT16,
)
# Weights in 8 bits: half the download, and as fast.
small = cto.linear_quantize_weights(
    converted,
    cto.OptimizationConfig(global_config=cto.OpLinearQuantizerConfig(mode="linear_symmetric", weight_threshold=2048)),
)
small.save("ggml-small-quran-encoder.mlpackage")

heard = ct.models.MLModel("ggml-small-quran-encoder.mlpackage", compute_units=ct.ComputeUnit.CPU_ONLY).predict(
    {"logmel_data": mel.numpy()}
)["output"]
print("off by", np.linalg.norm(heard - expected) / np.linalg.norm(expected))
