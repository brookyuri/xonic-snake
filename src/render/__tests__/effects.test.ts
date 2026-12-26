import { describe, it, expect, vi } from 'vitest'
import { Texture, TextureSource, type Sprite } from 'pixi.js'

// Настоящие текстуры рисуются на canvas, которого в node нет; здесь важно только их время жизни.
const blank = () => new Texture({ source: new TextureSource({ width: 300, height: 300 }) })
vi.mock('../pixi2026/textures', async (original) => ({
  ...(await original<object>()),
  flashTexture: () => blank(),
  particleTextures: () => [blank(), blank()],
}))

const { Effects } = await import('../pixi2026/effects')

describe('Effects: LITE', () => {
  /** Живых частиц (непрозрачных спрайтов поверх поля) через мгновение после события. */
  const particles = (lite: boolean, play: (fx: InstanceType<typeof Effects>) => void) => {
    const fx = new Effects(false)
    fx.lite = lite
    fx.setCell(20, 1, blank(), 15)
    play(fx)
    fx.frame(1200)
    return { over: fx.over.children.filter((s) => s.alpha > 0).length, wave: fx.under.children.filter((s) => s.alpha > 0).length }
  }
  const cells = Array.from({ length: 12 }, (_, i) => ({ x: i, y: 3 }))

  it('a capture has half the particles and the same wave', () => {
    const play = (fx: InstanceType<typeof Effects>) => fx.capture(cells, cells[0], 'P1', 1000)
    const full = particles(false, play)
    const lite = particles(true, play)
    expect(full.over).toBe(15)
    expect(lite.over).toBe(8)
    expect(lite.wave).toBe(full.wave)
    expect(full.wave).toBe(12)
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
      const first = blank()
      fx.setCell(20, 1, first, 15)
      fx.capture([{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 9, y: 9 }], { x: 1, y: 1 }, 'P1', 1000)
      fx.frame(at)
      // Как в Pixi2026Renderer.layout(): старый фон уничтожен, затем новый размер.
      first.destroy(true)
      fx.setCell(10, 1, blank(), 15)
      fx.frame(at + 16)
      const sprites = [...fx.under.children, ...fx.over.children] as Sprite[]
      expect(sprites.length).toBeGreaterThan(0)
      expect(sprites.filter((s) => s.texture.destroyed || !s.texture.source).length).toBe(0)
    })
  }
})
