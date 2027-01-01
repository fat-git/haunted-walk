import { describe, expect, it } from 'vitest'
import { spawnSync } from 'child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  scanSecrets,
  checkCSP,
  checkManifest,
  checkServiceWorker,
  checkRetireScript,
  checkOfflineRedirects,
  checkJsonLd,
  checkSeoPage,
  checkSitemap,
  checkNotFoundPage,
  parseCspDirectives,
} from './check-dist-secrets.mjs'
import { APP_NAVIGATION_ALLOWLIST } from './sw-caches.mjs'

const BASE_PATH = '/'

// Assemble the 40-char leak value at runtime so the test source never
// contains a gitleaks-matchable 40-char base64 shape.
const SECRET_VALUE = ['ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmn'].join('')
const OSM = 'https://tile.openstreetmap.org https://*.tile.openstreetmap.org'
const CF_SCRIPT = 'https://static.cloudflareinsights.com'
const CF_CONNECT = 'https://cloudflareinsights.com'

const VALID_CSP = [
  "default-src 'self'",
  `script-src 'self' ${CF_SCRIPT}`,
  "style-src 'self'",
  `img-src 'self' data: ${OSM}`,
  `connect-src 'self' ${OSM} ${CF_CONNECT}`,
  "font-src 'self' data:",
  "media-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  'upgrade-insecure-requests',
].join('; ')

function htmlWithCsp(csp) {
  return `<html><head><meta http-equiv="Content-Security-Policy" content="${csp}"></head><body></body></html>`
}

describe('scanSecrets — AWS secret access key (Security F1 / QA 3)', () => {
  it.each([
    [`AWS_SECRET_ACCESS_KEY="${SECRET_VALUE}"`, 'quoted env'],
    [`AWS_SECRET_ACCESS_KEY=${SECRET_VALUE}`, 'unquoted env'],
    [`aws_secret_access_key="${SECRET_VALUE}"`, 'lowercase quoted env'],
    [`aws_secret_access_key: "${SECRET_VALUE}"`, 'YAML quoted'],
    [`aws_secret_access_key: ${SECRET_VALUE}`, 'YAML unquoted'],
    [`{awsSecretAccessKey:"${SECRET_VALUE}"}`, 'minified JS camelCase'],
    [`"aws_secret_access_key": "${SECRET_VALUE}"`, 'pretty JSON'],
    [`"aws_secret_access_key":"${SECRET_VALUE}"`, 'minified JSON'],
    [`AWS_SECRET_ACCESS_KEY='${SECRET_VALUE}'`, 'single-quoted env'],
    [`aws_secret_access_key ${SECRET_VALUE}`, 'space separator'],
    [`aws_secret_access_key${SECRET_VALUE}`, 'no separator'],
    [`VITE_AWS_SECRET_ACCESS_KEY="${SECRET_VALUE}"`, 'VITE-prefixed env'],
    [`MY_AWS_SECRET_ACCESS_KEY="${SECRET_VALUE}"`, 'MY-prefixed env'],
    [`"VITE_AWS_SECRET_ACCESS_KEY":"${SECRET_VALUE}"`, 'VITE-prefixed JSON'],
    [`"aws_secret_access_key":${SECRET_VALUE}`, 'space before colon'],
    [`"aws_secret_access_key" : "${SECRET_VALUE}"`, 'space around colon'],
    [`["aws_secret_access_key":"${SECRET_VALUE}"]`, 'JSON-escaped-in-string'],
  ])('detects %s', (text) => {
    const failures = scanSecrets(text)
    expect(failures.length).toBeGreaterThan(0)
    // Never print the candidate value itself.
    expect(failures.some((f) => f.includes(SECRET_VALUE))).toBe(false)
  })

  it.each([
    [`AWS_SECRET_ACCESS_KEY=`, 'empty value'],
    [`AWS_SECRET_ACCESS_KEY=${SECRET_VALUE.slice(0, 39)}`, '39 chars'],
    [`AWS_SECRET_ACCESS_KEY=${SECRET_VALUE}x`, '41 chars (bounded by lookahead)'],
    [`sha256=${SECRET_VALUE}`, 'sha256 hash has no aws anchor'],
    [`bare ${SECRET_VALUE} hash`, 'bare base64 without aws anchor'],
    ['just some ordinary text', 'clean text'],
  ])('stays silent on %s', (text) => {
    expect(scanSecrets(text)).toEqual([])
  })

  it('is case-insensitive', () => {
    const failures = scanSecrets(`Aws_Secret_Access_Key="${SECRET_VALUE}"`)
    expect(failures.length).toBeGreaterThan(0)
  })

  it('returns multiple failures for multiple leaks', () => {
    const text = `AWS_SECRET_ACCESS_KEY="${SECRET_VALUE}"\naws_secret_access_key="${SECRET_VALUE}"`
    expect(scanSecrets(text).length).toBeGreaterThan(1)
  })
})

