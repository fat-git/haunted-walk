# Bad-tour fixtures (FAT-245)

Verbatim copies of tours that were taken offline in FAT-240 because they were
wrong. They are test data only: never ship, edit or "fix" them. The tests in
`scripts/bad-tour-fixtures.test.mjs` prove that each FAT-245 validator check
fails on them.

- `salem-ma/tour.json`, `charleston-sc/tour.json`, `savannah-ga/tour.json`:
  copied from `archive/offline-tours/` (main @ fd39ca2).
- `salem-ma/landmarks.json`, `charleston-sc/landmarks.json`: real
  OpenStreetMap landmark elements for the stops these tours named, fetched with
  `node scripts/fetch-landmarks.mjs <city> <path>`. Stops whose landmark was not
  identified are left out on purpose, so the "no landmark entry" error is
  covered too. OSM data is © OpenStreetMap contributors, ODbL.
