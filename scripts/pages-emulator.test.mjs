import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { parseRedirects, resolvePagesRequest } from './pages-emulator.mjs'

const root = mkdtempSync(join(tmpdir(), 'pages-emulator-'))
mkdirSync(join(root, 'tours', 'alpha'), { recursive: true })
writeFileSync(join(root, 'index.html'), '<div id="root"></div>')
writeFileSync(join(root, 'tours', 'alpha', 'index.html'), 'alpha')
writeFileSync(join(root, 'tours', 'alpha', 'tour.json'), '{}')
writeFileSync(
  join(root, '_redirects'),
  '# comment\n/tours/gone /?city=gone 302\n/tours/gone/* /?city=gone 302\n',
)
afterAll(() => rmSync(root, { recursive: true }))

describe('pages emulator (FAT-250)', () => {
  it('parses _redirects rules and skips comments', () => {
    expect(parseRedirects('# x\n\n/a /b 301\n/c /d')).toEqual([
      { from: '/a', to: '/b', status: 301 },
      { from: '/c', to: '/d', status: 302 },
    ])
  })

  it('redirects /index.html to / with the query kept, like hauntedsidewalks.com', () => {
    expect(resolvePagesRequest(root, '/index.html', '?__WB_REVISION__=1')).toEqual({
      status: 308,
      location: '/?__WB_REVISION__=1',
    })
    expect(resolvePagesRequest(root, '/tours/alpha/index.html')).toEqual({
      status: 308,
      location: '/tours/alpha/',
    })
  })

  it('adds the trailing slash to a directory with an index.html', () => {
    expect(resolvePagesRequest(root, '/tours/alpha')).toEqual({
      status: 308,
      location: '/tours/alpha/',
    })
  })

  it('applies _redirects before serving files', () => {
    expect(resolvePagesRequest(root, '/tours/gone/tour.json')).toEqual({
      status: 302,
      location: '/?city=gone',
    })
    expect(resolvePagesRequest(root, '/tours/gone')).toEqual({
      status: 302,
      location: '/?city=gone',
    })
  })

  it('serves files and the root index.html for / and unknown paths', () => {
    expect(resolvePagesRequest(root, '/')).toEqual({
      status: 200,
      file: join(root, 'index.html'),
    })
    expect(resolvePagesRequest(root, '/tours/alpha/')).toEqual({
      status: 200,
      file: join(root, 'tours', 'alpha', 'index.html'),
    })
    expect(resolvePagesRequest(root, '/assets/removed-abc.js')).toEqual({
      status: 200,
      file: join(root, 'index.html'),
    })
  })

  it('serves 404.html with a 404 for unknown paths when the build has one', () => {
    const withNotFound = mkdtempSync(join(tmpdir(), 'pages-emulator-404-'))
    try {
      writeFileSync(join(withNotFound, 'index.html'), '<div id="root"></div>')
      writeFileSync(join(withNotFound, '404.html'), 'not found')
      expect(resolvePagesRequest(withNotFound, '/nowhere', '')).toEqual({
        status: 404,
        file: join(withNotFound, '404.html'),
      })
      expect(resolvePagesRequest(withNotFound, '/', '')).toEqual({
        status: 200,
        file: join(withNotFound, 'index.html'),
      })
    } finally {
      rmSync(withNotFound, { recursive: true })
    }
  })
})
