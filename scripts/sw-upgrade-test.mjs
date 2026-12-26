/**
 * FAT-250: service-worker upgrade test in a real Chromium.
 *
 *   npm run test:sw-upgrade -- --from <commit-or-dist> [--from ...] [--to <dist>]
 *
 * For each --from version: start a fresh browser profile, serve that build as
 * https://hauntedsidewalks.com (Chromium's host resolver points the name at a
 * local Cloudflare Pages emulator, see pages-emulator.mjs), install its service
 * worker with two tabs open, then serve the --to build (default dist/) and
 * open every city link: `/tours/<id>/`, `/tours/<id>`, `/?city=<id>` for live
 * cities and `/tours/<id>/`, `/?city=<id>` for offline ones. Two scenarios:
 *
 *  - upgrade: the new worker must take over (nothing left waiting) and every
 *    link must load the app.
 *  - precache-miss: same, after deleting the new worker's precached app shell.
 *    Before FAT-250 the worker then fetched /index.html, Pages answered 308,
 *    and Chrome failed every city link with ERR_FAILED.
 *
 * A --from that is not a directory is treated as a git commit: it is checked
 * out into a temporary worktree and built with `npm ci && npx vite build`
 * (cached under the system temp dir by commit hash).
 *
 * Needs Playwright with Chromium, which is deliberately not a dependency of
 * this repo:  npm i --no-save playwright && npx playwright install chromium
 * (or set PLAYWRIGHT_DIR to a directory where playwright is installed), and
 * `openssl` for the throwaway localhost certificate.
 */
// document and caches are used inside page.evaluate(), which runs in the browser.
/* global document, caches */
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { startPagesEmulator } from './pages-emulator.mjs'

// The main address. Not chickennuggets.win: since #86 a worker there clears
// its caches and unregisters itself on purpose (public/sw-retire-caches.js).
const HOST = 'hauntedsidewalks.com'
const ORIGIN = `https://${HOST}`
const REPO = resolve(import.meta.dirname, '..')

function parseArgs(argv) {
  const from = []
  let to = join(REPO, 'dist')
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--from') from.push(argv[++i])
    else if (argv[i] === '--to') to = resolve(argv[++i])
    else throw new Error(`unknown argument ${argv[i]}`)
  }
  if (from.length === 0) throw new Error('give at least one --from <commit-or-dist>')
  return { from, to }
}

async function loadChromium() {
  try {
    const require = createRequire(
      join(process.env.PLAYWRIGHT_DIR ?? REPO, 'package.json'),
    )
    return require('playwright').chromium
  } catch {
    throw new Error(
      'playwright is not installed: npm i --no-save playwright && npx playwright install chromium',
    )
  }
}

/** Build `commit` into a cached dist/ directory and return its path. */
function buildCommit(commit) {
  const sha = execFileSync('git', ['rev-parse', '--verify', `${commit}^{commit}`], {
    cwd: REPO,
    encoding: 'utf8',
  }).trim()
  const out = join(tmpdir(), 'haunted-walk-sw-upgrade', sha)
  if (existsSync(join(out, 'sw.js'))) return out
  const work = mkdtempSync(join(tmpdir(), 'haunted-walk-build-'))
  rmSync(work, { recursive: true })
  console.log(`building ${commit} (${sha.slice(0, 7)}) ...`)
  execFileSync('git', ['worktree', 'add', '--detach', work, sha], {
    cwd: REPO,
    stdio: 'ignore',
  })
  try {
    execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: work, stdio: 'ignore' })
    execFileSync('npx', ['vite', 'build'], { cwd: work, stdio: 'ignore' })
    mkdirSync(out, { recursive: true })
    cpSync(join(work, 'dist'), out, { recursive: true })
  } finally {
    execFileSync('git', ['worktree', 'remove', '--force', work], {
      cwd: REPO,
      stdio: 'ignore',
    })
  }
  return out
}

function resolveDist(spec) {
  const asPath = resolve(spec)
  if (existsSync(asPath) && statSync(asPath).isDirectory()) return asPath
  return buildCommit(spec)
}

function makeCertificate() {
  const dir = mkdtempSync(join(tmpdir(), 'haunted-walk-cert-'))
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-keyout',
      join(dir, 'key.pem'),
      '-out',
      join(dir, 'cert.pem'),
      '-subj',
      `/CN=${HOST}`,
      '-addext',
      `subjectAltName=DNS:${HOST}`,
    ],
    { stdio: 'ignore' },
  )
  const pair = {
    key: readFileSync(join(dir, 'key.pem')),
    cert: readFileSync(join(dir, 'cert.pem')),
  }
  rmSync(dir, { recursive: true })
  return pair
}

function cityLinks(dist) {
  const registry = JSON.parse(readFileSync(join(dist, 'tours', 'index.json'), 'utf8'))
  const links = ['/']
  for (const { id } of registry.cities)
    links.push(`/tours/${id}/`, `/tours/${id}`, `/?city=${id}`)
  for (const id of registry.offline ?? []) links.push(`/tours/${id}/`, `/?city=${id}`)
  return links
}

const registrationState = (page) =>
  page.evaluate(async () => {
    if (!navigator.serviceWorker) return null // e.g. Chrome's error page
    const reg = await navigator.serviceWorker.getRegistration()
    return {
      controlled: !!navigator.serviceWorker.controller,
      active: reg?.active?.state ?? null,
      waiting: reg?.waiting?.state ?? null,
      installing: reg?.installing?.state ?? null,
    }
  })

