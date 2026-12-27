import { describe, it, expect } from 'vitest'
import { capturePower, captureSparks, plusSize, SHAKE_MS, shakeAmplitude, shakeAt, SLOW_MS, slowTime } from '../fxMath'

describe('capture strength', () => {
  it('5, 20 and 60 cells differ clearly', () => {
    const [a, b, c] = [5, 20, 60].map(capturePower)
    expect(b).toBeGreaterThan(a * 1.8)
    expect(c).toBeGreaterThan(b * 1.6)
    expect(c).toBe(1)
    expect(capturePower(200)).toBe(1)
  })

  it('more cells give more sparks on FULL; LITE keeps its present number', () => {
    expect([5, 20, 60].map((n) => captureSparks(n, false))).toEqual([13, 28, 64])
    expect(captureSparks(300, false)).toBe(64)
    expect([5, 12, 60].map((n) => captureSparks(n, true))).toEqual([7, 8, 10])
  })

  it('"+N" grows with the capture and is never smaller than before', () => {
    const sizes = [1, 5, 20, 60, 200].map(plusSize)
    expect(sizes[0]).toBeGreaterThanOrEqual(18)
    expect(sizes[2]).toBeGreaterThan(sizes[1] + 3)
    expect(sizes[3]).toBeGreaterThan(sizes[2] + 5)
    expect(sizes[4]).toBe(sizes[3])
  })
})

describe('slowTime: замедление частиц удара', () => {
  it('particles start slowly for 300–400 ms, then fly at normal speed without a jump', () => {
    expect(SLOW_MS).toBeGreaterThanOrEqual(300)
    expect(SLOW_MS).toBeLessThanOrEqual(400)
    expect(slowTime(0)).toBe(0)
    expect(slowTime(-50)).toBe(-50)
    expect(slowTime(200)).toBeLessThan(100)
    expect(slowTime(SLOW_MS + 1) - slowTime(SLOW_MS - 1)).toBeLessThan(2)
    expect(slowTime(SLOW_MS + 300) - slowTime(SLOW_MS + 200)).toBeCloseTo(100)
  })
})

describe('board shake', () => {
  it('starts at 12 cells and never exceeds 3 px', () => {
    expect(shakeAmplitude(11)).toBe(0)
    expect(shakeAmplitude(12)).toBeGreaterThan(0)
    expect(shakeAmplitude(60)).toBe(3)
    expect(shakeAmplitude(300)).toBe(3)
  })

  it('fades out within 200 ms and never uncovers the board edges', () => {
    const size = 360
    let before = Infinity
    for (let t = 0; t < SHAKE_MS; t += 5) {
      const { x, y, scale } = shakeAt(t, 3, size)
      const reach = Math.max(Math.abs(x), Math.abs(y))
      expect(reach).toBeLessThanOrEqual(3)
      // Содержимое увеличено вокруг центра ровно настолько, чтобы сдвиг не открыл край.
      expect(((scale - 1) * size) / 2).toBeGreaterThanOrEqual(reach - 1e-9)
      expect(scale).toBeLessThanOrEqual(before)
      before = scale
    }
    expect(SHAKE_MS).toBeLessThanOrEqual(200)
    expect(shakeAt(SHAKE_MS, 3, size)).toEqual({ x: 0, y: 0, scale: 1 })
    expect(shakeAt(-1, 3, size)).toEqual({ x: 0, y: 0, scale: 1 })
  })
})
