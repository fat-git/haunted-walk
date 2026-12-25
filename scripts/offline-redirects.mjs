/**
 * FAT-240: Cloudflare Pages `_redirects` for cities taken offline.
 *
 * Removing a city's files from a deployment is not enough: the custom domain
 * kept answering the old `/tours/<id>/...` and `/og/<id>.jpg` URLs with
 * copies from before the removal (cf-cache-status DYNAMIC, so a zone cache
 * purge does not clear them). Pages applies `_redirects` from the current
 * deployment before serving any asset, so every URL of an offline city is
 * redirected instead: pages and data to `/?city=<id>` (the app shows the
 * "temporarily offline" notice and the city picker), share images to the
 * site-wide one. 302, because the cities come back once rebuilt.
 *
 * Generated from `offline` in public/tours/index.json, so bringing a city
 * back (removing it from that list) drops its redirects with no code change.
 */

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function offlineRedirectRules(offlineIds) {
  const lines = []
  for (const id of offlineIds ?? []) {
    if (!ID_PATTERN.test(id)) throw new Error(`offline city id "${id}" is not kebab-case`)
    const target = `/?city=${id}`
    lines.push(`/tours/${id} ${target} 302`)
    lines.push(`/tours/${id}/* ${target} 302`)
    lines.push(`/og/${id}.jpg /og/site.jpg 302`)
  }
  return lines
}

export function buildRedirectsFile(offlineIds) {
  const rules = offlineRedirectRules(offlineIds)
  if (rules.length === 0) return ''
  return [
    '# Generated at build time from `offline` in public/tours/index.json (FAT-240).',
    ...rules,
    '',
  ].join('\n')
}