/** Wait until one activated worker controls the page and nothing is pending. */
async function settle(page, label) {
  for (let i = 0; i < 60; i++) {
    const s = await registrationState(page).catch(() => null)
    if (s?.controlled && s.active === 'activated' && !s.waiting && !s.installing) {
      // registerSW (autoUpdate) reloads the page once a new worker activates.
      await page.waitForLoadState('load')
      await page.waitForTimeout(500)
      return
    }
    await page.waitForTimeout(500)
  }
  throw new Error(
    `${label}: service worker never settled: ${JSON.stringify(await registrationState(page))}`,
  )
}

/** Navigate like an address-bar visit; return null on success or the error. */
async function visit(page, path) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await page.goto(ORIGIN + path, { waitUntil: 'load', timeout: 20000 })
      const hasApp = await page.evaluate(() => !!document.getElementById('root'))
      return hasApp ? null : 'page loaded without the app shell'
    } catch (error) {
      const message = String(error.message).split('\n')[0]
      // ERR_ABORTED is the autoUpdate reload racing our navigation; retry it.
      // ERR_FAILED (the FAT-250 bug) is never retried.
      if (!message.includes('ERR_ABORTED') || attempt === 1) return message
    }
  }
}

async function deleteAppShell(page) {
  return page.evaluate(async () => {
    const deleted = []
    for (const name of await caches.keys()) {
      if (!name.includes('precache')) continue
      const cache = await caches.open(name)
      for (const request of await cache.keys()) {
        const { pathname } = new URL(request.url)
        if (pathname === '/' || pathname === '/index.html') {
          await cache.delete(request)
          deleted.push(pathname)
        }
      }
    }
    return deleted
  })
}

async function runScenario({ chromium, emulator, fromDist, toDist, label, missing }) {
  const profile = mkdtempSync(join(tmpdir(), 'haunted-walk-profile-'))
  const context = await chromium.launchPersistentContext(profile, {
    headless: true,
    ignoreHTTPSErrors: true,
    args: [
      `--host-resolver-rules=MAP ${HOST} 127.0.0.1:${emulator.port}`,
      '--ignore-certificate-errors',
    ],
  })
  const failures = []
  try {
    emulator.state.root = fromDist
    const tab = await context.newPage()
    await visit(tab, '/')
    await settle(tab, `${label} (old install)`)
    const [firstCity] = cityLinks(fromDist).filter((l) => l.startsWith('/?city='))
    await visit(tab, firstCity)
    // A second client keeps an old worker without skipWaiting in "waiting".
    const otherTab = await context.newPage()
    await visit(otherTab, '/')

    emulator.state.root = toDist
    await tab.evaluate(() =>
      navigator.serviceWorker.getRegistration().then((r) => r?.update()),
    )
    await visit(tab, '/')
    await settle(tab, `${label} (upgrade)`)
    if (missing) {
      const deleted = await deleteAppShell(tab)
      if (deleted.length === 0)
        failures.push('could not find the precached app shell to delete')
    }
    for (const link of cityLinks(toDist)) {
      const error = await visit(tab, link)
      if (error) failures.push(`${link}: ${error}`)
    }
    await visit(tab, '/')
    const after = (await registrationState(tab)) ?? {}
    if (after.waiting)
      failures.push(
        `a worker is still waiting after the upgrade: ${JSON.stringify(after)}`,
      )
    if (!after.controlled) failures.push('the page is not controlled by a service worker')
    if (!missing) {
      // The app shell must still answer city links with no network at all.
      await context.setOffline(true)
      for (const link of cityLinks(toDist)
        .filter((l) => l !== '/')
        .slice(0, 3)) {
        const error = await visit(tab, link)
        if (error) failures.push(`offline ${link}: ${error}`)
      }
      await context.setOffline(false)
    }
  } finally {
    await context.close()
    rmSync(profile, { recursive: true, force: true })
  }
  return failures
}

function shortName(spec) {
  return spec
    .replace(REPO + '/', '')
    .split('/')
    .slice(-2)
    .join('/')
}

async function main() {
  const { from, to } = parseArgs(process.argv.slice(2))
  if (!existsSync(join(to, 'sw.js')))
    throw new Error(`${to} has no sw.js; run npm run build first`)
  const chromium = await loadChromium()
  const emulator = await startPagesEmulator({ ...makeCertificate(), root: to })
  let failed = 0
  try {
    for (const spec of from) {
      const fromDist = resolveDist(spec)
      for (const missing of [false, true]) {
        const label = `${shortName(spec)} -> ${shortName(to)} [${missing ? 'precache-miss' : 'upgrade'}]`
        const failures = await runScenario({
          chromium,
          emulator,
          fromDist,
          toDist: to,
          label,
          missing,
        })
        console.log(`${failures.length ? 'FAIL' : 'ok  '} ${label}`)
        for (const failure of failures) console.log(`       ${failure}`)
        if (failures.length) failed++
      }
    }
  } finally {
    emulator.server.close()
  }
  if (failed) {
    console.log(`sw-upgrade-test: ${failed} scenario(s) failed`)
    process.exitCode = 1
  } else {
    console.log('sw-upgrade-test: OK')
  }
}

main().catch((error) => {
  console.error(`sw-upgrade-test: ${error.message}`)
  process.exitCode = 1
})
