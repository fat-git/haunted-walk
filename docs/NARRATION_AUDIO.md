# Pre-recorded narration audio (FAT-227)

Every visitor hears one consistent narrator. The narration is rendered
**offline by a maintainer** with a free, open-source text-to-speech model and
committed as static files. Nothing runs in CI or at runtime: no keys, no paid
services, no network TTS. A city without audio still plays with the device's
Web Speech voice.

## Voice and licence

| Field    | Value                                                                                               |
| -------- | --------------------------------------------------------------------------------------------------- |
| Narrator | Kokoro `am_michael` (US male), speed 0.92, chosen by the board on FAT-227 (2026-12-25)              |
| Model    | Kokoro-82M (`kokoro-v1.0.onnx`, `voices-v1.0.bin`) via `kokoro-onnx`                                |
| Licence  | Apache-2.0: commercial use and redistribution allowed, including of generated audio                 |
| Source   | https://huggingface.co/hexgrad/Kokoro-82M, ONNX export: https://github.com/thewh1teagle/kokoro-onnx |

Auditioned alternatives, all cleared for commercial redistribution:

- Kokoro `bm_george`, `af_heart`: Apache-2.0, same model as above.
- Piper `en_US-joe-medium`: trained on a CC0 dataset (rhasspy/piper-voices model card).

Rejected on licence: Piper `en_US-ryan` (CC BY-NC-SA, non-commercial) and
`en_GB-alan` (all rights reserved). Piper `en_GB-northern_english_male` is
CC-BY-SA, which would carry attribution and share-alike obligations.

If you change the voice, update this table, `DEFAULT_VOICE` in
`scripts/render-narration.mjs`, and re-render every city with `--all --force`.

## Layout

```
public/tours/<city>/audio/manifest.json                 voice, formats, sentence hashes
public/tours/<city>/audio/<stop-id>/<n>.webm|.m4a       stop narration, sentence n
public/tours/<city>/audio/<stop-id>/extra-<n>.webm|.m4a "one more story", sentence n
```

There is one file per sentence. The sentences come from the app's own
`splitIntoSentences()` (`src/lib/narration.ts`), so transcript highlighting
and the FAT-221 `pauseBetween()` beats work the same as with Web Speech. The
pauses are played as silence between files; they are not baked into the audio.

Formats: Opus in WebM at 56 kbps, plus AAC in M4A at 64 kbps for browsers that
cannot play WebM/Opus, such as older iOS Safari. Both are mono. The player picks
the first format the browser can play, using `canPlayType`.

`manifest.json` stores a 16-hex-character SHA-256 prefix of every sentence.
`npm run validate:tours`, which runs first in every build and in CI, fails
when a hash no longer matches the tour text, a stop is missing, or a file is
missing. A city with no `manifest.json` is valid.

## One-time setup

You need Python 3.10+, ffmpeg with libopus, and the model files. They live
outside git (`.tts-models/` is ignored):

```sh
python3 -m venv ~/.venvs/hw-tts
~/.venvs/hw-tts/bin/pip install kokoro-onnx soundfile piper-tts
mkdir -p .tts-models && cd .tts-models
curl -LO https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx
curl -LO https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
# Piper only:
curl -LO https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/joe/medium/en_US-joe-medium.onnx
curl -LO https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/joe/medium/en_US-joe-medium.onnx.json
```

## Render

```sh
export HW_TTS_PYTHON=~/.venvs/hw-tts/bin/python   # default: python3
export HW_TTS_MODELS=$PWD/.tts-models             # default: ./.tts-models
export FFMPEG=ffmpeg                              # default: ffmpeg on PATH
npm run narration:render -- new-orleans-fq        # one city
npm run narration:render -- --all                 # every city
npm run narration:render -- salem-ma --force      # ignore the manifest, redo all
```

Only stops whose text changed are re-rendered. On a 2-core CPU, Kokoro takes
roughly a minute per stop.

## Size budget

About 700 KB per stop per format (about 90 s of speech), so about 7 MB per
format for a 10-stop city. Audio is **not** precached by the service worker. A
city's files are cached at runtime the first time the city is opened, so the
first visit to the site does not download every city.
