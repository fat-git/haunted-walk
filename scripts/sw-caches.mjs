/**
 * Service-worker runtime cache names (FAT-240).
 *
 * Bump the version suffix when cached tour data must stop being served (for
 * example when a city is taken offline), and add the old names to
 * RETIRED_CACHES. public/sw-retire-caches.js deletes the retired caches when
 * the new service worker activates; check:dist fails if the two lists drift.
 */
export const TOUR_DATA_CACHE = 'tour-data-v3'
export const TOUR_IMAGES_CACHE = 'tour-images-v3'
export const OSM_TILES_CACHE = 'osm-tiles'
/** FAT-227 pre-recorded narration, cached per opened city. */
export const TOUR_AUDIO_CACHE = 'tour-audio-v1'
export const RETIRED_CACHES = [
  'tour-data',
  'tour-images',
  // FAT-246: Georgetown and Gettysburg taken offline.
  'tour-data-v2',
  'tour-images-v2',
]
export const RETIRE_SCRIPT = 'sw-retire-caches.js'
