import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

const SCRIPT = readFileSync(
  new URL('../public/sw-retire-caches.js', import.meta.url),
  'utf8',
)

function run(hostname) {
  const listeners = {}
  const deleted = []
  const self = {
    location: { hostname },
    addEventListener: (type, fn) => (listeners[type] ??= []).push(fn),
    skipWaiting: vi.fn(),
    registration: { unregister: vi.fn(async () => true) },
  }
  const caches = {
    keys: async () => ['workbox-precache', 'tour-data-v2'],
    delete: async (name) => deleted.push(name),
  }
  vm.runInNewContext(SCRIPT, { self, caches })
  const fire = async (type) => {
    const waits = []
    const event = {
      waitUntil: (promise) => waits.push(promise),
      stopImmediatePropagation: vi.fn(),
    }
    for (const fn of listeners[type] ?? []) fn(event)
    await Promise.all(waits)
    return event
  }
  return { self, listeners, deleted, fire }
}

describe('service worker on the old address', () => {
  it('keeps Workbox out, empties every cache and unregisters', async () => {
    const sw = run('chickennuggets.win')
    for (const type of ['install', 'activate', 'fetch']) {
      const event = await sw.fire(type)
      expect(event.stopImmediatePropagation).toHaveBeenCalled()
    }
    expect(sw.self.skipWaiting).toHaveBeenCalled()
    expect(sw.deleted).toEqual(
      expect.arrayContaining(['workbox-precache', 'tour-data-v2']),
    )
    expect(sw.self.registration.unregister).toHaveBeenCalled()
  })

  it('leaves the worker on the main address alone', async () => {
    const sw = run('hauntedsidewalks.com')
    expect(sw.listeners.install).toBeUndefined()
    expect(sw.listeners.fetch).toBeUndefined()
    const event = await sw.fire('activate')
    expect(event.stopImmediatePropagation).not.toHaveBeenCalled()
    expect(sw.self.registration.unregister).not.toHaveBeenCalled()
  })
})
