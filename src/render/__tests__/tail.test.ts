import { describe, it, expect } from 'vitest'
import { Texture, type Sprite } from 'pixi.js'
import { TAPER_CELLS, tailRibbon, tailWidth, type Pt } from '../geometry'
import { HeadTrail } from '../pixi2026/headTrail'

const C = 20
const at = (x: number, y: number): Pt => ({ x: x * C, y: y * C })

describe('tailWidth: плавное сужение', () => {
  it('grows from a thin tip to the full body without steps', () => {
    expect(tailWidth(0)).toBeCloseTo(0.3)
    expect(tailWidth(TAPER_CELLS)).toBe(1)
    expect(tailWidth(50)).toBe(1)
    for (let s = 0; s < TAPER_CELLS + 1; s += 0.05) {
      const step = tailWidth(s + 0.05) - tailWidth(s)
      expect(step).toBeGreaterThanOrEqual(0)
      expect(step).toBeLessThan(0.03)
    }
  })
})

describe('tailRibbon', () => {
  const width = (s: number) => 10 * tailWidth(s)

  it('a straight tail is one strip per cell and its edges follow the width', () => {
    const [first, second, ...rest] = tailRibbon([at(0, 0), at(1, 0), at(2, 0)], C, width)
    expect(rest).toEqual([])
    const half = (poly: Pt[], x: number) => Math.max(...poly.filter((p) => Math.abs(p.x - x) < 1e-6).map((p) => p.y))
    expect(half(first, C)).toBeCloseTo(width(1) / 2)
    expect(half(second, C)).toBeCloseTo(width(1) / 2)
    expect(half(second, 2 * C)).toBeCloseTo(width(2) / 2)
  })

  it('the tip is rounded and stays inside its own cell', () => {
    const [first] = tailRibbon([at(0, 0), at(1, 0)], C, width)
    const left = Math.min(...first.map((p) => p.x))
    expect(left).toBeCloseTo(-width(0) / 2)
    expect(left).toBeGreaterThan(-C / 2)
  })

  it('a turn gets a round outer corner, also when the head turns right after the tail', () => {
    const corner = tailRibbon([at(0, 0), at(1, 0), at(1, 1)], C, width)
    expect(corner).toHaveLength(3)
    const reach = Math.max(...corner[1].map((p) => Math.hypot(p.x - C, p.y)))
    expect(reach).toBeCloseTo(width(1) / 2)
    expect(tailRibbon([at(0, 0), at(1, 0)], C, width, 0, at(1, 1))).toHaveLength(2)
    expect(tailRibbon([at(0, 0), at(1, 0)], C, width, 0, at(2, 0))).toHaveLength(1)
  })
})

describe('HeadTrail: шлейф и искры из-под головы', () => {
  const lit = (t: HeadTrail) => (t.container.children as Sprite[]).filter((s) => s.alpha > 0).length
  /** Голова идёт вправо 1 с по клетке за 180 мс. */
  const run = (t: HeadTrail, on = true, from = 0, ms = 1000) => {
    for (let now = from; now <= from + ms; now += 16) t.frame({ x: (now / 180) * C, y: 0 }, 0, on, now)
  }
  const trail = () => {
    const t = new HeadTrail(0x22e5ff)
    t.setTextures(Texture.WHITE, Texture.WHITE, C)
    return t
  }

  it('glows behind a moving head and fades when the head stops', () => {
    const t = trail()
    run(t)
    expect(lit(t)).toBeGreaterThan(3)
    for (let now = 1016; now < 2000; now += 16) t.frame({ x: (1000 / 180) * C, y: 0 }, 0, true, now)
    expect(lit(t)).toBe(0)
  })

  it('a long pause between frames leaves no spot lit', () => {
    const t = trail()
    run(t)
    t.frame({ x: (1000 / 180) * C, y: 0 }, 0, true, 5000)
    expect(lit(t)).toBe(0)
  })

  it('switched off (LITE, death): nothing new appears', () => {
    const t = trail()
    run(t, false)
    expect(lit(t)).toBe(0)
  })

  it('creates no sprites on frames and leaves no streak after a jump', () => {
    const t = trail()
    const n = t.container.children.length
    run(t)
    t.frame({ x: 900, y: 900 }, 0, true, 1016)
    const near = (t.container.children as Sprite[]).filter((s) => s.alpha > 0 && s.x > 200 && s.x < 880)
    expect(near).toEqual([])
    expect(t.container.children.length).toBe(n)
  })
})
