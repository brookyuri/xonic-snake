import { describe, it, expect } from 'vitest'
import { summarizeMotion, type MotionSample } from '../motion'

const TICK = 200

/** Ровное движение: кадры каждые dt мс, тик ровно по плану; первый тик — в момент 0. */
function even(frames: number, dt: number, from = 0, firstTick = 1): MotionSample[] {
  return Array.from({ length: frames }, (_, i) => {
    const progress = (i * dt) / TICK
    return { at: from + i * dt, tick: firstTick + Math.floor(progress), alpha: progress % 1, running: true }
  })
}
const still = (at: number, tick: number): MotionSample => ({ at, tick, alpha: 1, running: false })

describe('summarizeMotion — рывки движения (?perf)', () => {
  it('nothing measured: null, not a perfect zero', () => {
    expect(summarizeMotion([], TICK)).toBeNull()
    expect(summarizeMotion([still(0, 0), still(16, 0)], TICK)).toBeNull()
  })

  it('even motion across ticks has no jerks and ratio 1', () => {
    expect(summarizeMotion(even(101, 10), TICK)).toEqual({ unevenPerSec: 0, maxRatio: 1, longGapsPerSec: 0 })
  })

  it('a tick that restarts alpha from 0 is a jerk: 1.8 of the normal step', () => {
    // Последний кадр перед тиком — 0.82 тика, на следующем (через 0.1 тика) — сразу 1.0.
    const s: MotionSample[] = [
      { at: 0, tick: 1, alpha: 0.72, running: true },
      { at: 20, tick: 1, alpha: 0.82, running: true },
      { at: 40, tick: 2, alpha: 0, running: true },
      { at: 60, tick: 2, alpha: 0.1, running: true },
    ]
    const m = summarizeMotion(s, TICK)!
    expect(m.maxRatio).toBe(1.8)
    expect(m.unevenPerSec).toBe(16.7) // 1 рывок за 60 мс
  })

  it('a frozen position is a jerk too, 0.7 and 1.3 are the bounds', () => {
    const steps = (ratio: number) => {
      const alpha = 0.1 + (ratio * 20) / TICK
      return summarizeMotion([{ at: 0, tick: 1, alpha: 0.1, running: true }, { at: 20, tick: 1, alpha, running: true }], TICK)!.unevenPerSec
    }
    expect(steps(0)).toBeGreaterThan(0)
    expect(steps(0.65)).toBeGreaterThan(0)
    expect(steps(0.75)).toBe(0)
    expect(steps(1.25)).toBe(0)
    expect(steps(1.35)).toBeGreaterThan(0)
  })

  it('a dropped frame with the right position is a long gap, not a jerk', () => {
    const s = even(101, 10)
    s.splice(50, 1)
    expect(summarizeMotion(s, TICK)).toEqual({ unevenPerSec: 0, maxRatio: 1, longGapsPerSec: 1 })
  })

  it('frames before the first tick are not counted', () => {
    const waiting = [0, 10, 20].map((at) => ({ at, tick: 0, alpha: 1, running: true }))
    expect(summarizeMotion(waiting, TICK)).toBeNull()
    expect(summarizeMotion([still(-10, 0), ...waiting, ...even(101, 10, 30)], TICK)).toEqual({ unevenPerSec: 0, maxRatio: 1, longGapsPerSec: 0 })
  })

  it('pairs across a break (countdown, pause, lost life, level screen) are not counted', () => {
    const before = even(101, 10) // до тика 6
    // Пауза, отсчёт, затем игра идёт, но первого тика после перерыва ещё нет: змея стоит.
    const pause = [still(1010, 6), still(3000, 6)]
    const waiting = [3010, 3020, 3030].map((at) => ({ at, tick: 6, alpha: 1, running: true }))
    const after = even(101, 10, 3040, 7)
    expect(summarizeMotion([...before, ...pause, ...waiting, ...after], TICK)).toEqual({ unevenPerSec: 0, maxRatio: 1, longGapsPerSec: 0 })
  })
})
