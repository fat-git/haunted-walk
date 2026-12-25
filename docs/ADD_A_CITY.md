# Adding a city

A new city is **data only**: create one directory, add one line to the registry,
and run the build. The app reads `public/tours/index.json` and offers a city
picker whenever the registry lists more than one city, so no application code
changes are needed or expected.

The build validates every city before it compiles the app. A malformed stop, a
missing source, missing coordinates, a viewpoint that is not marked as a
public sidewalk, a stop too far from its named landmark, a sentence repeated
across stops, or two stops with one address fails `npm run build`.

## 1. Create the city directory

```
public/tours/<city-id>/
  tour.json
  route.geojson
data/osm/<city-id>.json
data/osm/landmarks/<city-id>.json
```

`<city-id>` is kebab-case and must match the registry id, for example
`new-orleans-fq`. The folder name and the registry id are the same value. The
`data/osm/` routing snapshot is described in step 4, the landmark snapshot in
step 4c.

## 2. Add one registry line

`public/tours/index.json` is the list of cities the app knows about:

```json
{
  "schemaVersion": 1,
  "cities": [
    {
      "id": "new-orleans-fq",
      "name": "New Orleans French Quarter",
      "defaultTour": "french-quarter-ghosts",
      "description": "A self-guided walking ghost tour through the historic French Quarter"
    }
  ]
}
```

- `id` is the directory name under `public/tours/`.
- `defaultTour` is the `id` of the tour in that directory's `tour.json`.
- Adding a city is exactly one new object in this array. Do not add a code path.
- Every city also needs a `card` for the start screen (see below).

A directory with no registry line fails the validator, and a registry line with
no directory fails the validator. That keeps the two in step.

### The start-screen card (`card`)

The start screen shows every city as a card (FAT-214), so each registry line
carries one:

```json
"card": {
  "hook": "Room 441 at the Congress Plaza, and the alley Chicagoans call Death Alley.",
  "afterDark": true,
  "stops": 7,
  "distanceKm": 2.4,
  "distanceMi": 1.5,
  "minutes": 40,
  "image": {
    "src": "card.jpg",
    "alt": "What is visible in the photo",
    "credit": "Photographer as named on Commons",
    "license": "CC-BY-SA-4.0",
    "sourceUrl": "https://commons.wikimedia.org/wiki/File:..."
  }
}
```

- `hook`: one line, at most 90 characters. Keep legends framed as legends, and
  do not promise ghosts on a history-only tour.
- `afterDark`: set it only when the tour describes itself as an evening walk.
- `stops`, `distanceKm`, `distanceMi`, `minutes`: copy them from the tour and
  route. Compute the route first (step 4). The validator recomputes them, using
  the same formula as the in-app estimate and the city page, and prints the
  correct value for any number that doesn't match.
- `image`: one photo of a stop on the walk. It follows the same license,
  credit and size rules as stop images (see Images below). Save it as
  `public/tours/<city-id>/card.jpg`, 960×540, under 150 KB. The start screen
  credits it under the city's photo and in the "Photo credits" list.

## 3. Write `tour.json`

```json
{
  "schemaVersion": 1,
  "id": "french-quarter-ghosts",
  "city": "new-orleans-fq",
  "name": "French Quarter Ghosts",
  "description": "A self-guided walk through the legends of the French Quarter.",
  "stops": [
    {
      "id": "st-louis-cemetery-no-1",
      "name": "St. Louis Cemetery No. 1",
      "lat": 29.9594151,
      "lon": -90.0715037,
      "address": "425 Basin St, New Orleans, LA 70112",
      "viewpoint": {
        "lat": 29.95898,
        "lon": -90.07065,
        "access": "public-sidewalk",
        "description": "Public sidewalk on Basin Street beside the cemetery wall."
      },
      "geofenceRadiusM": 30,
      "narration": "The 60-120 second script goes here...",
      "legendLabel": "Legend",
      "sources": ["https://example.org/a-real-source"]
    }
  ]
}
```

Stops are ordered: the first stop is the start of the tour, and the array order
is the walking order.

### Stop fields

