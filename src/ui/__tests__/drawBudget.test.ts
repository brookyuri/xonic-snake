import { describe, it, expect } from 'vitest'
import { nextHalfRate, PauseGate, PAUSE_DRAW_MS } from '../drawBudget'

describe('nextHalfRate — рисовать через кадр', () => {
  const run = (averages: number[], start = false) => {
    let half = start
    return averages.map((ms) => (half = nextHalfRate(half, ms)))
  }

  it('turns on only above 6 ms', () => {
    expect(run([1, 5, 6, 6.1])).toEqual([false, false, false, true])
  })

  it('turns off only below 4 ms', () => {
    expect(run([5.9, 4, 3.9], true)).toEqual([true, true, false])
  })

  it('an average wandering between 4 and 6 ms never switches the mode', () => {
    const wander = [4.1, 5.9, 4.5, 6, 4, 5.5]
    expect(run(wander, false)).toEqual(wander.map(() => false))
    expect(run(wander, true)).toEqual(wander.map(() => true))
  })
})

describe('PauseGate — поле на паузе', () => {
  /** Сколько кадров нарисовано на отрезке (60 Гц). */
  const drawn = (gate: PauseGate, from: number, to: number) => {
    let n = 0
    for (let t = from; t < to; t += 1000 / 60) if (gate.shouldDraw(t)) n++
    return n
  }

  it('draws every frame while not paused', () => {
    expect(drawn(new PauseGate(), 0, 5000)).toBe(300)
  })

  it('on pause draws one more second (effects finish), then stops', () => {
    const gate = new PauseGate()
    gate.setPaused(true, 5000)
    expect(drawn(gate, 5000, 5000 + PAUSE_DRAW_MS)).toBe(60)
    expect(drawn(gate, 5000 + PAUSE_DRAW_MS, 60_000)).toBe(0)
  })

  it('then draws exactly one frame per change (update, resize, new renderer)', () => {
    const gate = new PauseGate()
    gate.setPaused(true, 0)
    drawn(gate, 0, 3000)
    gate.invalidate()
    gate.invalidate()
    expect(drawn(gate, 3000, 6000)).toBe(1)
    gate.invalidate()
    expect(drawn(gate, 6000, 9000)).toBe(1)
  })

  it('a pause while the tab is hidden: the first frame after the return is still drawn', () => {
    const gate = new PauseGate()
    gate.setPaused(true, 0)
    expect(drawn(gate, 60_000, 61_000)).toBe(1)
  })

  it('draws every frame again after RESUME; repeating the same state does not restart the second', () => {
    const gate = new PauseGate()
    gate.setPaused(true, 0)
    drawn(gate, 0, 3000)
    gate.setPaused(true, 3000)
    expect(drawn(gate, 3000, 4000)).toBe(0)
    gate.setPaused(false, 4000)
    expect(drawn(gate, 4000, 5000)).toBe(60)
  })
})