describe('parseCspDirectives', () => {
  it('splits a valid CSP into directives and values', () => {
    const directives = parseCspDirectives(VALID_CSP)
    expect(directives.get('img-src')).toEqual([
      "'self'",
      'data:',
      'https://tile.openstreetmap.org',
      'https://*.tile.openstreetmap.org',
    ])
    expect(directives.get('upgrade-insecure-requests')).toEqual([])
  })

  it('flags duplicate directives', () => {
    const directives = parseCspDirectives("script-src 'self'; script-src 'self'")
    const value = directives.get('script-src')
    expect(value && value.__duplicate).toBe(true)
  })
})

describe('checkCSP — exact directive equality (QA 1)', () => {
  it('passes a valid CSP with all 13 directives', () => {
    expect(checkCSP(htmlWithCsp(VALID_CSP))).toEqual([])
  })

  it('fails on img-src superset with an evil origin', () => {
    const csp = VALID_CSP.replace(
      `img-src 'self' data: ${OSM}`,
      `img-src 'self' data: ${OSM} https://evil.example.com`,
    )
    const failures = checkCSP(htmlWithCsp(csp))
    expect(failures.length).toBeGreaterThan(0)
    expect(failures[0]).toMatch(/CSP img-src is /)
    expect(failures[0]).toMatch(/expected /)
    expect(failures.some((f) => f.includes('https://evil.example.com'))).toBe(true)
  })

  it('fails on connect-src superset with an evil origin', () => {
    const csp = VALID_CSP.replace(
      `connect-src 'self' ${OSM} ${CF_CONNECT}`,
      `connect-src 'self' ${OSM} ${CF_CONNECT} https://evil.example.com`,
    )
    const failures = checkCSP(htmlWithCsp(csp))
    expect(failures.length).toBeGreaterThan(0)
    expect(failures[0]).toMatch(/CSP connect-src is /)
  })

  it('fails when a directive is dropped', () => {
    const csp = VALID_CSP.replace(`; script-src 'self' ${CF_SCRIPT}`, '')
    const failures = checkCSP(htmlWithCsp(csp))
    expect(failures.some((f) => f.includes('missing directive script-src'))).toBe(true)
  })

  it('fails on an unknown directive', () => {
    const csp = `${VALID_CSP}; foo-src 'self'`
    const failures = checkCSP(htmlWithCsp(csp))
    expect(failures.some((f) => f.includes('unknown directive foo-src'))).toBe(true)
  })

  it('fails on a duplicate directive', () => {
    const csp = `${VALID_CSP}; script-src 'self'`
    const failures = checkCSP(htmlWithCsp(csp))
    expect(failures.some((f) => f.includes('duplicated'))).toBe(true)
  })

  it('fails when a directive value is changed', () => {
    const csp = VALID_CSP.replace("object-src 'none'", "object-src 'self'")
    const failures = checkCSP(htmlWithCsp(csp))
    expect(failures.some((f) => f.includes('CSP object-src is'))).toBe(true)
  })

  it('fails when there is no CSP meta tag', () => {
    const failures = checkCSP('<html><head></head><body></body></html>')
    expect(failures.some((f) => f.includes('no Content-Security-Policy meta tag'))).toBe(
      true,
    )
  })

  it('unescapes HTML entities (&#39;) before matching', () => {
    const escaped = VALID_CSP.replaceAll("'", '&#39;')
    expect(checkCSP(htmlWithCsp(escaped))).toEqual([])
  })
})

