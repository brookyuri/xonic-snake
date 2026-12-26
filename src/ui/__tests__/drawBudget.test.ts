import { describe, it, expect } from 'vitest'
import { nextHalfRate } from '../drawBudget'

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