| Field             | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`              | Kebab-case, unique within the tour.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `name`            | Non-empty, at least 3 characters.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `lat`, `lon`      | The stop's mapped location, named `lat`/`lon` (not GeoJSON order).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `address`         | A real street address. Do not invent one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `viewpoint`       | Object with `lat`, `lon`, `access`, and `description`. See below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `geofenceRadiusM` | Number greater than 0 and at most 500, measured from the `viewpoint` (not the landmark). The pilot uses ~30 m. It must end at least 5 m short of the previous stop's viewpoint.                                                                                                                                                                                                                                                                                                                                                                                                      |
| `narration`       | 60-120 seconds at 150 words per minute, i.e. roughly 150-300 words.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `legendLabel`     | Optional. `"Legend"` or `"Local legend"`; omit the field when no legend is told at this stop. A stop that narrates a legend MUST carry a label, and the narration must frame it as a story.                                                                                                                                                                                                                                                                                                                                                                                          |
| `sources`         | At least one absolute `http(s)` URL. Every historical claim and reported sighting needs a source.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `images`          | Optional array of stop pictures. Each item needs `src` (a path relative to the tour folder, e.g. `images/<stop-id>-1.jpg`, must exist), `alt` (non-empty, max 160 chars), `credit` (non-empty), `license` (one of CC0, PD, CC-BY-2.0, CC-BY-3.0, CC-BY-4.0, CC-BY-SA-2.0, CC-BY-SA-3.0, CC-BY-SA-4.0), `sourceUrl` (an https URL of the file page on commons.wikimedia.org, attribution link only, never fetched at runtime), and an optional `caption`. A stop with no images is valid. The app renders all images as a phone-friendly gallery with per-image credit/licence links. |
| `lookFor`         | Optional non-empty string (max 280 chars). Short prompt of what to notice from the public sidewalk.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `discuss`         | Optional non-empty string (max 280 chars). Short discussion prompt for visitors.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `funFact`         | Optional object `{ text, kind, sourceUrl }`. `text` non-empty (max 280 chars), `kind` is `"fact"` or `"legend"` (legend content must be labelled as legend in UI), and `sourceUrl` is a required absolute `http(s)` URL.                                                                                                                                                                                                                                                                                                                                                             |
| `quiz`            | Optional object `{ question, options, answerIndex, explanation }`. `question`/`explanation` non-empty (max 280 chars), `options` is 2-4 non-empty strings (max 120 chars each), `answerIndex` is a 0-based index into `options`. Quizzes are tap-to-reveal client-side only (no backend).                                                                                                                                                                                                                                                                                            |
| `funFacts`        | Optional array of up to 6 `{ text, kind, sourceUrl }` fact/legend cards (`kind` `"fact"` or `"legend"`; `sourceUrl` required). Rendered as a tap-through card deck (“Next fact”). Supersedes singular `funFact`; use one or the other, not both.                                                                                                                                                                                                                                                                                                                                     |
| `quizzes`         | Optional array of up to 3 `{ question, options, answerIndex, explanation }` quizzes (`options` 2-4, `answerIndex` 0-based). Rendered as separate tap-to-reveal cards. Supersedes singular `quiz`; use one or the other, not both.                                                                                                                                                                                                                                                                                                                                                    |
| `extraStory`      | Optional object `{ text }` (80-160 words, plain text). Shown as a “Hear more” button that speaks it through the same speechSynthesis engine as narration. Stops on stop-change or geofence trigger; does not interrupt main narration.                                                                                                                                                                                                                                                                                                                                               |
| `challenge`       | Optional non-empty string (max ~160 chars). Shown as a distinct card with a “Done” tap that records completion in localStorage-only visit progress.                                                                                                                                                                                                                                                                                                                                                                                                                                  |

Engagement fields (`lookFor`, `discuss`, `funFact`, `quiz`, `funFacts`, `quizzes`, `extraStory`, `challenge`) are additive: old tours without them remain valid and render unchanged. Any new visitor-facing engagement text is additive and must follow the same legend/fact and sourcing rules as narration/content review. Do not change existing narration wording when adding engagement content.

## 4a. Optional progress and ranks

The tour may override the default playful rank curve via a top-level `progress`
object in `tour.json`:

```json
{
  "progress": {
    "rankLabels": [
      "Fledgling ghost hunter",
      "Ghost seeker",
      "Spirit walker",
      "Haunt master"
    ],
    "rankThresholds": [0, 3, 6, 10]
  }
}
```

- `rankLabels` is an optional array of label strings from lowest to highest rank.
- `rankThresholds` is an optional array of score cutoffs (ascending) matching
  `rankLabels`. Scores are `stopsVisited + quizzesCorrect * 2 + challengesDone * 3`.
- Omit both fields to use the built-in defaults; only supply overrides when a
  new city warrants a different curve.

### Images

Stop pictures are **optional** and **data only**: add an `images` array to stops in `tour.json`, then commit the image files under the tour folder (for example `public/tours/<city>/images/`). The build validator rejects any stop whose image breaks the rules below, so a missing or oversized image fails `npm run build` before the app compiles.

#### Free licenses only

`license` must be one of `CC0`, `PD`, `CC-BY-2.0`, `CC-BY-3.0`, `CC-BY-4.0`, `CC-BY-SA-2.0`, `CC-BY-SA-3.0`, or `CC-BY-SA-4.0`. No other license is accepted. This keeps every picture freely reusable with attribution.

#### Wikimedia Commons for the source

`sourceUrl` must be an `https` URL of a file page on `commons.wikimedia.org`. It is used only for the attribution link ("Photo: <credit>, <license>"); the app never fetches it at runtime. Do not hotlink the image file itself — images are same-origin static files shipped with the tour.

#### Exterior views from public places

Pictures must show exteriors visible from a public sidewalk or public way. Do not photograph inside a paid or closed site, over a private fence, or from private property. The same placement rules that apply to viewpoints apply to pictures: public right-of-way only.

#### Size limits

Each image must be at most 150 KB and use one of `.jpg`, `.jpeg`, `.png`, `.webp`. Images wider than 1200 px should be downscaled before committing; the validator cannot cheaply check dimensions, so keep them modest by convention. Large images bust the walker's data plan and the modest precache budget.

#### Credit required

`credit` (author or photographer) and `alt` (what is visible, max 160 characters) are both required on every image. The credit is rendered on the stop view as "Photo: <credit>, <license>" linking to `sourceUrl`.

### Viewpoints are public sidewalks

`viewpoint` is where the app routes the walker and where the geofence is
centred: narration auto-starts within `geofenceRadiusM` of the viewpoint, and
the "N m to" readout measures to it. The landmark's own `lat`/`lon` only places
the map marker, so a large building or park can have its coordinates well
away from the viewpoint without changing the radius.

The viewpoint must be a **public sidewalk position outside the site**: never
private property, never a doorway or lobby, and never inside a closed cemetery,
museum, courtyard, or building.

The validator requires:

```json
"viewpoint": {
  "lat": 29.95898,
  "lon": -90.07065,
  "access": "public-sidewalk",
  "description": "Public sidewalk on Basin Street beside the cemetery wall."
}
```

`access` must be exactly `public-sidewalk`. `description` has to say which
public sidewalk the walker should stand on. The viewpoint must also be within
250 m of the stop's `lat`/`lon`.

If the only way to see something is from inside a paid or closed site, do not
make it a stop. Write the narration so the story works from the public
sidewalk, and say so in the script when access is restricted.

### Placement rules reviewers enforce

The T3.2 security review measured every pilot viewpoint against the committed
OSM snapshot. Lessons that now count as review criteria:

- **On the sidewalk, not in the roadway.** A marker that lands in the street
  (the Basin St roadway beside the cemetery, the Bourbon roadway at the opera
  site) satisfies "outside the site" but not "public sidewalk". Place the
  marker on the paved sidewalk itself.
- **Not mid-block.** A marker beyond the sidewalk edge or inside a block
  (the pilot's pre-fix `pirates-alley` and `rising-sun-hotel-site` markers
  sat 9–16 m from any public way) walked people across private lots. Rule of
  thumb: keep the viewpoint within the public right-of-way, within ~10 m of a
  public way. The FAT-38 placement fix returned all New Orleans pilot viewpoints
  to public sidewalks within that distance, so the 9–16 m example is the pilot's
  pre-fix history, not current data.
- **The connector counts too.** The route's short connector from the nearest
  public way to the viewpoint must stay inside the right-of-way. Tooling does
  not yet validate connector corridors (known gap, T3.2/F1), so verify by eye
  against `data/osm/<city-id>.json` before committing.
- **Wording must match placement.** Don't write "from this public sidewalk"
  when the viewpoint is in a roadway, and don't place a mid-block marker while
  the script says "between X and Y". Narration and marker must agree.

### Legends stay legends

The label definitions live here, in one place, so every city uses them the same
way:

- `"Legend"` — a widely retold story attached to this specific place.
- `"Local legend"` — a story told locally or by tour guides without wide
  documentation.
- omit the field — no legend is told at this stop (a history-only stop).

The narration may retell ghost stories, but it must frame them as stories. Use
language such as "legend says", "local lore holds", or "tour guides claim", and
label the stop `"Legend"` or `"Local legend"`. Keep documented history and
folklore visibly separate. Do not state a haunting as fact.

A stop that narrates a legend MUST carry a `legendLabel`, and the narration must
frame it as a story. A stop that tells no legend must omit the field — never
label history as a legend, and never leave a narrated legend unlabeled. The
build-time validator enforces: a present label must be `"Legend"` or
`"Local legend"`, and an absent label means history only.

### Leg spacing

Aim for legs under about 600 m between consecutive stops' viewpoints. The New
Orleans leg between `marie-laveau-house-site` and `lalaurie-mansion` is 838 m
(about 11 minutes walking) and is the ceiling — treat any longer leg as a reason
to add a stop or move a viewpoint.

Check leg length after computing the route: each entry in
`route.geojson.metadata.maneuvers` is one leg, and its `distanceM` is the leg
length in metres. Run `npm run routes:check -- <city-id>` to prove the committed
route still matches a fresh computation over the committed OSM way snapshot.

### Sources

Every stop needs at least one source URL that supports its historical claims.
Prefer primary or institutional sources: a city agency, a state or national
park service, a historical society, a university, or a reputable local archive.
A source URL is not decoration; a reviewer will check that it supports the
script. That reviewer is never the author: the PR's claims table
(CONTRIBUTING.md, section 4) lists every claim, its source, and who checked it.

Dead links are checked outside the build, by the `Source links` workflow
(weekly, or run it from the Actions tab), or locally:

```sh
node scripts/check-source-links.mjs                       # every live city
node scripts/check-source-links.mjs public/tours/<city-id>/tour.json
```

A 404, a 410 or a host name that doesn't resolve fails it: replace the source,
or cut the claim it supported. A 401/403/429, a bot-check page, a timeout or a
5xx is listed under "Needs a human" and does not fail: open the link in a
browser and confirm it still supports the claim.

### Text is not shared between stops

The validator fails a tour when the same sentence of 8 or more words appears in
two or more stops (narration, `extraStory`, `lookFor`, `discuss`, `challenge`,
fun facts or quiz explanations; case, spacing and quote style are ignored).
Every stop needs its own sourced text. Shared filler such as "The documented
history here is clear and well sourced" is what got four tours taken offline.

### One address per stop

Two stops with the same `address` (ignoring case, punctuation and
abbreviations such as `St`/`Street`) fail the validator. Either it is one place
listed twice, or one stop has borrowed another's address. Confirm each address
against its source.

## 4. Commit an OSM way snapshot and compute `route.geojson`

Routing happens at build time and its output is committed. The app never calls
a routing API at runtime and never needs a key.

The routing input is a **committed OSM way snapshot** at `data/osm/<city-id>.json`
— the raw Overpass API response (`way["highway"](bbox); out body geom;`) for a
bounding box that covers every stop with margin. The snapshot is the routing
source of record: recomputing the route is offline, keyless, and deterministic.
Refresh it only deliberately, since a new snapshot can change the committed
route bytes.

Then compute the route:

```sh
npm run routes:compute -- <city-id>   # writes public/tours/<city-id>/route.geojson
npm run routes:check -- <city-id>     # proves that city's committed file matches a fresh computation
npm run routes:check                  # checks every live city in public/tours/index.json
```

With no city id, both commands process **every live city** — each `id` in
`cities[]` of `public/tours/index.json`, in registry order. Cities listed under
`offline` are skipped, since they have no tour directory. A run reports every
failing city, not just the first, and exits non-zero if any city fails. So a
plain `npm run routes:compute` rewrites every live city's route; pass the city id
when you only mean to touch yours. A city id must be lowercase letters, digits
and hyphens, the same rule as the tour schema.

`scripts/compute-routes.mjs` walks each leg between consecutive stops' viewpoints
over public walkable ways only (sidewalks, footways, pedestrian ways, steps, and
public streets; ways tagged `access=private`, `foot=no`, indoor corridors, and
motorway-class roads are dropped before routing). A leg that cannot be routed on
public ways **fails the command with a message naming the leg** — it is never
silently routed through private property. If that happens, fix the stop order or
move the viewpoint to a public sidewalk.

Each leg becomes one maneuver (`from`, `to`, an instruction composed from the
streets the path actually follows, `distanceM`, `durationS` at ~4.7 km/h). The
committed document looks like:

```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "geometry": {
        "type": "LineString",
        "coordinates": [["…longitude…", "…latitude…"]]
      },
      "properties": { "name": "Walking route", "mode": "walking" }
    }
  ],
  "metadata": {
    "schemaVersion": 1,
    "city": "new-orleans-fq",
    "tour": "french-quarter-ghosts",
    "status": "computed",
    "note": "Walking route computed at build time from the committed OSM way snapshot…",
    "generatedAt": "…snapshot base timestamp…",
    "stops": ["…stop ids in tour order…"],
    "maneuvers": ["…one per leg…"]
  }
}
```

Rules the validator enforces:

- `type` is `FeatureCollection`; at least one `LineString` feature exists.
- Coordinates are `[longitude, latitude]` pairs, as GeoJSON requires.
- `metadata.stops` lists the tour's stop ids **in order**.
- There is one maneuver per leg, with matching consecutive `from`/`to` ids.
- `metadata.status` is `placeholder` or `computed`. A placeholder must include a
  `note` saying what will replace it.

`npm run build` (and so CI and deploy) runs `routes:check` with no city id
first, so a stale, hand-edited or missing route file **in any live city** fails
the build until it is recomputed and committed. Once your city has its line in
`public/tours/index.json`, its route is checked on every build. Do not commit a live API
key or a client-side routing call. If a routing source needs a key, the key
belongs in the build environment or local tooling, never in the repo or the
bundle.

## 4c. Tie every stop to its OSM landmark

Wrong coordinates are the failure that is easiest to miss in review and worst
for a walker: the narration never starts, or starts at the wrong building. So
every stop names the OpenStreetMap element that _is_ its landmark, in
`data/osm/landmarks/<city-id>.json`, and the validator measures the distance
offline.

1. For each stop, find the landmark on openstreetmap.org (the building, the
   cemetery area, the alley, or, for a lost building, the address point of
   the site) and note its type and id, e.g. `way/215904008`.
2. Write the mapping:

   ```json
   {
     "city": "<city-id>",
     "stops": {
       "witch-house": { "osm": "way/215904008" }
     }
   }
   ```

3. Download the geometry (the only step that needs the network):

   ```sh
   node scripts/fetch-landmarks.mjs <city-id>
   ```

   It adds `osm3s` and `elements` (Overpass `out body geom`) to the file. OSM
   data is © OpenStreetMap contributors, ODbL. Re-run it only when you change a
   mapping, and review the diff.

The validator then fails any stop whose **map marker or viewpoint** is more than
**`geofenceRadiusM` + 30 m** from the landmark's geometry (distance to the
building outline or area edge; 0 inside it). With the usual 30 m geofence the
limit is 60 m. It also fails a stop with no entry, an entry for a stop that
doesn't exist, and two stops mapped to the same landmark (one place listed
twice, like Salem's Old Burying Point and Charter Street Cemetery).

**Overrides are exceptions, reviewed one by one.** If a stop really must sit
further away, for example because the only public view is across a wide plaza,
add an override:

```json
"congress-plaza-hotel": {
  "osm": "way/147077307",
  "override": {
    "maxDistanceM": 90,
    "reason": "Seen from the Grant Park side of Michigan Avenue; the hotel side has no safe place to stop.",
    "reviewedBy": "<reviewer who checked it on the map, not the author>"
  }
}
```

- `reason` (at least 20 characters) and `reviewedBy` are required.
- `maxDistanceM` allows up to that distance and no further; an override that is
  no longer needed fails, so remove it when the stop moves.
- `sharedWith: "<other-stop-id>"` allows two stops on one landmark (say, the
  front and the back of one building).
- `"osm": null` with an override is for a stop with no OSM feature at all. The
  distance can't be measured, so use it rarely; if a location can't be
  verified, cut the stop.

Every build prints the stops that rely on an override, so they stay visible.

## 4b. Render the narrator audio

The app plays pre-recorded narration from the Haunted Sidewalks narrator voice and
falls back to the visitor's device voice (Web Speech) when a city has no audio.
A new city therefore works without this step, but it should not ship without it:

```sh
npm run narration:render -- <city-id>   # writes public/tours/<city-id>/audio/
```

Setup (local Python TTS model and ffmpeg), the voice licence, and the size
budget are in [NARRATION_AUDIO.md](NARRATION_AUDIO.md). Commit the `audio/`
folder with the tour. Any later edit to a stop's `narration` or
`extraStory.text` changes that stop's sentence hashes, and `validate:tours`
fails until you re-run the command. Only the changed stops are re-rendered.

## 5. Validate and build

```sh
npm run validate:tours   # same check the build runs first
npm run build            # validator, typecheck, then vite build
```

The validator prints every problem with its file and JSON path, for example:

```
Tour data validation failed with 1 problem(s):
  - public/tours/new-orleans-fq/tour.json: tour.stops[0].sources: must cite at least 1 source
