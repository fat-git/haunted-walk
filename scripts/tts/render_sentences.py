"""Offline TTS helper for scripts/render-narration.mjs (FAT-227).

Maintainer-only: never run in CI or at runtime. Reads one JSON job on stdin:

    {
      "engine": "kokoro" | "piper",
      "voice": "am_michael",            # Kokoro voice id, or Piper model name
      "speed": 0.92,                    # Kokoro speed / 1 / Piper length_scale
      "lang": "en-us",                  # Kokoro only
      "modelDir": "/path/to/models",
      "items": [{"text": "...", "out": "/tmp/x/0.wav"}, ...]
    }

and writes one mono 16-bit WAV per item. Encoding to Opus/AAC is done by the
Node script with ffmpeg. Setup is documented in docs/NARRATION_AUDIO.md.
"""

import json
import os
import sys

import numpy as np
import soundfile as sf


def render_kokoro(job):
    from kokoro_onnx import Kokoro

    model_dir = job["modelDir"]
    kokoro = Kokoro(
        os.path.join(model_dir, "kokoro-v1.0.onnx"),
        os.path.join(model_dir, "voices-v1.0.bin"),
    )
    for item in job["items"]:
        audio, rate = kokoro.create(
            item["text"], voice=job["voice"], speed=job["speed"], lang=job["lang"]
        )
        sf.write(item["out"], audio.astype(np.float32), rate, subtype="PCM_16")
        print(f"  {os.path.basename(item['out'])}", file=sys.stderr)


def render_piper(job):
    from piper import PiperVoice, SynthesisConfig

    voice = PiperVoice.load(os.path.join(job["modelDir"], f"{job['voice']}.onnx"))
    config = SynthesisConfig(length_scale=1 / job["speed"])
    for item in job["items"]:
        chunks = [c.audio_float_array for c in voice.synthesize(item["text"], syn_config=config)]
        audio = np.concatenate(chunks).astype(np.float32)
        sf.write(item["out"], audio, voice.config.sample_rate, subtype="PCM_16")
        print(f"  {os.path.basename(item['out'])}", file=sys.stderr)


def main():
    job = json.load(sys.stdin)
    if job["engine"] == "kokoro":
        render_kokoro(job)
    elif job["engine"] == "piper":
        render_piper(job)
    else:
        raise SystemExit(f"unknown engine {job['engine']!r}")


if __name__ == "__main__":
    main()
