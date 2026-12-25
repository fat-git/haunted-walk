/*
 * FAT-240: loaded into the generated service worker with importScripts (see
 * vite.config.ts). The runtime tour caches were renamed to "-v2" when four
 * city tours were taken offline; on activate, delete the old caches so a
 * returning visitor's 30-day CacheFirst copies of the removed tour data are
 * gone. FAT-246 bumped them to "-v3" when Georgetown and Gettysburg
 * were taken offline.
 * Keep this list in sync with RETIRED_CACHES in scripts/sw-caches.mjs.
 */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all(
      ['tour-data', 'tour-images', 'tour-data-v2', 'tour-images-v2'].map((name) =>
        caches.delete(name),
      ),
    ),
  )
})
