import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin, type ResolvedConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import {
  buildSitemap,
  cityHead,
  cityPagePath,
  cityRoot,
  fillTemplate,
  gitCommitDate,
  loadCityData,
  NOT_FOUND_PATH,
  notFoundHead,
  notFoundRoot,
  sharePhotoCredit,
  sitemapLastmods,
  startHead,
  startRoot,
  stripAppScripts,
} from './scripts/seo-pages.mjs'
import { buildRedirectsFile } from './scripts/offline-redirects.mjs'
import {
  AMBIENT_AUDIO_CACHE,
  APP_NAVIGATION_ALLOWLIST,
  OSM_TILES_CACHE,
  RETIRE_SCRIPT,
  TOUR_AUDIO_CACHE,
  TOUR_DATA_CACHE,
  TOUR_IMAGES_CACHE,
} from './scripts/sw-caches.mjs'

/**
 * Cloudflare Pages serves this site from the root of its custom domain. The
 * Vite `base`, the generated service-worker scope, the manifest `start_url`
 * and every in-app URL must all agree on this exact value, or the installed
 * PWA 404s on reload.
 */
const BASE_PATH = '/'

/**
 * FAT-250: the URL the service worker precaches the app shell under and
 * answers every navigation with. It must be a URL that Cloudflare Pages
 * serves with a plain 200: Pages answers `/index.html` with a 308 to `/`, and
 * if the precached copy is ever missing, Workbox falls back to fetching the
 * bound URL from the network. A redirected response to a navigation is a
 * network error in Chrome (ERR_FAILED), so with `/index.html` every city link
 * (`/tours/<id>/`, `/?city=<id>`) broke while `/` still loaded.
 */
const APP_SHELL_URL = BASE_PATH

/**
 * The first city in the shipped registry is the pilot/default city. Its
 * tour.json and route.geojson are precached so the pilot works offline right
 * after the first install; other cities are cached lazily at runtime.
 */
const OSM_TILE_ORIGINS = 'https://tile.openstreetmap.org https://*.tile.openstreetmap.org'

/**
 * Cloudflare Web Analytics (FAT-248). Cloudflare injects its cookieless beacon
 * into every HTML response at the edge. The script loads from
 * static.cloudflareinsights.com and reports page views to cloudflareinsights.com
 * (or same-origin /cdn-cgi/rum, which 'self' already covers). These are the only
 * origins the owner approved beyond OSM tiles; do not widen them.
 */
const CF_ANALYTICS_SCRIPT_ORIGIN = 'https://static.cloudflareinsights.com'
const CF_ANALYTICS_CONNECT_ORIGIN = 'https://cloudflareinsights.com'

/**
 * The production CSP. It is injected at build time rather than written in
 * index.html because Vite's dev server and React Fast Refresh use inline
 * scripts that a strict `script-src 'self'` would block. Production output,
 * which is what GitHub Pages serves, never contains those inline scripts.
 * Leaflet and React both set styles through the DOM API or a stylesheet
 * file, so no `style-src 'unsafe-inline'` is needed; scripts/check-dist-secrets.mjs
 * fails the build if 'unsafe-inline' sneaks back in.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  `script-src 'self' ${CF_ANALYTICS_SCRIPT_ORIGIN}`,
  "style-src 'self'",
  `img-src 'self' data: ${OSM_TILE_ORIGINS}`,
  `connect-src 'self' ${OSM_TILE_ORIGINS} ${CF_ANALYTICS_CONNECT_ORIGIN}`,
  "font-src 'self' data:",
  "media-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  'upgrade-insecure-requests',
].join('; ')

function cspMetaPlugin(): Plugin {
  return {
    name: 'haunted-walk:csp-meta',
    apply: 'build',
    transformIndexHtml(html) {
      return {
        html,
        tags: [
          {
            tag: 'meta',
            attrs: {
              'http-equiv': 'Content-Security-Policy',
              content: CONTENT_SECURITY_POLICY,
            },
            injectTo: 'head-prepend',
          },
        ],
      }
    },
  }
}

/**
 * FAT-213: static, crawlable HTML. The start page gets meta tags and city text
 * from the tour data; after the build, every city gets its own pre-rendered
 * copy of the app shell at /tours/<city-id>/index.html, plus sitemap.xml.
 * See scripts/seo-pages.mjs. The only inline script is the JSON-LD data
 * block (type="application/ld+json", FAT-321): browsers never execute it, so
 * CSP script-src does not apply and the CSP is unchanged.
 */
