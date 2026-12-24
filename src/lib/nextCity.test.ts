import { describe, expect, it } from 'vitest'
import type { CityEntry } from '../types/tour'
import { markCityCompleted, readCompletedCities, suggestNextCity } from './nextCity'

const city = (id: string) => ({ id, name: id }) as CityEntry
const cities = ['a', 'b', 'c', 'd'].map(city)

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  }
}

describe('suggestNextCity', () => {
  it('suggests the next city in the list, wrapping around', () => {
    expect(suggestNextCity(cities, 'a', [])?.id).toBe('b')
    expect(suggestNextCity(cities, 'd', [])?.id).toBe('a')
  })

  it('skips cities already finished on this device', () => {
    expect(suggestNextCity(cities, 'a', ['b', 'c'])?.id).toBe('d')
  })

  it('still suggests one when every other city is finished', () => {
    expect(suggestNextCity(cities, 'b', ['a', 'c', 'd'])?.id).toBe('c')
  })

  it('never suggests the current city', () => {
    expect(suggestNextCity([city('a')], 'a', [])).toBeNull()
    expect(suggestNextCity(cities, 'unknown', [])?.id).toBe('a')
  })
})

describe('completed cities', () => {
  it('remembers each finished city once', () => {
    const storage = memoryStorage()
    markCityCompleted('a', storage)
    markCityCompleted('a', storage)
    markCityCompleted('c', storage)
    expect(readCompletedCities(storage)).toEqual(['a', 'c'])
  })

  it('ignores corrupt storage', () => {
    const storage = memoryStorage()
    storage.setItem('haunted-walk:completed-cities', '{oops')
    expect(readCompletedCities(storage)).toEqual([])
    expect(readCompletedCities(null)).toEqual([])
  })
})
