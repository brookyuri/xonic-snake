import { describe, it, expect, vi } from 'vitest'
import { Texture, TextureSource } from 'pixi.js'
import { bounced, type BallMotion } from '../ballMotion'

const blank = () => new Texture({ source: new TextureSource({ width: 20, height: 20 }) })
vi.mock('../pixi2026/textures', async (original) => ({ ...(await original<object>()), ballTexture: () => blank(), ballGlowTexture: () => blank() }))
const { BallSprites, COMET } = await import('../pixi2026/balls')

const p = (x: number, y: number) => ({ x, y })
const move = (from: [number, number], to: [number, number]): BallMotion => ({ from: p(...from), to: p(...to), tick: 0 })

describe('bounced: отскок по смене направления', () => {
  it('a step that goes on straight is not a bounce', () => {
    expect(bounced(move([1, 1], [2, 2]), move([2, 2], [3, 3]))).toBe(false)
  })
  it('a change on one or both axes is a bounce', () => {
    expect(bounced(move([1, 1], [2, 2]), move([2, 2], [3, 1]))).toBe(true)
    expect(bounced(move([1, 1], [2, 2]), move([2, 2], [1, 1]))).toBe(true)
  })
  it('a standing ball, a first step and a jump are not bounces', () => {
    expect(bounced(undefined, move([2, 2], [3, 3]))).toBe(false)
    expect(bounced(move([2, 2], [2, 2]), move([2, 2], [3, 3]))).toBe(false)
    expect(bounced(move([1, 1], [2, 2]), move([2, 2], [2, 2]))).toBe(false)
    expect(bounced(move([1, 1], [2, 2]), move([9, 9], [8, 8]))).toBe(false)
  })
})

describe('BallSprites: комета и вспышка отскока', () => {
  const setup = (lite = false, reduced = false) => {
    const b = new BallSprites(reduced)
    b.lite = lite
    b.setCell(20, 1, Texture.WHITE)
    return b
  }
  const lit = (list: { alpha: number }[]) => list.filter((s) => s.alpha > 0)
  /** Два тика по 180 мс: прямо, затем отскок. */
  const play = (b: InstanceType<typeof BallSprites>, bounce = true) => {
    let now = 1000
    const steps = [
      { prev: p(5, 5), pos: p(6, 6) },
      { prev: p(6, 6), pos: bounce ? p(7, 5) : p(7, 7) },
    ]
    for (const s of steps) {
      b.update([s], 1, true, false, now)
      for (let i = 0; i < 11; i++) b.frame(i / 11, (now += 16))
    }
  }

  it('a flying ball has a fading tail that is dimmer than the ball', () => {
    const b = setup()
    play(b)
    const tail = lit(b.comet.children)
    expect(tail.length).toBe(COMET)
    for (const s of tail) expect(s.alpha).toBeLessThan(0.5)
    const alphas = b.comet.children.map((s) => s.alpha)
    expect([...alphas].sort((x, y) => y - x)).toEqual(alphas)
  })

  it('a bounce flashes once, a straight step does not', () => {
    const b = setup()
    play(b)
    expect(lit(b.flashes.children)).toHaveLength(1)
    const straight = setup()
    play(straight, false)
    expect(lit(straight.flashes.children)).toHaveLength(0)
  })

  it('LITE and reduced motion: neither tail nor flash', () => {
    for (const b of [setup(true), setup(false, true)]) {
      play(b)
      expect(lit([...b.comet.children, ...b.flashes.children])).toEqual([])
    }
  })

  it('the game stops (hit, pause): the ball steps into its cell and the tail does not hang behind it', () => {
    const b = setup()
    play(b)
    b.update([{ prev: p(7, 5), pos: p(8, 4) }], 1, true, true, 1360)
    b.frame(1, 1368)
    expect(lit(b.comet.children)).toEqual([])
  })

  it('after a new level the tail does not cross the board', () => {
    const b = setup()
    play(b)
    b.update([{ prev: p(18, 18), pos: p(18, 18) }], 1, false, true, 1360)
    b.frame(1, 1370)
    for (const s of lit(b.comet.children) as { x?: number }[]) expect(s.x).toBeGreaterThan(300)
  })
})
