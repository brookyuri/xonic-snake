import { describe, it, expect, vi } from 'vitest'
import { Texture, TextureSource, type Sprite } from 'pixi.js'

// Настоящие текстуры рисуются на canvas, которого в node нет; здесь важно только их время жизни.
const blank = () => new Texture({ source: new TextureSource({ width: 300, height: 300 }) })
vi.mock('../pixi2026/textures', async (original) => ({
  ...(await original<object>()),
  particleTextures: () => [blank(), blank()],
  glowTexture: () => blank(),
  sparkTexture: () => blank(),
  ringTexture: () => blank(),
}))

const { Effects } = await import('../pixi2026/effects')

describe('Effects: LITE', () => {
  /** Живых частиц (непрозрачных спрайтов поверх поля) через мгновение после события. */
  const particles = (lite: boolean, play: (fx: InstanceType<typeof Effects>) => void) => {
    const fx = new Effects(false)
    fx.lite = lite
    fx.setCell(20, 1, 225)
    play(fx)
    fx.frame(1310)
    return { over: fx.sparksAlive(), wave: fx.waveAlive() }
  }
  const cells = Array.from({ length: 12 }, (_, i) => ({ x: i, y: 3 }))

  it('a capture keeps its present LITE particles and the same wave', () => {
    const play = (fx: InstanceType<typeof Effects>) => fx.capture(cells, cells[0], 'P1', 1000)
    const full = particles(false, play)
    const lite = particles(true, play)
    expect(full.over).toBe(20)
    expect(lite.over).toBe(8)
    expect(lite.wave).toBe(full.wave)
    expect(full.wave).toBe(12)
  })

  it('only a big capture of the player shakes the board, and only on FULL', () => {
    const shaken = (n: number, owner: 'P1' | 'P2', lite = false, reduced = false) => {
      const fx = new Effects(reduced)
      fx.lite = lite
      fx.setCell(20, 1, 400)
      fx.capture(Array.from({ length: n }, (_, i) => ({ x: i % 20, y: Math.floor(i / 20) })), { x: 0, y: 0 }, owner, 1000)
      return fx.shake(1010, 400).scale > 1
    }
    expect(shaken(12, 'P1')).toBe(true)
    expect(shaken(11, 'P1')).toBe(false)
    expect(shaken(60, 'P2')).toBe(false)
    expect(shaken(60, 'P1', true)).toBe(false)
    expect(shaken(60, 'P1', false, true)).toBe(false)
  })

  it('reduced motion: a capture opens the land at once and shows nothing', () => {
    const fx = new Effects(true)
    fx.setCell(20, 1, 400)
    expect(fx.capture(cells, cells[0], 'P1', 1000)).toEqual(cells.map(() => 1000))
    fx.frame(1050)
    expect([fx.sparksAlive(), fx.waveAlive(), fx.lightsAlive()]).toEqual([0, 0, 0])
  })

  it('a death has half the particles', () => {
    const points = Array.from({ length: 40 }, (_, i) => ({ x: i * 10, y: 0 }))
    const play = (fx: InstanceType<typeof Effects>) => fx.scatter(points, [0xffffff], 1000)
    expect(particles(false, play).over).toBe(40)
    expect(particles(true, play).over).toBe(20)
  })
})

describe('Effects: смена размера поля', () => {
  for (const [when, at] of [
    ['after the capture wave has finished', 5000],
    ['in the middle of the wave', 1100],
  ] as const) {
    it(`no sprite keeps a destroyed texture: resize ${when}`, () => {
      const fx = new Effects(false)
      fx.setCell(20, 1, 225)
      fx.capture([{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 9, y: 9 }], { x: 1, y: 1 }, 'P1', 1000)
      fx.frame(at)
      fx.setCell(10, 1, 225)
      fx.frame(at + 16)
      const sprites = fx.sprites() as Sprite[]
      expect(sprites.length).toBeGreaterThan(0)
      expect(sprites.filter((s) => s.texture.destroyed || !s.texture.source).length).toBe(0)
    })
  }
})