describe('checkManifest — deployment contract', () => {
  it('passes a valid manifest', () => {
    expect(
      checkManifest({ id: BASE_PATH, start_url: BASE_PATH, scope: BASE_PATH }),
    ).toEqual([])
  })

  it('fails on manifest id drift', () => {
    const failures = checkManifest({
      id: '/wrong/',
      start_url: BASE_PATH,
      scope: BASE_PATH,
    })
    expect(failures.some((f) => f.includes('manifest id is'))).toBe(true)
  })

  it('fails on manifest start_url drift', () => {
    const failures = checkManifest({
      id: BASE_PATH,
      start_url: '/wrong/',
      scope: BASE_PATH,
    })
    expect(failures.some((f) => f.includes('manifest start_url is'))).toBe(true)
  })

  it('fails on manifest scope drift', () => {
    const failures = checkManifest({
      id: BASE_PATH,
      start_url: BASE_PATH,
      scope: '/wrong/',
    })
    expect(failures.some((f) => f.includes('manifest scope is'))).toBe(true)
  })
})

const ALLOWLIST_SOURCE = `[${APP_NAVIGATION_ALLOWLIST.map(String).join(',')}]`
const NAVIGATION_ROUTE = `e.registerRoute(new e.NavigationRoute(e.createHandlerBoundToURL("/"),{allowlist:${ALLOWLIST_SOURCE}}))`

// Mirrors the shape of a built Workbox sw.js: precache manifest, clientsClaim,
// the app-shell navigation route, and the self-contained runtime-cache matchers.
const SW_WRAP = (body) => `define(["./workbox-x"],function(e){"use strict";${body}})`
const SW_MATCHERS =
  `e.registerRoute(({url:a,sameOrigin:s})=>s&&a.pathname.startsWith("/tours/")&&(a.pathname.endsWith(".json")||a.pathname.endsWith(".geojson")),new e.NetworkFirst({cacheName:"tour-data-v4"}),"GET"),` +
  `e.registerRoute(({url:a,sameOrigin:s})=>s&&a.pathname.startsWith("/tours/")&&/\\.(jpg|jpeg|png|webp)$/i.test(a.pathname),new e.CacheFirst({cacheName:"tour-images-v4"}),"GET"),` +
  `e.registerRoute(({url:a,sameOrigin:s})=>s&&a.pathname.startsWith("/tours/")&&/\\.(webm|m4a)$/i.test(a.pathname),new e.CacheFirst({cacheName:"tour-audio-v1"}),"GET"),` +
  `e.registerRoute(({url:a,sameOrigin:s})=>s&&a.pathname.startsWith("/ambient/")&&/\\.(webm|m4a)$/i.test(a.pathname),new e.CacheFirst({cacheName:"ambient-audio-v1"}),"GET"),` +
  `e.registerRoute(({url:a})=>"tile.openstreetmap.org"===a.hostname||a.hostname.endsWith(".tile.openstreetmap.org"),new e.CacheFirst({cacheName:"osm-tiles"}),"GET"),` +
  NAVIGATION_ROUTE
const VALID_SW = `importScripts("sw-retire-caches.js"),${SW_WRAP(
  `self.skipWaiting(),e.clientsClaim(),e.precacheAndRoute([{url:"/",revision:"1"},{url:"tours/nola/tour.json",revision:"1"},{url:"tours/nola/route.geojson",revision:"1"}]),${SW_MATCHERS}`,
)}`

const VALID_RETIRE_SCRIPT = readFileSync(
  new URL('../public/sw-retire-caches.js', import.meta.url),
  'utf8',
)

describe('checkServiceWorker', () => {
  it('passes a valid service worker', () => {
    expect(checkServiceWorker(VALID_SW)).toEqual([])
  })

  it('fails when the worker does not skip waiting (FAT-240)', () => {
    const failures = checkServiceWorker(VALID_SW.replace('self.skipWaiting(),', ''))
    expect(failures.some((f) => f.includes('does not skip waiting'))).toBe(true)
  })

  it('fails when the cache retire script is not imported (FAT-240)', () => {
    const failures = checkServiceWorker(
      VALID_SW.replace('importScripts("sw-retire-caches.js"),', ''),
    )
    expect(failures.some((f) => f.includes('does not import sw-retire-caches.js'))).toBe(
      true,
    )
  })

  it('fails when the app shell answers every path (FAT-217)', () => {
    const failures = checkServiceWorker(VALID_SW.replace(ALLOWLIST_SOURCE, '[/^\\//]'))
    expect(failures).toContain(
      'service worker: navigation to /nowhere gets the app shell instead of the 404 page',
    )
  })

  it('fails when a real app route loses the app shell (FAT-217)', () => {
    const failures = checkServiceWorker(VALID_SW.replace(ALLOWLIST_SOURCE, '[/^\\/$/]'))
    expect(failures).toContain(
      'service worker: navigation to /?city=new-orleans-fq does not get the app shell',
    )
    expect(failures).toContain(
      'service worker: navigation to /tours/new-orleans-fq/ does not get the app shell',
    )
  })

  it('fails without a navigation allowlist (FAT-217)', () => {
    const failures = checkServiceWorker(
      VALID_SW.replace(`{allowlist:${ALLOWLIST_SOURCE}}`, '{}'),
    )
    expect(failures.some((f) => f.includes('no allowlist'))).toBe(true)
  })

  it('fails when a runtime cache still uses a retired name (FAT-240)', () => {
    const failures = checkServiceWorker(VALID_SW.replace('"tour-data-v4"', '"tour-data"'))
    expect(failures.some((f) => f.includes('retired "tour-data" cache'))).toBe(true)
  })
})

