#!/usr/bin/env node
/**
 * Post-build guard for the static bundle. Run in CI after `npm run build`.
 *
 * Three jobs:
 *  1. Fail on key-shaped strings. The app has no keys by design, so anything
 *     key-shaped in `dist/` is either a leak or a bug.
 *  2. Fail if the deployment contract broke: the CSP must ship exactly as
 *     declared in vite.config.ts, and the manifest must keep the
 *     `/haunted-walk/` id, start_url and scope.
 *  3. Execute the built sw.js runtime-cache matchers in Node against sample
 *     URLs (see sw-matchers.mjs) so a matcher that throws inside the service
 *     worker cannot ship.
 *
 * The checks are exported as pure functions so they can be unit-tested without
 * spawning a process. The CLI entry point runs only when this file is invoked
 * directly.
 */

import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkMatchers, checkNavigationFallback } from './sw-matchers.mjs'
import { RETIRED_CACHES, RETIRE_SCRIPT } from './sw-caches.mjs'

const DIST = 'dist'
const BASE_PATH = '/'

// The production CSP contract, mirrored from vite.config.ts. check:dist fails
// if dist/index.html ships any directive whose value differs from this.
const CSP_CONTRACT = {
  'default-src': "'self'",
  // Cloudflare Web Analytics beacon (FAT-248).
  'script-src': "'self' https://static.cloudflareinsights.com",
  'style-src': "'self'",
  'img-src':
    "'self' data: https://tile.openstreetmap.org https://*.tile.openstreetmap.org",
  'connect-src':
    "'self' https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://cloudflareinsights.com",
  'font-src': "'self' data:",
  'media-src': "'self'",
  'worker-src': "'self'",
  'manifest-src': "'self'",
  'object-src': "'none'",
  'base-uri': "'self'",
  'form-action': "'none'",
  'upgrade-insecure-requests': '',
}

// AWS secret access keys are 40 base64-ish chars. The keyword anchor (`aws`)
// keeps bare base64 hashes in the bundle from matching; the separator segment
// lets the pattern cross `=`, `:`, space and wrapping quotes that real leak
// shapes use (env files, JSON, YAML, minified JS).
//
// The leading `\b` word boundary was dropped so that `VITE_AWS_SECRET_ACCESS_KEY`,
// `MY_AWS_SECRET_ACCESS_KEY` and other prefixed variants are caught (they were
// previously missed because `_` is a word character and `\b` fails before `aws`).
// The separator budget was widened from 3 to 6 and `\\` was added to handle
// space-before-colon (`"aws_secret_access_key" : "…"`) and JSON-escaped-in-string
// backslash (`\"aws…\":\"…\"`) shapes that the original 3-char budget missed.
const AWS_SECRET_PATTERN =
  /aws[\w.-]{0,20}['":=\s\\]{0,6}["']?[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+])/gi

const SECRET_PATTERNS = [
  ['private key block', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/g],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})\b/g],
  ['AWS access key id', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['AWS secret access key', AWS_SECRET_PATTERN],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ['Google OAuth client secret', /\bGOCSPX-[A-Za-z0-9_-]{20,}\b/g],
  ['Slack token', /\bxox[abprs]-[0-9A-Za-z-]{10,}/g],
  ['OpenAI/OpenRouter key', /\bsk-(?:or-)?[A-Za-z0-9_-]{20,}/g],
  ['Stripe secret key', /\b(?:sk|rk)_live_[0-9A-Za-z]{16,}/g],
  ['JWT', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g],
  ['token in URL', /\b[a-z0-9_-]{0,20}token=[A-Za-z0-9._%~+-]{16,}/gi],
]

// Markdown docs and extensionless files (e.g. LICENSE, README without a
// suffix) ship in the repo and are easy to overlook; scan them too.
const TEXT_EXTENSIONS = /\.(?:html|js|mjs|css|json|webmanifest|svg|txt|map|md)$/i

/**
 * Scan a single block of text for secret patterns. Returns failure messages
 * (never the matched value itself).
 */
export function scanSecrets(text) {
  const failures = []
  for (const [label, pattern] of SECRET_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      failures.push(`${label} found (${match[0].length} chars)`)
    }
  }
  return failures
}

/**
 * Parse a CSP header string into a map of directive name -> array of values.
 * Duplicate directives are flagged with a __duplicate marker.
 */
