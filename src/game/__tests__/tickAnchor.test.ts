import { describe, it, expect } from 'vitest'
import { TickController, type TickResult } from '../match'
import type { Direction } from '../../engine/types'

const START = 1000
const COUNTDOWN = 3000

/** Цикл тиков без правил игры: здесь важно только время. */
class Ticker extends TickController<number, never> {
  protected direction(): Direction {
    return 'UP'
  }
  protected resolveTick(state: number): TickResult<number, never> {
    return { state: state + 1, events: [], queue: [], phase: 'RUNNING' }
  }
}

function setup(tickMs: number) {
  let t = START
  const c = new Ticker({ tickMs, now: () => t }, 0)
  /** Кадр с временем time; код кадра исполняется на lag мс позже его начала. */
  const frame = (time: number, lag = 0) => {
    t = time + lag
    c.frame(time)
    return c.snapshot.ticks + c.alpha(time)
  }
  return { c, frame, clock: (v: number) => void (t = v) }
}

describe('положение между клетками считается от планового времени тика', () => {
  for (const hz of [60, 90, 120]) {
    for (const tickMs of [180, 280, 400]) {
      it(`${hz} Hz × ${tickMs} ms: every drawn frame moves exactly by the time passed`, () => {
        const { c, frame } = setup(tickMs)
        const dt = 1000 / hz
        let prev: number | null = null
        let frames = 0
        for (let i = 0; i * dt < COUNTDOWN + 20 * tickMs; i++) {
          // Код кадра стартует с разной задержкой — на положение она не влияет.
          const position = frame(START + i * dt, i % 5)
          if (c.snapshot.ticks === 0) continue
          if (prev !== null) {
            expect(((position - prev) * tickMs) / dt).toBeCloseTo(1, 6)
            frames++
          }
          prev = position
        }
        expect(frames).toBeGreaterThan(18 * tickMs / dt)
      })
    }
  }

  it('a tick late by less than tickMs keeps the plan; lastTickAt stays the actual moment', () => {
    const { c, frame } = setup(200)
    frame(START + COUNTDOWN)
    const plan = START + COUNTDOWN + 200
    expect(frame(plan + 50, 3)).toBeCloseTo(1.25)
    expect(c.snapshot.tickAnchorAt).toBe(plan)
    expect(c.snapshot.lastTickAt).toBe(plan + 53)
    frame(plan + 199)
    expect(c.snapshot.ticks).toBe(1)
    frame(plan + 200)
    expect(c.snapshot.ticks).toBe(2)
  })

  it('a tick late by tickMs or more moves the plan to now: one tick, alpha 0', () => {
    for (const late of [200, 730]) {
      const { c, frame } = setup(200)
      frame(START + COUNTDOWN)
      const at = START + COUNTDOWN + 200 + late
      expect(frame(at)).toBe(1)
      expect(c.snapshot.tickAnchorAt).toBe(at)
      frame(at + 199)
      expect(c.snapshot.ticks).toBe(1)
      frame(at + 200)
      expect(c.snapshot.ticks).toBe(2)
    }
  })

  it('subscribers see the right anchor in the same update as the tick: anchor + tickMs = next tick', () => {
    for (const late of [0, 70, 500]) {
      const { c, frame } = setup(200)
      const seen: number[] = []
      c.subscribe(() => {
        if (c.snapshot.ticks === 1) seen.push(c.snapshot.tickAnchorAt)
      })
      frame(START + COUNTDOWN)
      frame(START + COUNTDOWN + 200 + late)
      expect(seen).toHaveLength(1)
      const next = seen[0] + 200
      frame(next - 1)
      expect(c.snapshot.ticks).toBe(1)
      frame(next)
      expect(c.snapshot.ticks).toBe(2)
    }
  })

  it('pause and resume: the snake stands until the first tick, then moves evenly from its plan', () => {
    const { c, frame, clock } = setup(200)
    frame(START + COUNTDOWN)
    frame(START + COUNTDOWN + 230)
    expect(c.snapshot.ticks).toBe(1)
    c.pause()
    expect(frame(START + COUNTDOWN + 300)).toBe(2) // alpha 1 — в своей клетке
    const resumed = START + 60_000
    clock(resumed)
    c.resume()
    frame(resumed + COUNTDOWN + 7)
    expect(c.snapshot.phase).toBe('RUNNING')
    expect(frame(resumed + COUNTDOWN + 100)).toBe(2)
    expect(frame(resumed + COUNTDOWN + 215)).toBeCloseTo(2.075)
    expect(frame(resumed + COUNTDOWN + 235)).toBeCloseTo(2.175)
  })

  it('a frame that began just before the countdown started still shows 3, not 4', () => {
    const { c } = setup(200)
    c.frame(START - 5)
    expect(c.snapshot.countdown).toBe(3)
  })
})