describe('checkRetireScript (FAT-240)', () => {
  it('passes the shipped retire script', () => {
    expect(checkRetireScript(VALID_RETIRE_SCRIPT)).toEqual([])
  })

  it('fails when a retired cache is not deleted', () => {
    const failures = checkRetireScript(
      VALID_RETIRE_SCRIPT.replace("'tour-images'", "'x'"),
    )
    expect(failures.some((f) => f.includes('retired "tour-images" cache'))).toBe(true)
  })
})

describe('checkServiceWorker basics', () => {
  it('fails when the app shell is not precached', () => {
    const failures = checkServiceWorker(VALID_SW.replace('{url:"/",revision:"1"},', ''))
    expect(failures.some((f) => f.includes('fallback "/" is not precached'))).toBe(true)
  })

  it('fails when navigations fall back to /index.html, which Pages redirects (FAT-250)', () => {
    const failures = checkServiceWorker(
      VALID_SW.replace('url:"/"', 'url:"index.html"').replace(
        'createHandlerBoundToURL("/")',
        'createHandlerBoundToURL("/index.html")',
      ),
    )
    expect(failures.some((f) => f.includes('navigation fallback is "/index.html"'))).toBe(
      true,
    )
    expect(
      failures.some((f) => f.includes('precaches index.html under its own URL')),
    ).toBe(true)
  })

  it('fails without a navigation fallback (FAT-250)', () => {
    const failures = checkServiceWorker(
      VALID_SW.replace('createHandlerBoundToURL("/")', 'x'),
    )
    expect(failures.some((f) => f.includes('exactly one precached app shell'))).toBe(true)
  })

  it('fails without an OSM tile runtime cache', () => {
    const failures = checkServiceWorker(VALID_SW.replaceAll('osm-tiles', 'tiles'))
    expect(failures.some((f) => f.includes('OpenStreetMap tiles'))).toBe(true)
  })

  it('fails when tours/README.md is precached', () => {
    const failures = checkServiceWorker(
      VALID_SW.replace('}])', '},{url:"tours/README.md",revision:"1"}])'),
    )
    expect(failures.some((f) => f.includes('tours/README.md'))).toBe(true)
  })

  it('fails on duplicate precache URLs', () => {
    const failures = checkServiceWorker(
      VALID_SW.replace('}])', '},{url:"/",revision:"2"}])'),
    )
    expect(failures.some((f) => f.includes('duplicate URLs'))).toBe(true)
  })

  it('fails when the service worker does not claim clients', () => {
    const failures = checkServiceWorker(VALID_SW.replace('e.clientsClaim(),', ''))
    expect(failures.some((f) => f.includes('claim clients'))).toBe(true)
  })

  it("fails when the default city's tour data is not precached", () => {
    const failures = checkServiceWorker(
      VALID_SW.replace(',{url:"tours/nola/route.geojson",revision:"1"}', ''),
    )
    expect(failures.some((f) => f.includes('route.geojson'))).toBe(true)
  })

  it('fails on a cross-origin precache URL', () => {
    const failures = checkServiceWorker(
      VALID_SW.replace('}])', '},{url:"https://evil.example.com/a.js",revision:"1"}])'),
    )
    expect(failures.some((f) => f.includes('cross-origin'))).toBe(true)
  })

  it('fails when a runtime-cache matcher references outer scope', () => {
    const failures = checkServiceWorker(
      VALID_SW.replaceAll('"/tours/"', 'BASE_PATH+"tours/"'),
    )
    expect(failures.some((f) => f.includes('BASE_PATH is not defined'))).toBe(true)
  })
})

