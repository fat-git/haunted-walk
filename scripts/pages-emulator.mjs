/**
 * FAT-250: a small stand-in for how Cloudflare Pages serves dist/, used by
 * scripts/sw-upgrade-test.mjs. It reproduces the behaviours that matter to the
 * service worker, all checked against hauntedsidewalks.com:
 *
 *  - `_redirects` rules are applied first (exact paths and `/prefix/*`).
 *  - `/x/index.html` and `/x.html` get a 308 to `/x/` and `/x` (query kept),
 *    and `/x` gets a 308 to `/x/` when `/x/index.html` exists.
 *  - An unknown path gets 404.html with a 404 when the build has one (FAT-217);
 *    with no 404.html it gets the root index.html with a 200 (single-page-app
 *    mode, as in builds before FAT-217), so a removed asset comes back as HTML.
 *
 * It is not a full Pages implementation (no _headers, no Range requests).
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:https'
import { extname, join, normalize } from 'node:path'

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.geojson': 'application/geo+json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
  '.txt': 'text/plain',
  '.xml': 'application/xml',
}

function isFile(path) {
  return existsSync(path) && statSync(path).isFile()
}

/** Parse a Pages `_redirects` file into [from, to, status] rules. */
export function parseRedirects(text) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const [from, to, status] = line.split(/\s+/)
      return { from, to, status: Number(status || 302) }
    })
}

/**
 * Decide how Pages answers `pathname` + `search` from `root`. Returns
 * { status, location } for a redirect or { status, file } for a file.
 */
export function resolvePagesRequest(root, pathname, search = '') {
  const path = normalize(decodeURIComponent(pathname))
  const redirectsFile = join(root, '_redirects')
  if (isFile(redirectsFile)) {
    for (const rule of parseRedirects(readFileSync(redirectsFile, 'utf8'))) {
      const hit = rule.from.endsWith('/*')
        ? path.startsWith(rule.from.slice(0, -1))
        : path === rule.from
      if (hit) return { status: rule.status, location: rule.to }
    }
  }
  if (path.endsWith('/index.html')) {
    return { status: 308, location: path.slice(0, -'index.html'.length) + search }
  }
  if (path.endsWith('.html') && isFile(join(root, path))) {
    return { status: 308, location: path.slice(0, -'.html'.length) + search }
  }
  if (!path.endsWith('/') && isFile(join(root, path, 'index.html'))) {
    return { status: 308, location: `${path}/${search}` }
  }
  const file = path.endsWith('/') ? join(root, path, 'index.html') : join(root, path)
  if (isFile(file)) return { status: 200, file }
  const notFound = join(root, '404.html')
  if (isFile(notFound)) return { status: 404, file: notFound }
  return { status: 200, file: join(root, 'index.html') }
}

/**
 * Start an HTTPS server. `state.root` is the dist/ directory being served and
 * can be switched at any time to simulate a new deployment.
 */
export function startPagesEmulator({ port = 0, key, cert, root, log = () => {} }) {
  const state = { root }
  const server = createServer({ key, cert }, (req, res) => {
    const url = new URL(req.url ?? '/', 'https://localhost')
    const answer = resolvePagesRequest(state.root, url.pathname, url.search)
    log(`${answer.status} ${req.url}${answer.location ? ` -> ${answer.location}` : ''}`)
    if (answer.location) {
      res.writeHead(answer.status, { location: answer.location })
      res.end()
      return
    }
    res.writeHead(answer.status, {
      'content-type': TYPES[extname(answer.file)] ?? 'application/octet-stream',
      'cache-control': 'public, max-age=0, must-revalidate',
    })
    res.end(readFileSync(answer.file))
  })
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      resolve({ server, state, port: server.address().port })
    })
  })
}
