# Offline tours (not shipped)

These city tours were taken offline in FAT-240 (parent FAT-239) because
their stops are far from the real landmarks and parts of their narration are
not verifiable: `salem-ma`, `savannah-ga`, `charleston-sc`, `san-antonio`.
`washington-dc-georgetown` and `gettysburg-borough` followed in FAT-246 after
the six-city audit found the same problems (stops 340-930 m from the landmark, viewpoints on the landmark
instead of a sidewalk, invented history, filler and unsourced legends).
`salem-ma` (FAT-241), `charleston-sc` (FAT-243), `washington-dc-georgetown`
(FAT-266), `san-antonio` (FAT-244) and `savannah-ga` (FAT-242) have since been
rebuilt from scratch and their old copies removed from here; the others are
still waiting.

Nothing in this directory is built, validated, precached or deployed: Vite only
ships `public/`, and `npm run validate:tours` / `routes:check` only read
`public/tours/`. The files are kept for reference while each city is rebuilt in
its own task. **Do not copy a tour back as-is** — rebuild it to the content
standard in CONTRIBUTING.md first.

- `<city>/` — the removed `tour.json`, `route.geojson`, card and stop images
  (and narration audio, for cities that had it).
- `<city>/og.jpg` — the removed link-preview image (was `public/og/<city>.jpg`).
- `registry-entries.json` — the removed `public/tours/index.json` entries.
- `<city>/content-pass/` — for `gettysburg-borough` (the Georgetown and San
  Antonio copies were removed at their FAT-266 and FAT-244 relaunches; San
  Antonio's is still in git history at 6a03351): the photos, `images/CREDITS.md` and extras (fun facts,
  quizzes, look-for cues and so on, in `tour.json`) added by FAT-231/232/233
  (PRs #99-#101). Those PRs relisted the old tours without approval and FAT-282
  took them offline again. The stop coordinates and narration in these copies are
  still the old, inaccurate ones: reuse only photos and extras whose claims you
  re-check against the rebuilt tour.

To bring a rebuilt city back you need the **owner's approval**, recorded by the
Chief of Staff in `docs/live-cities.json`. Then put it in `public/tours/<city>/`,
add its registry entry, remove its id from `offline` in `public/tours/index.json`,
regenerate the share images, and delete its folder here. `npm run validate:tours`
fails if a live city has no approval or still has a folder here (FAT-282). See
docs/ADD_A_CITY.md.
