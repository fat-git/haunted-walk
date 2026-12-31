/*
 * FAT-240: loaded into the generated service worker with importScripts (see
 * vite.config.ts). The runtime tour caches were renamed to "-v2" when four
 * city tours were taken offline; on activate, delete the old caches so a
 * returning visitor's 30-day CacheFirst copies of the removed tour data are
 * gone. FAT-246 bumped them to "-v3" when Georgetown and Gettysburg
 * were taken offline, and FAT-282 to "-v4" when Gettysburg, Georgetown and
 * San Antonio were taken offline again.
 * Keep this list in sync with RETIRED_CACHES in scripts/sw-caches.mjs.
 */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all(
      [
        'tour-data',
        'tour-images',
        'tour-data-v2',
        'tour-images-v2',
        'tour-data-v3',
        'tour-images-v3',
      ].map((name) => caches.delete(name)),
    ),
  )
})

/*
 * chickennuggets.win was the main address before hauntedsidewalks.com. The old
 * worker answers visits from its own cache, so returning visitors there would
 * never reach the redirect to the new address. On the old address this script
 * (which runs before Workbox adds its listeners) keeps Workbox out, empties the
 * caches and removes the worker; the next visit then goes to the network and is
 * redirected. The Cloudflare redirect must leave /sw.js,
 * /sw-retire-caches.js and /workbox-*.js alone, or the old worker never
 * updates and those visitors stay on the old address.
 */
if (self.location.hostname === 'chickennuggets.win') {
  self.addEventListener('install', (event) => {
    event.stopImmediatePropagation()
    self.skipWaiting()
  })
  self.addEventListener('activate', (event) => {
    event.stopImmediatePropagation()
    event.waitUntil(
      caches
        .keys()
        .then((names) => Promise.all(names.map((name) => caches.delete(name))))
        .then(() => self.registration.unregister()),
    )
  })
  self.addEventListener('fetch', (event) => event.stopImmediatePropagation())
}