export function parseCspDirectives(cspString) {
  const directives = new Map()
  for (const raw of cspString.split(';')) {
    const directive = raw.trim()
    if (!directive) continue
    const parts = directive.split(/\s+/)
    const name = parts[0]
    if (!name) continue
    const values = parts.slice(1)
    if (directives.has(name)) {
      directives.set(name, { __duplicate: true, values })
    } else {
      directives.set(name, values)
    }
  }
  return directives
}

/**
 * Check the CSP in an HTML string against CSP_CONTRACT. Returns failure
 * messages.
 */
export function checkCSP(html) {
  const failures = []
  // Vite escapes quotes in the injected attribute, e.g. &#39;self&#39;.
  const unescaped = html.replaceAll('&#39;', "'")
  const match = unescaped.match(
    /<meta[^>]+http-equiv=["']Content-Security-Policy["'][^>]+content="([^"]+)"/i,
  )
  if (!match) {
    failures.push('dist/index.html has no Content-Security-Policy meta tag')
    return failures
  }
  const csp = match[1]
  const actual = parseCspDirectives(csp)

  // Unknown / extra directives.
  for (const [name] of actual) {
    if (!(name in CSP_CONTRACT)) {
      failures.push(`CSP has unknown directive ${name}`)
    }
  }

  // Duplicate directives.
  for (const [name, value] of actual) {
    if (value && value.__duplicate) {
      failures.push(`CSP directive ${name} is duplicated`)
    }
  }

  // Every contract directive must be present with an exact value.
  for (const [name, expectedValue] of Object.entries(CSP_CONTRACT)) {
    if (!actual.has(name)) {
      failures.push(`CSP is missing directive ${name}`)
      continue
    }
    const actualValue = actual.get(name)
    if (actualValue && actualValue.__duplicate) continue // already reported
    const actualStr = actualValue.join(' ')
    if (actualStr !== expectedValue) {
      failures.push(`CSP ${name} is "${actualStr}", expected "${expectedValue}"`)
    }
  }

  return failures
}

/**
 * Check the manifest object against the deployment contract. Returns failure
 * messages.
 */
export function checkManifest(manifest) {
  const failures = []
  if (manifest.id !== BASE_PATH) {
    failures.push(`manifest id is ${JSON.stringify(manifest.id)}, expected ${BASE_PATH}`)
  }
  if (manifest.start_url !== BASE_PATH) {
    failures.push(
      `manifest start_url is ${JSON.stringify(
        manifest.start_url,
      )}, expected ${BASE_PATH}`,
    )
  }
  if (manifest.scope !== BASE_PATH) {
    failures.push(
      `manifest scope is ${JSON.stringify(manifest.scope)}, expected ${BASE_PATH}`,
    )
  }
  return failures
}

/**
 * FAT-250: navigations are answered from the precached app shell, bound with
 * createHandlerBoundToURL. If that precache entry is ever missing, Workbox
 * fetches the bound URL from the network instead. Cloudflare Pages answers
 * `/index.html` (and any `*.html`) with a 308, and Chrome rejects a
 * redirected response to a navigation with ERR_FAILED, so the bound URL must
 * be one Pages serves directly: `/` (precached as url:"/").
 */
export function checkAppShell(sw) {
  const failures = []
  const bound = [...sw.matchAll(/createHandlerBoundToURL\("([^"]*)"\)/g)].map((m) => m[1])
  if (bound.length !== 1) {
    failures.push(
      `service worker must answer navigations from exactly one precached app shell (found ${bound.length})`,
    )
    return failures
  }
  const [url] = bound
  if (url !== '/') {
    failures.push(
      `service worker navigation fallback is "${url}", not "/"; Cloudflare Pages redirects it, so a precache miss turns every city link into ERR_FAILED`,
    )
  }
  if (!sw.includes(`url:"${url}"`)) {
    failures.push(`service worker navigation fallback "${url}" is not precached`)
  }
  if (sw.includes('url:"index.html"')) {
    failures.push(
      'service worker precaches index.html under its own URL; precache it as "/" (FAT-250)',
    )
  }
  return failures
}

/**
 * Check the service worker source for required/forbidden content. Returns
 * failure messages.
 */
export function checkServiceWorker(sw) {
  const failures = []
  failures.push(...checkAppShell(sw))
  if (!sw.includes('osm-tiles')) {
    failures.push('service worker has no runtime cache for OpenStreetMap tiles')
  }
  if (sw.includes('tours/README.md')) {
    failures.push('service worker precache must not include tours/README.md')
  }
  if (!sw.includes('clientsClaim')) {
    failures.push(
      'service worker does not claim clients; first-install offline would fail',
    )
  }
  for (const required of ['tour.json', 'route.geojson']) {
    if (!new RegExp(`url:"tours/[^"/]+/${required.replace('.', '\\.')}"`).test(sw)) {
      failures.push(`service worker does not precache the default city's ${required}`)
    }
  }
  if (sw.includes('url:"http')) {
    failures.push('service worker precache must not include cross-origin URLs')
  }
  // Duplicate precache entries waste the first-load cache and can break
  // `precacheAndRoute` bookkeeping; vite.config.ts globs must stay disjoint
  // from the plugin's automatic manifest/icon entries.
  const precacheUrls = [...sw.matchAll(/url:"([^"]+)"/g)].map((m) => m[1])
  const duplicates = precacheUrls.filter((url, i) => precacheUrls.indexOf(url) !== i)
  if (duplicates.length > 0) {
    failures.push(
      `service worker precache has duplicate URLs: ${[...new Set(duplicates)].join(', ')}`,
    )
  }
  // Matchers are serialized with toString(), so any outer-scope reference only
  // blows up inside the SW.
  for (const problem of checkMatchers(sw)) {
    failures.push(`service worker matcher: ${problem}`)
  }
  // FAT-240: a returning visitor's old worker must be replaced on the next
  // load, and the new one must delete the retired tour-data caches.
  if (!sw.includes('skipWaiting')) {
    failures.push('service worker does not skip waiting; old workers would linger')
  }
  if (!sw.includes(`importScripts("${RETIRE_SCRIPT}")`)) {
    failures.push(`service worker does not import ${RETIRE_SCRIPT}`)
  }
  // FAT-217: the app shell must only answer real app routes, so unknown paths
  // reach the network and get the 404 page.
  for (const problem of checkNavigationFallback(sw)) {
    failures.push(`service worker: ${problem}`)
  }
  for (const name of RETIRED_CACHES) {
    if (sw.includes(`cacheName:"${name}"`)) {
      failures.push(`service worker still writes to the retired "${name}" cache`)
    }
  }
  return failures
}

/**
 * FAT-240: every offline city's old URLs must be redirected by dist/_redirects,
 * and no offline city may still have files in dist/.
 */
export function checkOfflineRedirects(redirects, offlineIds, distDir = DIST) {
  const failures = []
  const rules = new Set(redirects.split('\n').map((line) => line.trim()))
  for (const id of offlineIds) {
    for (const rule of [
      `/tours/${id} /?city=${id} 302`,
      `/tours/${id}/* /?city=${id} 302`,
      `/og/${id}.jpg /og/site.jpg 302`,
    ]) {
      if (!rules.has(rule))
        failures.push(`_redirects is missing "${rule}" for offline city ${id}`)
    }
    if (
      existsSync(join(distDir, 'tours', id)) ||
      existsSync(join(distDir, 'og', `${id}.jpg`))
    ) {
      failures.push(`offline city ${id} still has files in dist/`)
    }
  }
  return failures
}

/** The retire script must delete every retired cache name (FAT-240). */
export function checkRetireScript(source) {
  const failures = []
  if (!source.includes('caches.delete')) {
    failures.push(`${RETIRE_SCRIPT} does not delete any cache`)
  }
  for (const name of RETIRED_CACHES) {
    if (!source.includes(`'${name}'`)) {
      failures.push(`${RETIRE_SCRIPT} does not delete the retired "${name}" cache`)
    }
  }
  return failures
}

const SITE_ORIGIN = 'https://hauntedsidewalks.com'

/**
 * FAT-213: every crawlable page (start page and each /tours/<id>/ page) must
 * carry absolute share-image URLs, its own canonical URL, real text in #root,
 * and the same CSP as the app. Returns failure messages.
 */
export function checkSeoPage(html, path) {
  const failures = []
  const where = path === '/' ? 'start page' : path
  for (const name of ['og:image', 'twitter:image']) {
    const attr = name.startsWith('og:') ? 'property' : 'name'
    const match = new RegExp(`<meta ${attr}="${name}" content="([^"]*)"`).exec(html)
    if (!match) failures.push(`${where}: missing ${name}`)
    else if (!match[1].startsWith(`${SITE_ORIGIN}/`))
      failures.push(`${where}: ${name} is not an absolute ${SITE_ORIGIN} URL`)
  }
  if (!html.includes(`<link rel="canonical" href="${SITE_ORIGIN}${path}" />`)) {
    failures.push(`${where}: canonical URL is not ${SITE_ORIGIN}${path}`)
  }
  if (!/<div id="root"><main class="prerender">[\s\S]*?<h1>/.test(html)) {
    failures.push(`${where}: #root has no pre-rendered text`)
  }
  if (html.includes('<!--seo:')) failures.push(`${where}: unfilled seo placeholder`)
  for (const message of checkJsonLd(html)) failures.push(`${where}: ${message}`)
  for (const message of checkCSP(html)) failures.push(`${where}: ${message}`)
  return failures
}

/**
 * FAT-321: each crawlable page has exactly one JSON-LD block that parses, and
 * every inline script is such a data block. Browsers do not execute
 * type="application/ld+json", so CSP script-src does not apply to it; an
 * inline script of any other type would be blocked by the CSP.
 */
export function checkJsonLd(html) {
  const failures = []
  const inline = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter(
    ([, attrs]) => !/\bsrc=/.test(attrs),
  )
  const blocks = []
  for (const [, attrs, body] of inline) {
    if (!/\btype="application\/ld\+json"/.test(attrs)) {
      failures.push('has an inline script that is not application/ld+json')
      continue
    }
    try {
      blocks.push(JSON.parse(body))
    } catch {
      failures.push('has a JSON-LD block that is not valid JSON')
    }
  }
  if (inline.length !== 1) {
    failures.push(`has ${inline.length} JSON-LD blocks, expected 1`)
  } else if (blocks[0] && blocks[0]['@context'] !== 'https://schema.org') {
    failures.push('JSON-LD @context is not https://schema.org')
  }
  return failures
}

/**
 * FAT-217: dist/404.html is what Cloudflare Pages serves, with status 404, for
 * any unknown path. It must say "not found", stay out of search results, keep
 * the CSP, and not boot the app (React would replace the text with the start
 * screen).
 */
export function checkNotFoundPage(html) {
  const failures = []
  if (!/<h1>Page not found<\/h1>/.test(html))
    failures.push('404.html: no "Page not found" heading')
  if (!html.includes('<meta name="robots" content="noindex" />')) {
    failures.push('404.html: missing robots noindex')
  }
  if (html.includes('rel="canonical"'))
    failures.push('404.html: must not have a canonical URL')
  if (/<script\b/.test(html)) failures.push('404.html: must not load the app script')
  if (!html.includes('href="/"')) failures.push('404.html: no link to the start page')
  if (html.includes('<!--seo:')) failures.push('404.html: unfilled seo placeholder')
  for (const message of checkCSP(html)) failures.push(`404.html: ${message}`)
  return failures
}

/** Sitemap must list the start page and exactly the given city ids. */
export function checkSitemap(xml, cityIds) {
  const failures = []
  const locs = [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1])
  const expected = [
    `${SITE_ORIGIN}/`,
    ...cityIds.map((id) => `${SITE_ORIGIN}/tours/${id}/`),
  ]
  for (const url of expected) {
    if (!locs.includes(url)) failures.push(`sitemap.xml is missing ${url}`)
  }
  if (locs.length !== expected.length) {
    failures.push(`sitemap.xml lists ${locs.length} URLs, expected ${expected.length}`)
  }
  return failures
}

function walk(dir) {
  const files = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      files.push(...walk(full))
    } else {
      files.push(full)
    }
  }
  return files
}