const ORIGIN = 'https://hauntedsidewalks.com'

const JSON_LD =
  '<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite"}</script>'

function seoPage(path, extraHead = '') {
  const csp = `<meta http-equiv="Content-Security-Policy" content="${VALID_CSP}">`
  return `<html><head>${csp}${extraHead}
    <link rel="canonical" href="${ORIGIN}${path}" />
    <meta property="og:image" content="${ORIGIN}/og/x.jpg" />
    <meta name="twitter:image" content="${ORIGIN}/og/x.jpg" />
    ${JSON_LD}
  </head><body><div id="root"><main class="prerender"><h1>Hi</h1></main></div></body></html>`
}

describe('checkSeoPage', () => {
  it('passes a complete page', () => {
    expect(checkSeoPage(seoPage('/tours/alpha/'), '/tours/alpha/')).toEqual([])
  })

  it('flags a relative og:image, wrong canonical and empty root', () => {
    const html = seoPage('/')
      .replace(
        `content="${ORIGIN}/og/x.jpg" />\n    <meta name`,
        'content="/og-image.png" />\n    <meta name',
      )
      .replace('<main class="prerender"><h1>Hi</h1></main>', '')
    const failures = checkSeoPage(html, '/tours/alpha/')
    expect(failures.some((f) => f.includes('og:image is not an absolute'))).toBe(true)
    expect(failures.some((f) => f.includes('canonical URL'))).toBe(true)
    expect(failures.some((f) => f.includes('no pre-rendered text'))).toBe(true)
  })
})

describe('checkJsonLd (FAT-321)', () => {
  it('passes one valid block next to an external module script', () => {
    const html = `${JSON_LD}<script type="module" crossorigin src="/assets/index.js"></script>`
    expect(checkJsonLd(html)).toEqual([])
  })

  it('flags a missing, invalid or duplicated block', () => {
    expect(checkJsonLd('<head></head>')).toEqual(['has 0 JSON-LD blocks, expected 1'])
    expect(checkJsonLd('<script type="application/ld+json">{nope</script>')).toContain(
      'has a JSON-LD block that is not valid JSON',
    )
    expect(checkJsonLd(JSON_LD + JSON_LD)).toContain('has 2 JSON-LD blocks, expected 1')
  })

  it('flags an executable inline script', () => {
    expect(checkJsonLd(`${JSON_LD}<script>alert(1)</script>`)).toContain(
      'has an inline script that is not application/ld+json',
    )
  })
})

describe('checkNotFoundPage (FAT-217)', () => {
  const csp = `<meta http-equiv="Content-Security-Policy" content="${VALID_CSP}">`
  const page = `<html><head>${csp}<title>Page not found</title>
    <meta name="robots" content="noindex" />
    <link rel="stylesheet" href="/assets/index.css"></head>
    <body><div id="root"><main class="prerender"><h1>Page not found</h1><p><a href="/">Start</a></p></main></div></body></html>`

  it('passes a static noindex page', () => {
    expect(checkNotFoundPage(page)).toEqual([])
  })

  it('flags the app script, a canonical URL and a missing noindex', () => {
    const html = page
      .replace(
        '<meta name="robots" content="noindex" />',
        '<link rel="canonical" href="/" />',
      )
      .replace('</body>', '<script type="module" src="/assets/index.js"></script></body>')
    const failures = checkNotFoundPage(html)
    expect(failures).toContain('404.html: missing robots noindex')
    expect(failures).toContain('404.html: must not have a canonical URL')
    expect(failures).toContain('404.html: must not load the app script')
  })

  it('flags a missing CSP', () => {
    expect(checkNotFoundPage(page.replace(csp, '')).length).toBeGreaterThan(0)
  })
})

describe('checkSitemap', () => {
  it('requires the start page and every city', () => {
    const xml = `<loc>${ORIGIN}/</loc><loc>${ORIGIN}/tours/alpha/</loc>`
    expect(checkSitemap(xml, ['alpha'])).toEqual([])
    expect(checkSitemap(xml, ['alpha', 'beta']).length).toBeGreaterThan(0)
  })
})

