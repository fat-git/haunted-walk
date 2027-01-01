# Audio credits — ambient soundscape

This directory holds the optional ambient loop (FAT-324) that plays between stops when
the walker turns on "Ambient sound" in the tour header. It is off by default.

Both files are the same 48-second loop in two formats: the app plays `webm` (Opus) where
the browser supports it and `m4a` (AAC) elsewhere, such as Safari on iOS.

No third-party recording is used. The wind, the two distant bells and the footsteps are all
synthesized from a seeded random source by `scripts/render-ambient.mjs`. That script is the
complete source: run `node scripts/render-ambient.mjs` to regenerate the same audio, and
therefore check it. The audio is dedicated to the public domain under CC0 1.0.

| File                    | Size   | Length | License | Credit                                   | Source                     |
| ----------------------- | ------ | ------ | ------- | ---------------------------------------- | -------------------------- |
| ambient/night-walk.webm | 139 KB | 48 s   | CC0-1.0 | Haunted Sidewalks (synthesized, FAT-324) | scripts/render-ambient.mjs |
| ambient/night-walk.m4a  | 240 KB | 48 s   | CC0-1.0 | Haunted Sidewalks (synthesized, FAT-324) | scripts/render-ambient.mjs |

License text: https://creativecommons.org/publicdomain/zero/1.0/
