/**
 * Service-worker runtime cache names (FAT-240).
 *
 * Bump the version suffix when cached tour data must stop being served (for
 * example when a city is taken offline), and add the old names to
 * RETIRED_CACHES. public/sw-retire-caches.js deletes the retired caches when
 * the new service worker activates; check:dist fails if the two lists drift.
 */
export const TOUR_DATA_CACHE = 'tour-data-v4'
export const TOUR_IMAGES_CACHE = 'tour-images-v4'
export const OSM_TILES_CACHE = 'osm-tiles'
/** FAT-227 pre-recorded narration, cached per opened city. */
export const TOUR_AUDIO_CACHE = 'tour-audio-v1'
/** FAT-324 optional ambient loop, cached once the walker turns it on. */
export const AMBIENT_AUDIO_CACHE = 'ambient-audio-v1'
export const RETIRED_CACHES = [
  'tour-data',
  'tour-images',
  // FAT-246: Georgetown and Gettysburg taken offline.
  'tour-data-v2',
  'tour-images-v2',
  // FAT-282: Gettysburg, Georgetown and San Antonio taken offline again after
  // PRs #99-#101 relisted them without approval.
  'tour-data-v3',
  'tour-images-v3',
]
export const RETIRE_SCRIPT = 'sw-retire-caches.js'

/**
 * FAT-217: the only navigations the service worker answers with the app shell
 * (index.html). Workbox tests these against pathname + search. Any other path
 * goes to the network, so it gets the real 404 page (dist/404.html) instead of
 * the start screen. Keep in step with cityIdFromLocation in src/lib/loadTour.ts.
 */
export const APP_NAVIGATION_ALLOWLIST = [
  /^\/(?:index\.html)?(?:\?.*)?$/,
  /^\/tours\/[a-z0-9-]+\/?(?:index\.html)?(?:\?.*)?$/,
]