function seoPagesPlugin(): Plugin {
  let config: ResolvedConfig
  let template: string | null = null
  return {
    name: 'haunted-walk:seo-pages',
    configResolved(resolved) {
      config = resolved
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        template = html
        const cityData = loadCityData(config.publicDir)
        return fillTemplate(html, startHead(cityData), startRoot(cityData))
      },
    },
    closeBundle() {
      if (config.command !== 'build' || !template) return
      const outDir = resolve(config.root, config.build.outDir)
      const cityData = loadCityData(config.publicDir)
      for (const data of cityData) {
        const dir = join(outDir, cityPagePath(data.city.id))
        mkdirSync(dir, { recursive: true })
        const credit = sharePhotoCredit(data.city.id, data.tour)
        writeFileSync(
          join(dir, 'index.html'),
          fillTemplate(template, cityHead(data), cityRoot(data, credit)),
        )
      }
      // FAT-321: each page's <lastmod> is the last commit to its tour data,
      // or the build date where git cannot say (e.g. a shallow clone).
      const buildDate = new Date().toISOString().slice(0, 10)
      const lastmod = sitemapLastmods(
        cityData,
        (files) => gitCommitDate(files, config.root),
        buildDate,
      )
      writeFileSync(join(outDir, 'sitemap.xml'), buildSitemap(cityData, lastmod))
      // FAT-217: with a top-level 404.html, Cloudflare Pages returns a real
      // 404 for unknown paths instead of the start page with 200.
      writeFileSync(
        join(outDir, NOT_FOUND_PATH.slice(1)),
        stripAppScripts(fillTemplate(template, notFoundHead(), notFoundRoot(cityData))),
      )
      // FAT-240: redirect every URL of an offline city (see the script).
      const registry = JSON.parse(
        readFileSync(join(config.publicDir, 'tours', 'index.json'), 'utf8'),
      ) as { offline?: string[] }
      const redirects = buildRedirectsFile(registry.offline)
      if (redirects) writeFileSync(join(outDir, '_redirects'), redirects)
    },
  }
}

