// Types for the parts of seo-pages.mjs that vite.config.ts uses.

export interface CityPageData {
  city: { id: string; name: string; description: string; defaultTour: string }
  tour: { id: string; name: string; stops: unknown[] }
  route: unknown
}

export interface ShareImageCredit {
  credit: string
  license: string
  sourceUrl: string
}

export function loadCityData(publicDir: string): CityPageData[]
export function cityPagePath(cityId: string): string
export function startHead(cityData: CityPageData[]): string
export function startRoot(cityData: CityPageData[]): string
export function cityHead(data: CityPageData): string
export function cityRoot(data: CityPageData, credit?: ShareImageCredit | null): string
export function sharePhotoCredit(
  cityId: string,
  tour: CityPageData['tour'],
): ShareImageCredit | null
export function fillTemplate(template: string, head: string, root: string): string
export const NOT_FOUND_PATH: string
export function notFoundHead(): string
export function notFoundRoot(cityData: CityPageData[]): string
export function stripAppScripts(html: string): string
export function buildSitemap(
  cityData: CityPageData[],
  lastmod?: string | ((path: string) => string | undefined),
): string
export function sitemapLastmods(
  cityData: CityPageData[],
  commitDate: (files: string[]) => string | null,
  buildDate: string,
): (path: string) => string | undefined
export function gitCommitDate(files: string[], cwd: string): string | null
