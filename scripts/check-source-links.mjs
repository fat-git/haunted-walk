#!/usr/bin/env node
/**
 * Dead source link check (FAT-245). NOT part of the build: it needs the
 * network, and a third-party site being down must never block a deploy. It
 * runs on a schedule and by hand (.github/workflows/source-links.yml).
 *
 *   node scripts/check-source-links.mjs              # every live city
 *   node scripts/check-source-links.mjs path/to/tour.json [...]
 *
 * Outcomes per URL:
 *   dead    404 or 410, or the host name does not resolve.    Fails the run.
 *   review  401/403/429, a bot-block page, 5xx, timeout, TLS    Listed for a
 *           or connection errors, any other non-2xx.           human; not a failure.
 *   ok      2xx after redirects.
 *
 * Many institutional sites block automated clients, so "review" means a
 * person must open the link in a browser and confirm it still supports the
 * claim. Only a definite "this page does not exist" fails automatically.
 */

import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const TIMEOUT_MS = 20_000
const CONCURRENCY = 4
const USER_AGENT =
  'Mozilla/5.0 (compatible; haunted-walk-source-check/1.0; +https://github.com/fat-git/haunted-walk)'

const DEAD_STATUSES = new Set([404, 410])
const DEAD_ERROR_CODES = new Set(['ENOTFOUND'])

/** Every source-like URL a tour cites, with where it is cited. */
export function collectTourUrls(tour, label) {
  const found = []
  const add = (url, where) => {
    if (typeof url === 'string' && /^https?:\/\//.test(url)) found.push({ url, where })
  }
  ;(tour?.stops ?? []).forEach((stop, index) => {
    const path = `${label} stops[${index}] ${stop?.id ?? ''}`.trim()
    ;(stop?.sources ?? []).forEach((url) => add(url, `${path}.sources`))
    add(stop?.funFact?.sourceUrl, `${path}.funFact`)
    ;(stop?.funFacts ?? []).forEach((fact, i) =>
      add(fact?.sourceUrl, `${path}.funFacts[${i}]`),
    )
    ;(stop?.images ?? []).forEach((image, i) =>
      add(image?.sourceUrl, `${path}.images[${i}]`),
    )
  })
  return found
}

function looksLikeBotBlock(status, headers, bodyStart) {
  if (headers?.get?.('cf-mitigated') === 'challenge') return true
  if (status !== 403 && status !== 503 && status !== 429) return false
  return /captcha|challenge|access denied|are you a robot|bot detection|cloudflare|incapsula|akamai/i.test(
    bodyStart ?? '',
  )
}

/**
 * Pure classification, so it can be tested without the network.
 * `result` is `{ status, headers, bodyStart }` or `{ errorCode, errorMessage }`.
 */
export function classifyLinkResult(result) {
  if (result.errorCode !== undefined || result.status === undefined) {
    const code = result.errorCode ?? 'UNKNOWN'
    if (DEAD_ERROR_CODES.has(code)) {
      return { outcome: 'dead', detail: `DNS: host not found (${code})` }
    }
    return {
      outcome: 'review',
      detail: `${code}${result.errorMessage ? `: ${result.errorMessage}` : ''}`,
    }
  }
  const { status } = result
  if (status >= 200 && status < 300) return { outcome: 'ok', detail: `HTTP ${status}` }
  if (DEAD_STATUSES.has(status)) return { outcome: 'dead', detail: `HTTP ${status}` }
  if (looksLikeBotBlock(status, result.headers, result.bodyStart)) {
    return { outcome: 'review', detail: `HTTP ${status}, looks like a bot block` }
  }
  return { outcome: 'review', detail: `HTTP ${status}` }
}

function errorCodeOf(error) {
  let current = error
  for (let depth = 0; current && depth < 5; depth += 1) {
    if (typeof current.code === 'string') return current.code
    current = current.cause
  }
  return error?.name === 'TimeoutError' || error?.name === 'AbortError'
    ? 'TIMEOUT'
    : 'FETCH_ERROR'
}

async function request(url, method) {
  const response = await fetch(url, {
    method,
    redirect: 'follow',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8',
    },
  })
  let bodyStart = ''
  if (method === 'GET') {
    try {
      bodyStart = (await response.text()).slice(0, 4000)
    } catch {
      // The status is what matters; an unreadable body is not a failure.
    }
  } else {
    await response.body?.cancel()
  }
  return { status: response.status, headers: response.headers, bodyStart }
}

