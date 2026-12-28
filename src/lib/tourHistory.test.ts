/**
 * FAT-271: browser Back during a tour must land on an in-app screen, never
 * `about:blank`. These run against a small in-memory History that fires
 * popstate the way a browser does on back().
 */
import { describe, expect, it, vi } from 'vitest'
import { createTourHistory, TOUR_HISTORY_KEY, type HistoryLike } from './tourHistory'

class FakeHistory implements HistoryLike {
  entries: unknown[] = [null]
  index = 0
  onPop: (state: unknown) => void = () => {}

  get state() {
    return this.entries[this.index]
  }
  get length() {
    return this.entries.length
  }
  pushState(data: unknown) {
    this.entries = this.entries.slice(0, this.index + 1)
    this.entries.push(data)
    this.index += 1
  }
  replaceState(data: unknown) {
    this.entries[this.index] = data
  }
  back() {
    if (this.index === 0) throw new Error('Back would leave the app')
    this.index -= 1
    this.onPop(this.state)
  }
}

function setup() {
  const history = new FakeHistory()
  const tourHistory = createTourHistory(history)
  const handlers = { onBackWhileWalking: vi.fn(), onBackExit: vi.fn() }
  let walking = false
  history.onPop = (state) => tourHistory.popstate(state, walking, handlers)
  return {
    history,
    tourHistory,
    handlers,
    setWalking: (value: boolean) => {
      walking = value
    },
  }
}

describe('tourHistory (FAT-271)', () => {
  it('adds one entry when the tour starts, for the same URL', () => {
    const { history, tourHistory } = setup()
    tourHistory.enter()
    tourHistory.enter()
    expect(history.length).toBe(2)
    expect(history.state).toEqual({ [TOUR_HISTORY_KEY]: expect.any(String) })
    expect(tourHistory.active).toBe(true)
  })

  it('Back mid-walk stays in the tour and asks before ending', () => {
    const { history, tourHistory, handlers, setWalking } = setup()
    tourHistory.enter()
    setWalking(true)
    history.back()
    expect(handlers.onBackWhileWalking).toHaveBeenCalledTimes(1)
    expect(handlers.onBackExit).not.toHaveBeenCalled()
    // The tour entry is back on top, so a second Back asks again instead of
    // leaving the app.
    expect(history.index).toBe(1)
    expect(tourHistory.active).toBe(true)
    history.back()
    expect(handlers.onBackWhileWalking).toHaveBeenCalledTimes(2)
  })

  it('confirming after Back returns to the start entry without leaving the app', () => {
    const { history, tourHistory, handlers, setWalking } = setup()
    tourHistory.enter()
    setWalking(true)
    history.back()
    // Walker taps "Yes, end tour": the app stops the tour, phase -> idle.
    setWalking(false)
    tourHistory.leave()
    expect(history.index).toBe(0)
    expect(history.state).toBeNull()
    expect(handlers.onBackExit).not.toHaveBeenCalled()
    expect(tourHistory.active).toBe(false)
  })

  it('Back from the GPS explainer or completion screen ends the tour at once', () => {
    const { history, tourHistory, handlers } = setup()
    tourHistory.enter()
    history.back()
    expect(handlers.onBackExit).toHaveBeenCalledTimes(1)
    expect(handlers.onBackWhileWalking).not.toHaveBeenCalled()
    expect(history.index).toBe(0)
    // The phase then goes idle; leave() must not pop a second time.
    tourHistory.leave()
    expect(history.index).toBe(0)
  })

  it('ending in-app (End tour button) removes the tour entry and ignores its popstate', () => {
    const { history, tourHistory, handlers, setWalking } = setup()
    tourHistory.enter()
    setWalking(true)
    setWalking(false)
    tourHistory.leave()
    expect(history.index).toBe(0)
    expect(handlers.onBackExit).not.toHaveBeenCalled()
    expect(handlers.onBackWhileWalking).not.toHaveBeenCalled()
    // A new tour gets a fresh entry.
    tourHistory.enter()
    expect(history.length).toBe(2)
  })

  it('after a reload mid-tour, init() clears the stale marker', () => {
    const history = new FakeHistory()
    history.pushState({ [TOUR_HISTORY_KEY]: 'tour-1' })
    const tourHistory = createTourHistory(history)
    tourHistory.init()
    expect(history.state).toBeNull()
    expect(tourHistory.active).toBe(false)
  })

  it('leaves unrelated history state alone', () => {
    const history = new FakeHistory()
    history.replaceState({ other: 1 })
    createTourHistory(history).init()
    expect(history.state).toEqual({ other: 1 })
  })

  it('ignores popstate when no tour is running', () => {
    const { tourHistory, handlers } = setup()
    tourHistory.popstate(null, false, handlers)
    tourHistory.popstate({ [TOUR_HISTORY_KEY]: 'tour-9' }, true, handlers)
    expect(handlers.onBackExit).not.toHaveBeenCalled()
    expect(handlers.onBackWhileWalking).not.toHaveBeenCalled()
  })
})
