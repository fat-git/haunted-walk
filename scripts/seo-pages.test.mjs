import { describe, expect, it } from 'vitest'
import {
  ROOT_PLACEHOLDER,
  HEAD_PLACEHOLDER,
  SHARE_PHOTOS,
  buildSitemap,
  cityHead,
  cityRoot,
  escapeHtml,
  fillTemplate,
  loadCityData,
  notFoundHead,
  notFoundRoot,
  sharePhotoCredit,
  siteDescription,
  startHead,
  startRoot,
  storyExcerpt,
  stripAppScripts,
  walkStats,
} from './seo-pages.mjs'

const TOUR = {
  id: 'alpha-tour',
  city: 'alpha',
  name: 'Alpha Ghosts',
  description: 'A tour of Alpha.',
  stops: [
    {
      id: 'one',
      name: 'First <Stop>',
      address: '1 Main St',
      narration:
        'This is the first sentence. This is the second sentence, which is a bit longer. A third.',
    },
    { id: 'two', name: 'Second', address: '2 Main St', narration: 'Short.' },
  ],
}
const ROUTE = {
  metadata: {
    maneuvers: [
      { from: 'one', to: 'two', distanceM: 1200, durationS: 900, instruction: '' },
      { from: 'two', to: 'one', distanceM: 300, durationS: 240, instruction: '' },
    ],
  },
}
const DATA = {
  city: {
    id: 'alpha',
    name: 'Alpha Ghosts',
    defaultTour: 'alpha-tour',
    description: 'A tour of Alpha.',
  },
  tour: TOUR,
  route: ROUTE,
}

describe('walkStats', () => {
  it('sums route distance and walking + narration time', () => {
    expect(walkStats(TOUR, ROUTE)).toEqual({
      distanceKm: 1.5,
      distanceMi: 0.9,
      minutes: 20,
    })
  })

  it('returns nulls without a route', () => {
    expect(walkStats(TOUR, null).distanceKm).toBeNull()
  })
})

describe('storyExcerpt', () => {
  it('keeps whole sentences under the limit', () => {
    expect(storyExcerpt(TOUR, 60)).toBe('This is the first sentence.')
  })

  it('returns short narration unchanged', () => {
    expect(storyExcerpt(TOUR, 500)).toBe(TOUR.stops[0].narration)
  })
})

describe('page heads', () => {
  it('uses absolute image and canonical URLs on city pages', () => {
    const head = cityHead(DATA)
    expect(head).toContain(
      '<meta property="og:image" content="https://hauntedsidewalks.com/og/alpha.jpg" />',
    )
    expect(head).toContain(
      '<meta name="twitter:image" content="https://hauntedsidewalks.com/og/alpha.jpg" />',
    )
    expect(head).toContain(
      '<link rel="canonical" href="https://hauntedsidewalks.com/tours/alpha/" />',
    )
    expect(head).toContain('<title>Alpha ghost walk: free self-guided tour')
  })

  it('names every city in the site description', () => {
    const second = { ...DATA, city: { ...DATA.city, id: 'beta', name: 'Beta Town' } }
    expect(siteDescription([DATA, second])).toContain('2 cities: Alpha and Beta Town.')
    expect(startHead([DATA, second])).toContain(
      'https://hauntedsidewalks.com/og/site.jpg',
    )
  })
})

describe('page bodies', () => {
  it('lists stops, walk length, an excerpt and a ?city= deep link, escaped', () => {
    const root = cityRoot(DATA)
    expect(root).toContain('<strong>First &lt;Stop&gt;</strong>, 1 Main St')
    expect(root).toContain('Walk length: 1.5 km (0.9 mi), about 20 minutes')
    expect(root).toContain('This is the first sentence.')
    expect(root).toContain('href="/?city=alpha"')
  })

  it('links every city from the start page', () => {
    expect(startRoot([DATA])).toContain('<a href="/tours/alpha/">Alpha Ghosts</a>')
  })
})

describe('404 page (FAT-217)', () => {
  it('says not found, is noindex and links every city and the start page', () => {
    expect(notFoundHead()).toContain('<meta name="robots" content="noindex" />')
    expect(notFoundHead()).not.toContain('canonical')
    const root = notFoundRoot([DATA])
    expect(root).toContain('<h1>Page not found</h1>')
    expect(root).toContain('<a href="/tours/alpha/">Alpha Ghosts</a>')
    expect(root).toContain('<a href="/">Go to the start page</a>')
  })

  it('drops the app script and preloads but keeps the stylesheet', () => {
    const html = `<head>
    <link rel="stylesheet" crossorigin href="/assets/index.css">
    <link rel="modulepreload" crossorigin href="/assets/vendor.js">
    <script type="module" crossorigin src="/assets/index.js"></script>
  </head>`
    const out = stripAppScripts(html)
    expect(out).not.toContain('<script')
    expect(out).not.toContain('modulepreload')
    expect(out).toContain('<link rel="stylesheet" crossorigin href="/assets/index.css">')
  })
})

describe('fillTemplate', () => {
  it('replaces both placeholders', () => {
    const html = `<head>${HEAD_PLACEHOLDER}</head><div id="root">${ROOT_PLACEHOLDER}</div>`
    expect(fillTemplate(html, '<title>x</title>', '<p>y</p>')).toBe(
      '<head><title>x</title></head><div id="root"><p>y</p></div>',
    )
  })

  it('fails loudly when a placeholder is missing', () => {
    expect(() => fillTemplate('<head></head>', '', '')).toThrow(/placeholders/)
  })
})

describe('buildSitemap', () => {
  it('lists the start page and every city page with absolute URLs', () => {
    const xml = buildSitemap([DATA])
    expect(xml).toContain('<loc>https://hauntedsidewalks.com/</loc>')
    expect(xml).toContain('<loc>https://hauntedsidewalks.com/tours/alpha/</loc>')
    expect(xml.startsWith('<?xml')).toBe(true)
  })
})

describe('escapeHtml', () => {
  it('escapes attribute-breaking characters', () => {
    expect(escapeHtml(`"<a>'&`)).toBe('&quot;&lt;a&gt;&#39;&amp;')
  })
})

describe('shipped tour data', () => {
  const cityData = loadCityData('public')

  it('has a committed share-image photo that exists in tour data', () => {
    for (const [key, photo] of Object.entries(SHARE_PHOTOS)) {
      const data = cityData.find(({ city }) => city.id === photo.city)
      expect(data, key).toBeTruthy()
      if (key !== 'site') expect(sharePhotoCredit(key, data.tour)).toBeTruthy()
    }
  })

  it('computes a walk length for every city', () => {
    for (const { city, tour, route } of cityData) {
      expect(walkStats(tour, route).distanceKm, city.id).toBeGreaterThan(0)
    }
  })
})