/** HEAD first; anything but a clean 2xx is retried with GET, which many servers treat differently. */
async function checkOnce(url) {
  try {
    const head = await request(url, 'HEAD')
    if (head.status >= 200 && head.status < 300) return classifyLinkResult(head)
  } catch {
    // fall through to GET
  }
  try {
    return classifyLinkResult(await request(url, 'GET'))
  } catch (error) {
    return classifyLinkResult({
      errorCode: errorCodeOf(error),
      errorMessage: error?.cause?.message ?? error?.message,
    })
  }
}

/** A failed or unclear result is tried once more after a pause, so one network blip is not reported. */
export async function checkUrl(url, { retryDelayMs = 3000 } = {}) {
  const first = await checkOnce(url)
  if (first.outcome === 'ok') return first
  await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
  return checkOnce(url)
}

function liveTourFiles() {
  const registry = JSON.parse(
    readFileSync(join(ROOT, 'public', 'tours', 'index.json'), 'utf8'),
  )
  return (registry.cities ?? []).map((city) =>
    join(ROOT, 'public', 'tours', city.id, 'tour.json'),
  )
}

async function main() {
  const files = process.argv.slice(2).length > 0 ? process.argv.slice(2) : liveTourFiles()
  const citations = []
  for (const file of files) {
    if (!existsSync(file)) {
      console.error(`${file}: not found`)
      process.exitCode = 1
      return
    }
    const tour = JSON.parse(readFileSync(file, 'utf8'))
    citations.push(...collectTourUrls(tour, relative(ROOT, file)))
  }

  const byUrl = new Map()
  for (const { url, where } of citations) {
    byUrl.set(url, [...(byUrl.get(url) ?? []), where])
  }
  const urls = [...byUrl.keys()]
  const results = new Map()
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, urls.length) }, async () => {
      while (next < urls.length) {
        const url = urls[next]
        next += 1
        results.set(url, await checkUrl(url))
      }
    }),
  )

  const groups = { dead: [], review: [], ok: [] }
  for (const url of urls) groups[results.get(url).outcome].push(url)

  const lines = [
    `## Source links: ${groups.dead.length} dead, ${groups.review.length} for human review, ${groups.ok.length} ok (${urls.length} unique URLs in ${files.length} tour file(s))`,
    '',
  ]
  const section = (title, list) => {
    if (list.length === 0) return
    lines.push(`### ${title}`, '', '| Result | URL | Cited at |', '| --- | --- | --- |')
    for (const url of list) {
      lines.push(
        `| ${results.get(url).detail} | ${url} | ${byUrl.get(url).join('<br>')} |`,
      )
    }
    lines.push('')
  }
  section(
    'Dead (fails the check): fix or remove the citation, and the claim it supports',
    groups.dead,
  )
  section(
    'Needs a human (not a failure): open each in a browser and confirm it still supports the claim',
    groups.review,
  )
  const report = lines.join('\n')
  console.log(report)
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`)
  if (process.env.GITHUB_ACTIONS) {
    for (const url of groups.review) {
      console.log(
        `::warning title=Source link needs review::${results.get(url).detail} ${url}`,
      )
    }
    for (const url of groups.dead) {
      console.log(`::error title=Dead source link::${results.get(url).detail} ${url}`)
    }
  }
  if (groups.dead.length > 0) process.exitCode = 1
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main()