describe('check:dist CLI end-to-end', () => {
  const SCRIPT = resolve(__dirname, 'check-dist-secrets.mjs')

  function runWithDist(files) {
    const dir = mkdtempSync(join(tmpdir(), 'check-dist-'))
    mkdirSync(join(dir, 'dist'), { recursive: true })
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, 'dist', name)), { recursive: true })
      writeFileSync(join(dir, 'dist', name), content)
    }
    const result = spawnSync(process.execPath, [SCRIPT], {
      cwd: dir,
      encoding: 'utf8',
    })
    return { dir, status: result.status, output: result.stdout + result.stderr }
  }

  it('exits 0 on a clean dist', () => {
    const { dir, status, output } = runWithDist({
      'index.html': seoPage(
        '/',
        `<link rel="stylesheet" href="${BASE_PATH}assets/index.css">`,
      ),
      'manifest.webmanifest': JSON.stringify({
        id: BASE_PATH,
        start_url: BASE_PATH,
        scope: BASE_PATH,
      }),
      'sw.js': VALID_SW,
      'sw-retire-caches.js': VALID_RETIRE_SCRIPT,
      'tours/index.json': JSON.stringify({ cities: [{ id: 'alpha' }] }),
      'tours/alpha/index.html': seoPage('/tours/alpha/'),
      'og/site.jpg': 'jpg',
      'og/alpha.jpg': 'jpg',
      'sitemap.xml': `<urlset><url><loc>${ORIGIN}/</loc></url><url><loc>${ORIGIN}/tours/alpha/</loc></url></urlset>`,
      'robots.txt': `User-agent: *\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml\n`,
      '404.html': `<html><head><meta http-equiv="Content-Security-Policy" content="${VALID_CSP}"><meta name="robots" content="noindex" /></head><body><div id="root"><main class="prerender"><h1>Page not found</h1><a href="/">Start</a></main></div></body></html>`,
    })
    rmSync(dir, { recursive: true, force: true })
    expect(status).toBe(0)
    expect(output).toContain('check-dist: OK')
  })

  it('exits 1 and prints a named failure for a planted AWS leak', () => {
    const { dir, status, output } = runWithDist({
      'index.html': `<html><body>AWS_SECRET_ACCESS_KEY="${SECRET_VALUE}"</body></html>`,
    })
    rmSync(dir, { recursive: true, force: true })
    expect(status).toBe(1)
    expect(output).toContain('FAIL:')
    expect(output).toContain('AWS secret access key')
    expect(output).not.toContain(SECRET_VALUE)
    expect(output).toContain('problem(s) found')
  })

  it('exits 1 and prints a named failure for a CSP img-src superset', () => {
    const badCsp = VALID_CSP.replace(
      `img-src 'self' data: ${OSM}`,
      `img-src 'self' data: ${OSM} https://evil.example.com`,
    )
    const { dir, status, output } = runWithDist({
      'index.html': `<html><head><meta http-equiv="Content-Security-Policy" content="${badCsp}"><link rel="stylesheet" href="${BASE_PATH}assets/index.css"></head><body></body></html>`,
      'manifest.webmanifest': JSON.stringify({
        id: BASE_PATH,
        start_url: BASE_PATH,
        scope: BASE_PATH,
      }),
      'sw.js': VALID_SW,
    })
    rmSync(dir, { recursive: true, force: true })
    expect(status).toBe(1)
    expect(output).toContain('FAIL:')
    expect(output).toContain('CSP img-src is')
    expect(output).toContain('https://evil.example.com')
  })
})

describe('checkOfflineRedirects (FAT-240)', () => {
  const rules = [
    '/tours/gone /?city=gone 302',
    '/tours/gone/* /?city=gone 302',
    '/og/gone.jpg /og/site.jpg 302',
  ].join('\n')
  const emptyDist = mkdtempSync(join(tmpdir(), 'offline-redirects-'))

  it('passes when every rule is present', () => {
    expect(checkOfflineRedirects(rules, ['gone'], emptyDist)).toEqual([])
    expect(checkOfflineRedirects('', [], emptyDist)).toEqual([])
  })

  it('fails when a rule is missing', () => {
    const failures = checkOfflineRedirects(rules.split('\n')[0], ['gone'], emptyDist)
    expect(failures.some((f) => f.includes('/tours/gone/* /?city=gone 302'))).toBe(true)
  })

  it('fails when an offline city still ships files', () => {
    mkdirSync(join(emptyDist, 'tours', 'gone'), { recursive: true })
    const failures = checkOfflineRedirects(rules, ['gone'], emptyDist)
    expect(failures.some((f) => f.includes('still has files'))).toBe(true)
    rmSync(emptyDist, { recursive: true, force: true })
  })
})
