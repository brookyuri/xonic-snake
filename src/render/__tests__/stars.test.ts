import { describe, it, expect } from 'vitest'
import { Texture, type Sprite } from 'pixi.js'
import { Stars } from '../pixi2026/stars'

const SIZE = 360
const CELL = 18
const make = (reduced = false, lite = false) => {
  const s = new Stars(reduced)
  s.layout(Texture.WHITE, SIZE, CELL, lite)
  s.frame(1000)
  return s
}
const all = (s: Stars) => s.container.children as Sprite[]
const places = (s: Stars) => all(s).map((c) => [c.x, c.y])

describe('Stars', () => {
  it('30–40 dim small stars that cannot be taken for a ball', () => {
    const stars = all(make())
    expect(stars.length).toBeGreaterThanOrEqual(30)
    expect(stars.length).toBeLessThanOrEqual(40)
    for (const s of stars) {
      expect(s.alpha).toBeGreaterThan(0)
      expect(s.alpha).toBeLessThanOrEqual(0.5)
      expect(s.width).toBeLessThan(CELL * 0.35)
    }
  })

  it('drifts very slowly and stays on the board', () => {
    const s = make()
    const before = places(s)
    s.frame(2000)
    places(s).forEach(([x, y], i) => {
      const moved = Math.hypot(x - before[i][0], y - before[i][1])
      expect(moved).toBeGreaterThan(0)
      if (moved < SIZE / 2) expect(moved).toBeLessThan(4)
    })
    for (const t of [60_000, 600_000]) {
      s.frame(t)
      for (const [x, y] of places(s)) expect(Math.min(x, y) >= 0 && Math.max(x, y) <= SIZE).toBe(true)
    }
  })

  it('reduced motion: the stars stand still; LITE: no stars', () => {
    const still = make(true)
    const before = places(still)
    still.frame(9000)
    expect(places(still)).toEqual(before)
    expect(all(make(false, true)).every((s) => s.alpha === 0)).toBe(true)
  })

  it('a new layout reuses the same sprites', () => {
    const s = make()
    const sprites = [...all(s)]
    s.layout(Texture.WHITE, 200, 10, true)
    s.layout(Texture.WHITE, 200, 10, false)
    s.frame(5000)
    expect(all(s)).toEqual(sprites)
    for (const [x, y] of places(s)) expect(Math.max(x, y)).toBeLessThanOrEqual(200)
  })
})