export default defineConfig({
  base: BASE_PATH,
  plugins: [
    react(),
    cspMetaPlugin(),
    seoPagesPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      // Registration is explicit in src/main.tsx so the scope is obvious and
      // testable. The plugin still generates sw.js and manifest.webmanifest.
      injectRegister: false,
      includeManifestIcons: false,
      // The manifest icons are precached by the globPatterns below, so
      // `includeManifestIcons` must be false or the plugin would inject them
      // a second time. `includeAssets` stays unset for the same reason, and
      // the generated manifest.webmanifest is added to precache by the plugin.
      manifest: {
        id: BASE_PATH,
        name: 'Haunted Sidewalks',
        short_name: 'Haunted Sidewalks',
        description:
          'Mobile-first self-guided ghost tour: GPS route, walking directions, and narration that starts at each stop.',
        start_url: BASE_PATH,
        scope: BASE_PATH,
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0b0b0f',
        theme_color: '#0b0b0f',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Precache the app shell plus the tiny city registry (index.json).
        // Per-city tour.json/route.geojson are deliberately NOT eagerly
        // precached: that would download every registered city on the first
        // visit and bloat it as cities are added. Instead they are cached on
        // demand below, so a city the walker has opened still loads offline
        // without growing the first visit (see docs/ADD_A_CITY.md).
        globPatterns: [
          '**/*.{js,css,html,svg,png,ico,woff2}',
          'tours/index.json',
          'tours/new-orleans-fq/tour.json',
          'tours/new-orleans-fq/route.geojson',
          // FAT-227: 0.25 s of silence that unlocks the narrator <audio> on
          // the Start tap, so it must work offline too. Narration audio
          // itself is never precached (see the tour-audio rule below).
          'silence.m4a',
        ],
        // Pre-rendered city pages (FAT-213) are for crawlers and link
        // previews; once the service worker is installed, the app shell
        // below serves those URLs and reads the city from the path.
        // The 404 page (FAT-217) is only ever served by Cloudflare Pages.
        globIgnores: ['tours/**/index.html', '404.html'],
        // FAT-250: precache the root index.html under APP_SHELL_URL (see
        // above) and serve navigations from that entry.
        manifestTransforms: [
          (entries) => ({
            manifest: entries.map((entry) =>
              entry.url === 'index.html' ? { ...entry, url: APP_SHELL_URL } : entry,
            ),
            warnings: [],
          }),
        ],
        navigateFallback: APP_SHELL_URL,
        // FAT-217: only real app routes get the app shell; any other path
        // goes to the network and gets the 404 page.
        navigateFallbackAllowlist: APP_NAVIGATION_ALLOWLIST,
        cleanupOutdatedCaches: true,
        // autoUpdate already makes a new worker skip waiting; state it so a
        // returning visitor's old worker is replaced on the next load.
        skipWaiting: true,
        clientsClaim: true,
        // FAT-240: deletes the retired runtime caches on activate.
        importScripts: [RETIRE_SCRIPT],
        runtimeCaching: [
          {
            // Per-city tour data: fetched from the network the first time a
            // city is opened, then served from cache so that city loads
            // offline afterwards. Only opened cities are ever stored.
            urlPattern: ({ url }: { url: URL }) =>
              url.origin === 'https://hauntedsidewalks.com' &&
              url.pathname.includes('/tours/') &&
              (url.pathname.endsWith('.json') || url.pathname.endsWith('.geojson')),
            handler: 'CacheFirst',
            options: {
              cacheName: TOUR_DATA_CACHE,
              expiration: {
                maxEntries: 50,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // Stop images and the start-screen city card photos (FAT-214):
            // same-origin and within the app base only.
            urlPattern: ({ url }: { url: URL }) =>
              url.origin === 'https://hauntedsidewalks.com' &&
              url.pathname.includes('/tours/') &&
              /\.(jpg|jpeg|png|webp)$/i.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: TOUR_IMAGES_CACHE,
              expiration: {
                maxEntries: 80,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // FAT-227 pre-recorded narration. Never precached: a city's files
            // are fetched (and so cached here) only after the walker starts
            // that city's tour (useTour downloadCityAudio), so the first visit
            // does not grow. <audio> asks for byte ranges, so cached files
            // answer Range requests; partial (206) network responses are not
            // stored. ~200-300 files per city, so this keeps a few cities.
            urlPattern: ({ url }: { url: URL }) =>
              url.origin === 'https://hauntedsidewalks.com' &&
              url.pathname.includes('/tours/') &&
              /\.(webm|m4a)$/i.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: TOUR_AUDIO_CACHE,
              rangeRequests: true,
              expiration: {
                maxEntries: 1500,
                maxAgeSeconds: 60 * 60 * 24 * 30,
                purgeOnQuotaError: true,
              },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // FAT-324 ambient loop (public/ambient/). Off by default, so never
            // precached: src/lib/ambient.ts fetches it once in full when the
            // walker turns it on, which stores it here for offline walks.
            urlPattern: ({ url }: { url: URL }) =>
              url.origin === 'https://hauntedsidewalks.com' &&
              url.pathname.startsWith('/ambient/') &&
              /\.(webm|m4a)$/i.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: AMBIENT_AUDIO_CACHE,
              rangeRequests: true,
              expiration: {
                maxEntries: 4,
                maxAgeSeconds: 60 * 60 * 24 * 90,
                purgeOnQuotaError: true,
              },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // OSM tiles are cached only after the user actually views them.
            // Never precache or bulk-prefetch tiles: the OSM tile usage policy
            // forbids bulk downloading, and it would also be expensive on a
            // walker's data plan.
            urlPattern: ({ url }: { url: URL }) =>
              url.hostname === 'tile.openstreetmap.org' ||
              url.hostname.endsWith('.tile.openstreetmap.org'),
            handler: 'CacheFirst',
            options: {
              cacheName: OSM_TILES_CACHE,
              expiration: {
                maxEntries: 250,
                maxAgeSeconds: 60 * 60 * 24 * 7,
              },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  build: {
    target: 'es2020',
  },
})