```

To prove a failure locally, temporarily delete a stop's `sources` or its `lat`
and `lon`, run `npm run build`, and confirm it stops before Vite builds. Restore
the data afterwards.

## 5a. Share image and city page

The build pre-renders a crawlable page for every registry city at `/tours/<city-id>/`
(title, description, walk length, stop list, story excerpt, OG tags) and lists it in
`sitemap.xml` automatically; see `scripts/seo-pages.mjs`. `npm run check:dist` fails if a
city has no page or no share image.

The 1200x630 share image (`public/og/<city-id>.jpg`) is committed, not built in CI. After
adding a city or changing its route, regenerate the images with any local Playwright
install and commit `public/og/`:

```sh
PLAYWRIGHT_MODULE=/path/to/node_modules/playwright/index.js node scripts/generate-share-images.mjs
```

A city without a photo entry in `SHARE_PHOTOS` gets its walking route drawn as the image
(credited to OpenStreetMap contributors). To use a tour photo instead, add an entry that
points at an existing, freely licensed image from that city's `tour.json`; the credit is
read from that entry.

## 6. Deploy and verify

Merge through the normal PR gate. After the Pages deploy, run the post-deploy
checks in [RUNBOOK.md](RUNBOOK.md): for every city in the registry,
`/haunted-walk/tours/<id>/tour.json` and `/haunted-walk/tours/<id>/route.geojson`
must be HTTP 200 and each `route.geojson` must report `metadata.status: "computed"`,
plus `sw.js` and the manifest must be HTTP 200.

## Taking a city offline (FAT-240)

If a shipped tour turns out to be wrong, pull it rather than patch it live:

1. Move `public/tours/<city>/` (and `public/og/<city>.jpg`) out of `public/`,
   e.g. to `archive/offline-tours/<city>/`. Nothing outside `public/` ships.
2. Remove its entry from `cities` in `public/tours/index.json` and add its id to
   the `offline` list there. Old links (`/tours/<city>/`, `?city=<city>`) and a
   remembered choice then show "This tour is temporarily offline while we
   re-check it" and the city picker. The validator rejects an id that is both
   live and offline. The build also writes `dist/_redirects` from that list,
   sending `/tours/<city>/*` to `/?city=<city>` and `/og/<city>.jpg` to the
   site card: the custom domain otherwise keeps serving copies of removed
   files from before the deploy, and a dashboard cache purge does not clear
   them (FAT-240).
3. Regenerate the share images (section 5a) so `og/site.jpg` drops the city.
4. If visitors may hold the bad data in the service-worker cache, bump the
   runtime cache names in `scripts/sw-caches.mjs`, add the old names to
   `RETIRED_CACHES` and to `public/sw-retire-caches.js`, which deletes them when
   the new worker activates. The app never opens a city missing from the
   current registry, even if its data is still cached.

Bringing it back needs the owner's approval first (FAT-282): an offline tour is
rebuilt to the content standard, reviewed, and approved before it goes live
again. The Chief of Staff records the approval in `docs/live-cities.json`. Then
restore the directory and registry entry, remove the id from `offline`, delete
`archive/offline-tours/<city>/`, and regenerate the share images.
`npm run validate:tours` fails if a live city is missing from
`docs/live-cities.json` or still has an archive folder.
The rebuilt city also needs its `data/osm/landmarks/<city-id>.json` (step 4c)
and must pass the claims review.
