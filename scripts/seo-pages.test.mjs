import { describe, expect, it } from 'vitest'
import {
  ROOT_PLACEHOLDER,
  HEAD_PLACEHOLDER,
  SHARE_PHOTOS,
  MAX_SITE_DESCRIPTION_LENGTH,
  buildSitemap,
  cityDataFiles,
  cityHead,
  cityJsonLd,
  cityRoot,
  escapeHtml,
  fillTemplate,
  loadCityData,
  notFoundHead,
  notFoundRoot,
  parseAddress,
  renderJsonLd,
  sharePhotoCredit,
  siteDescription,
  sitemapLastmods,
  startHead,
  startJsonLd,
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

  it('keeps the site description short and names the countries (FAT-321)', () => {
    const toronto = {
      ...DATA,
      city: { ...DATA.city, id: 'beta', name: 'Beta Town' },
      tour: {
        ...TOUR,
        stops: [{ ...TOUR.stops[0], address: '1 King St W, Toronto, ON M5H 1A1' }],
      },
    }
    const usOnly = {
      ...DATA,
      tour: {
        ...TOUR,
        stops: [{ ...TOUR.stops[0], address: '1 Main St, Alpha, MA 01970' }],
      },
    }
    expect(siteDescription([usOnly, toronto])).toBe(
      'Free self-guided ghost walks in 2 US and Canadian cities. GPS route, walking directions and narration that starts when you reach each stop.',
    )
    expect(siteDescription([usOnly])).toContain('in 1 US city.')
    const head = startHead([usOnly, toronto])
    expect(head).toContain('https://hauntedsidewalks.com/og/site.jpg')
    const description = siteDescription([usOnly, toronto])
    for (const name of [
      'name="description"',
      'property="og:description"',
      'name="twitter:description"',
    ]) {
      expect(head).toContain(`<meta ${name} content="${description}" />`)
    }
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
  it('has no <lastmod> without a date', () => {
    expect(buildSitemap([DATA])).not.toContain('<lastmod>')
  })

  it('uses one date for every URL when given a string', () => {
    const xml = buildSitemap([DATA], '2027-01-01')
    expect(xml.match(/<lastmod>2027-01-01<\/lastmod>/g)).toHaveLength(2)
  })

  it('writes each page its own date (FAT-321)', () => {
    const beta = { ...DATA, city: { ...DATA.city, id: 'beta' } }
    const commits = {
      'public/tours/index.json': '2026-11-01',
      'public/tours/alpha/tour.json': '2026-12-27',
    }
    const lastmod = sitemapLastmods(
      [DATA, beta],
      (files) => commits[files[0]] ?? null,
      '2027-01-01',
    )
    const xml = buildSitemap([DATA, beta], lastmod)
    expect(xml).toContain(
      '<loc>https://hauntedsidewalks.com/tours/alpha/</loc>\n    <lastmod>2026-12-27</lastmod>',
    )
    // beta has no commit date: build date.
    expect(xml).toContain(
      '<loc>https://hauntedsidewalks.com/tours/beta/</loc>\n    <lastmod>2027-01-01</lastmod>',
    )
    // start page: newest of the registry and every city.
    expect(xml).toContain(
      '<loc>https://hauntedsidewalks.com/</loc>\n    <lastmod>2027-01-01</lastmod>',
    )
  })

  it('dates the start page by its newest input', () => {
    const lastmod = sitemapLastmods(
      [DATA],
      (files) => (files[0] === 'public/tours/index.json' ? '2026-10-01' : '2026-12-27'),
      '2027-01-01',
    )
    expect(lastmod('/')).toBe('2026-12-27')
    expect(lastmod('/tours/alpha/')).toBe('2026-12-27')
  })

  it('dates a city by its tour and route files', () => {
    expect(cityDataFiles('alpha')).toEqual([
      'public/tours/alpha/tour.json',
      'public/tours/alpha/route.geojson',
    ])
  })
})

describe('parseAddress (FAT-321)', () => {
  it('splits a US address', () => {
    expect(parseAddress('219 Tremont St, Boston, MA 02116')).toEqual({
      '@type': 'PostalAddress',
      streetAddress: '219 Tremont St',
      addressLocality: 'Boston',
      addressRegion: 'MA',
      postalCode: '02116',
      addressCountry: 'US',
    })
  })

  it('splits a Canadian address and drops a parenthetical note', () => {
    expect(
      parseAddress('130 Queen Street West, Toronto, ON M5H 2N6 (east gate)'),
    ).toEqual({
      '@type': 'PostalAddress',
      streetAddress: '130 Queen Street West',
      addressLocality: 'Toronto',
      addressRegion: 'ON',
      postalCode: 'M5H 2N6',
      addressCountry: 'CA',
    })
  })

  it('keeps a multi-part street and allows no postcode', () => {
    expect(
      parseAddress(
        'Georgetown University, 37th Street NW at O Street NW, Washington, DC',
      ),
    ).toEqual({
      '@type': 'PostalAddress',
      streetAddress: 'Georgetown University, 37th Street NW at O Street NW',
      addressLocality: 'Washington',
      addressRegion: 'DC',
      addressCountry: 'US',
    })
  })

  it('keeps an address it cannot split as streetAddress', () => {
    expect(parseAddress('1 Main St')).toEqual({
      '@type': 'PostalAddress',
      streetAddress: '1 Main St',
    })
  })
})

describe('JSON-LD (FAT-321)', () => {
  it('describes the site and lists every city page on the start page', () => {
    const [site, list] = startJsonLd([DATA])['@graph']
    expect(site).toEqual({
      '@type': 'WebSite',
      '@id': 'https://hauntedsidewalks.com/#website',
      name: 'Haunted Sidewalks',
      url: 'https://hauntedsidewalks.com/',
    })
    expect(list['@type']).toBe('ItemList')
    expect(list.itemListElement).toEqual([
      {
        '@type': 'ListItem',
        position: 1,
        name: 'Alpha Ghosts',
        url: 'https://hauntedsidewalks.com/tours/alpha/',
      },
    ])
  })

  it('describes a city walk, its stops in order and its breadcrumb', () => {
    const [trip, breadcrumb] = cityJsonLd(DATA)['@graph']
    expect(trip).toMatchObject({
      '@type': 'TouristTrip',
      name: 'Alpha: self-guided ghost walk',
      description: 'A tour of Alpha.',
      url: 'https://hauntedsidewalks.com/tours/alpha/',
      image: 'https://hauntedsidewalks.com/og/alpha.jpg',
      offers: {
        '@type': 'Offer',
        price: 0,
        priceCurrency: 'USD',
        url: 'https://hauntedsidewalks.com/tours/alpha/',
      },
    })
    expect(trip.itinerary.itemListElement).toEqual([
      {
        '@type': 'ListItem',
        position: 1,
        item: {
          '@type': 'TouristAttraction',
          name: 'First <Stop>',
          address: { '@type': 'PostalAddress', streetAddress: '1 Main St' },
        },
      },
      {
        '@type': 'ListItem',
        position: 2,
        item: {
          '@type': 'TouristAttraction',
          name: 'Second',
          address: { '@type': 'PostalAddress', streetAddress: '2 Main St' },
        },
      },
    ])
    expect(breadcrumb).toEqual({
      '@type': 'BreadcrumbList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: 'Haunted Sidewalks',
          item: 'https://hauntedsidewalks.com/',
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: 'Alpha',
          item: 'https://hauntedsidewalks.com/tours/alpha/',
        },
      ],
    })
  })

  it('makes no claims the page does not', () => {
    const json = JSON.stringify([cityJsonLd(DATA), startJsonLd([DATA])])
    for (const key of [
      'aggregateRating',
      'review',
      'event',
      'openingHours',
      'startDate',
    ]) {
      expect(json).not.toContain(`"${key}"`)
    }
    // The only price is the "free" the page states.
    expect(json.match(/"price":/g)).toHaveLength(1)
    expect(json).toContain('"price":0,')
  })

  it('prices a Canadian walk in CAD', () => {
    const toronto = {
      ...DATA,
      tour: {
        ...TOUR,
        stops: [{ ...TOUR.stops[0], address: '60 Queen St W, Toronto, ON M5H 2M4' }],
      },
    }
    expect(cityJsonLd(toronto)['@graph'][0].offers.priceCurrency).toBe('CAD')
  })

  it('renders a data block that cannot close its script element early', () => {
    const html = renderJsonLd({ name: '</script><script>alert(1)</script> & \u2028' })
    expect(html.startsWith('<script type="application/ld+json">')).toBe(true)
    expect(html.match(/<\/script>/g)).toHaveLength(1)
    const json = html.slice(
      '<script type="application/ld+json">'.length,
      -'</script>'.length,
    )
    expect(JSON.parse(json).name).toBe('</script><script>alert(1)</script> & \u2028')
  })

  it('puts one JSON-LD block in each page head', () => {
    expect(cityHead(DATA).match(/application\/ld\+json/g)).toHaveLength(1)
    expect(startHead([DATA]).match(/application\/ld\+json/g)).toHaveLength(1)
    expect(notFoundHead()).not.toContain('ld+json')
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

  it('keeps the start-page description within 160 characters (FAT-321)', () => {
    const description = siteDescription(cityData)
    expect(description.length).toBeLessThanOrEqual(MAX_SITE_DESCRIPTION_LENGTH)
    expect(description).toContain(`${cityData.length} US and Canadian cities`)
    // The full city list stays in the visible start-page text.
    const root = startRoot(cityData)
    for (const { city } of cityData) expect(root).toContain(escapeHtml(city.name))
  })

  it('splits every stop address into city, region and country', () => {
    for (const { tour } of cityData) {
      for (const stop of tour.stops) {
        const address = parseAddress(stop.address)
        expect(address.addressLocality, stop.address).toBeTruthy()
        expect(address.addressRegion, stop.address).toMatch(/^[A-Z]{2}$/)
        expect(['US', 'CA'], stop.address).toContain(address.addressCountry)
      }
    }
  })

  it('computes a walk length for every city', () => {
    for (const { city, tour, route } of cityData) {
      expect(walkStats(tour, route).distanceKm, city.id).toBeGreaterThan(0)
    }
  })
})
