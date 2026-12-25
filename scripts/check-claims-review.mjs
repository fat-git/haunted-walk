#!/usr/bin/env node
/**
 * Claims review gate (FAT-245). Runs in .github/workflows/claims-review.yml on
 * pull requests that change tour content. It reads the PR description from
 * the GitHub event file and requires the "Claims check" section of
 * .github/pull_request_template.md:
 *
 *   ## Claims check
 *   Author: <who wrote the content>
 *   | Stop | Claim | Source | Checked by | Result |
 *   | ---- | ----- | ------ | ---------- | ------ |
 *   | witch-house | ... | https://... | <reviewer> | supported |
 *
 * Every row needs a claim, a source URL, a reviewer who is neither the stated
 * author nor the PR's GitHub author, and a result of "supported" or "cut".
 *
 * This cannot prove the reviewer opened the source; that is what the named
 * sign-off is for. It does stop a tour PR from reaching review without the
 * table, or with the author checking their own claims.
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const DONE_RESULTS = [/^supported\b/i, /^✅/, /^cut\b/i, /^removed\b/i]

function clean(cell) {
  return (cell ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/[`*_]/g, '')
    .trim()
}

function isPlaceholder(value) {
  return value === '' || /^<.*>$/.test(value) || /^(tbd|todo|n\/a|-+|\?+)$/i.test(value)
}

function samePerson(a, b) {
  const norm = (value) =>
    value.toLowerCase().replace(/^@/, '').replace(/\s+/g, ' ').trim()
  return a !== '' && b !== '' && norm(a) === norm(b)
}

function splitRow(line) {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split('|').map(clean)
}

/** Returns a list of problems with the PR body's claims table; empty means it passes. */
export function checkClaimsTable(body, { prAuthor = '' } = {}) {
  const text = (body ?? '').replace(/\r\n/g, '\n').replace(/<!--[\s\S]*?-->/g, '')
  const start = text.search(/^##\s+Claims check\b/im)
  if (start === -1) {
    return [
      'The PR description has no "## Claims check" section. Tour content PRs must list every claim with its source and a reviewer other than the author (see .github/pull_request_template.md).',
    ]
  }
  const rest = text.slice(start).split('\n').slice(1)
  const end = rest.findIndex((line) => /^##\s/.test(line))
  const section = end === -1 ? rest : rest.slice(0, end)

  const errors = []
  const authorLine = section.find((line) => /^\s*author\s*:/i.test(line))
  const author = authorLine ? clean(authorLine.replace(/^\s*author\s*:/i, '')) : ''
  if (isPlaceholder(author)) {
    errors.push('Claims check: fill in "Author:" with who wrote or edited the content.')
  }

  const tableLines = section.filter((line) => line.trim().startsWith('|'))
  if (tableLines.length < 2) {
    errors.push('Claims check: no claims table found.')
    return errors
  }
  const header = splitRow(tableLines[0]).map((cell) => cell.toLowerCase())
  const column = (name) => header.findIndex((cell) => cell.startsWith(name))
  const columns = {
    claim: column('claim'),
    source: column('source'),
    checkedBy: column('checked by'),
    result: column('result'),
  }
  const missing = Object.entries(columns)
    .filter(([, index]) => index === -1)
    .map(([name]) => name)
  if (missing.length > 0) {
    errors.push(
      `Claims check: the table needs the columns Claim, Source, Checked by and Result (missing: ${missing.join(', ')}).`,
    )
    return errors
  }

  const rows = tableLines
    .slice(1)
    .filter((line) => !/^\s*\|?\s*:?-{2,}/.test(line))
    .map(splitRow)
    .filter((cells) => cells.some((cell) => !isPlaceholder(cell)))
  if (rows.length === 0) {
    errors.push(
      'Claims check: the table has no claims. List every claim the PR adds or changes.',
    )
  }

  rows.forEach((cells, index) => {
    const row = `Claims check row ${index + 1}`
    const claim = cells[columns.claim] ?? ''
    const source = cells[columns.source] ?? ''
    const reviewer = cells[columns.checkedBy] ?? ''
    const result = cells[columns.result] ?? ''
    if (isPlaceholder(claim)) errors.push(`${row}: the claim is empty.`)
    if (!/https?:\/\/\S+/.test(source)) {
      errors.push(`${row}: the source must be the URL the reviewer opened.`)
    }
    if (isPlaceholder(reviewer)) {
      errors.push(
        `${row}: "Checked by" is empty; a reviewer must check it against the source.`,
      )
    } else if (samePerson(reviewer, author) || samePerson(reviewer, prAuthor)) {
      errors.push(
        `${row}: checked by "${reviewer}", who is the author. A different person must check every claim.`,
      )
    }
    if (!DONE_RESULTS.some((pattern) => pattern.test(result))) {
      errors.push(
        `${row}: result is "${result || 'empty'}". It must be "supported", or "cut" once the claim is removed from the tour.`,
      )
    }
  })
  return errors
}

function main() {
  const eventPath = process.env.GITHUB_EVENT_PATH
  if (!eventPath) {
    console.error('GITHUB_EVENT_PATH is not set; this check runs in GitHub Actions.')
    process.exitCode = 1
    return
  }
  const event = JSON.parse(readFileSync(eventPath, 'utf8'))
  const pr = event.pull_request ?? {}
  const errors = checkClaimsTable(pr.body ?? '', { prAuthor: pr.user?.login ?? '' })
  if (errors.length > 0) {
    console.error(`Claims review failed with ${errors.length} problem(s):`)
    for (const error of errors) console.error(`  - ${error}`)
    process.exitCode = 1
    return
  }
  console.log(
    'Claims review OK: every claim has a source and a reviewer other than the author.',
  )
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