function isTextFile(file) {
  if (TEXT_EXTENSIONS.test(file)) return true
  // Extensionless file (e.g. `LICENSE`, `CNAME`).
  return !/\.[A-Za-z0-9]+$/.test(file)
}

function main() {
  if (!existsSync(DIST)) {
    console.error(`check-dist: ${DIST}/ does not exist; run \`npm run build\` first.`)
    process.exit(1)
  }

  const files = walk(DIST)
  const failures = []

  for (const file of files) {
    if (!isTextFile(file)) continue
    const text = readFileSync(file, 'utf8')
    for (const message of scanSecrets(text)) {
      failures.push(`check-dist: ${message} in ${relative(DIST, file)}`)
    }
  }

  const indexHtml = join(DIST, 'index.html')
  if (!existsSync(indexHtml)) {
    failures.push('check-dist: dist/index.html is missing')
  } else {
    const html = readFileSync(indexHtml, 'utf8')
    if (!html.includes(`${BASE_PATH}assets/`)) {
      failures.push(
        `check-dist: dist/index.html does not reference assets from ${BASE_PATH}`,
      )
    }
    for (const message of checkSeoPage(html, '/')) {
      failures.push(`check-dist: ${message}`)
    }
  }

  const registryPath = join(DIST, 'tours', 'index.json')
  let cityIds = []
  let offlineIds = []
  if (!existsSync(registryPath)) {
    failures.push('check-dist: dist/tours/index.json is missing')
  } else {
    const registry = JSON.parse(readFileSync(registryPath, 'utf8'))
    cityIds = registry.cities.map((city) => city.id)
    offlineIds = Array.isArray(registry.offline) ? registry.offline : []
  }
  const redirectsPath = join(DIST, '_redirects')
  const redirects = existsSync(redirectsPath) ? readFileSync(redirectsPath, 'utf8') : ''
  for (const message of checkOfflineRedirects(redirects, offlineIds)) {
    failures.push(`check-dist: ${message}`)
  }
  for (const id of cityIds) {
    const pagePath = join(DIST, 'tours', id, 'index.html')
    if (!existsSync(pagePath)) {
      failures.push(`check-dist: ${relative(DIST, pagePath)} is missing`)
      continue
    }
    for (const message of checkSeoPage(readFileSync(pagePath, 'utf8'), `/tours/${id}/`)) {
      failures.push(`check-dist: ${message}`)
    }
    if (!existsSync(join(DIST, 'og', `${id}.jpg`))) {
      failures.push(`check-dist: og/${id}.jpg share image is missing`)
    }
  }
  if (!existsSync(join(DIST, 'og', 'site.jpg'))) {
    failures.push('check-dist: og/site.jpg share image is missing')
  }

  const notFoundPath = join(DIST, '404.html')
  if (!existsSync(notFoundPath)) {
    failures.push('check-dist: dist/404.html is missing (unknown URLs would return 200)')
  } else {
    for (const message of checkNotFoundPage(readFileSync(notFoundPath, 'utf8'))) {
      failures.push(`check-dist: ${message}`)
    }
  }

  const sitemapPath = join(DIST, 'sitemap.xml')
  if (!existsSync(sitemapPath)) {
    failures.push('check-dist: dist/sitemap.xml is missing')
  } else {
    for (const message of checkSitemap(readFileSync(sitemapPath, 'utf8'), cityIds)) {
      failures.push(`check-dist: ${message}`)
    }
  }

  const robotsPath = join(DIST, 'robots.txt')
  if (
    !existsSync(robotsPath) ||
    !readFileSync(robotsPath, 'utf8').includes(`Sitemap: ${SITE_ORIGIN}/sitemap.xml`)
  ) {
    failures.push('check-dist: dist/robots.txt is missing or has no Sitemap line')
  }

  const manifestPath = join(DIST, 'manifest.webmanifest')
  if (!existsSync(manifestPath)) {
    failures.push('check-dist: dist/manifest.webmanifest is missing')
  } else {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    for (const message of checkManifest(manifest)) {
      failures.push(`check-dist: ${message}`)
    }
  }

  const serviceWorker = join(DIST, 'sw.js')
  if (!existsSync(serviceWorker)) {
    failures.push('check-dist: dist/sw.js is missing')
  } else {
    const sw = readFileSync(serviceWorker, 'utf8')
    for (const message of checkServiceWorker(sw)) {
      failures.push(`check-dist: ${message}`)
    }
  }

  const retireScript = join(DIST, RETIRE_SCRIPT)
  if (!existsSync(retireScript)) {
    failures.push(`check-dist: dist/${RETIRE_SCRIPT} is missing`)
  } else {
    for (const message of checkRetireScript(readFileSync(retireScript, 'utf8'))) {
      failures.push(`check-dist: ${message}`)
    }
  }

  if (failures.length > 0) {
    for (const message of failures) {
      console.error(`FAIL: ${message}`)
    }
    console.error(`\ncheck-dist: ${failures.length} problem(s) found.`)
    process.exit(1)
  }

  console.log(`check-dist: OK (${files.length} files scanned)`)
}

if (pathToFileURL(process.argv[1]).href === import.meta.url) {
  main()
}
