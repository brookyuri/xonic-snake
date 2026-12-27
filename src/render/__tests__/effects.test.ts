import { describe, it, expect, vi } from 'vitest'
import { Graphics, Texture, type Container, TextureSource, type Sprite } from 'pixi.js'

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

  it('LITE keeps only the sprites it can use in the scene', () => {
    const shown = (lite: boolean) => {
      const fx = new Effects(false)
      fx.lite = lite
      fx.setCell(20, 1, 400)
      const count = (c: Container): number => (c.visible ? (c.children.length ? c.children.reduce((n, k) => n + count(k), 0) : 1) : 0)
      return count(fx.over)
    }
    expect(shown(true)).toBeLessThanOrEqual(96)
    expect(shown(false)).toBeGreaterThan(200)
  })

  it('a new cell size makes Pixi rebuild both draw lists: they still point at the destroyed textures', () => {
    const fx = new Effects(false)
    fx.setCell(20, 1, 9)
    const groups = [fx.under, fx.over].map((c) => c.renderGroup)
    for (const g of groups) g.structureDidChange = false
    fx.setCell(18, 1, 9)
    expect(groups.map((g) => g.structureDidChange)).toEqual([true, true])
  })

  it('sleeping layers are fully transparent, so Pixi skips them, and come back with an effect', () => {
    const fx = new Effects(false)
    fx.setCell(20, 1, 225)
    const shown = (at: number) => {
      fx.frame(at)
      return [fx.under.alpha, fx.over.alpha]
    }
    expect(shown(1000)).toEqual([0, 0])
    fx.capture(cells, cells[0], 'P1', 1000)
    expect(shown(1050)).toEqual([1, 1])
    expect(shown(3000)).toEqual([0, 0])
    fx.shockwave(cells[0], 0xffffff, 3000)
    expect(shown(3050)).toEqual([0, 1])
    expect(shown(3500)).toEqual([0, 0])
    fx.salute(300, 4000)
    expect(shown(4010)).toEqual([0, 1])
  })

  it('a death has half the particles', () => {
    const points = Array.from({ length: 40 }, (_, i) => ({ x: i * 10, y: 0 }))
    const play = (fx: InstanceType<typeof Effects>) => fx.scatter(points, [0xffffff], 1000)
    expect(particles(false, play).over).toBe(40)
    expect(particles(true, play).over).toBe(20)
  })
})

describe('Effects: удар и новый уровень', () => {
  const make = (lite = false, reduced = false) => {
    const fx = new Effects(reduced)
    fx.lite = lite
    fx.setCell(20, 1, 400)
    return fx
  }
  const at = { x: 5, y: 5 }

  it('the shockwave is a ready texture on both levels, no Graphics', () => {
    for (const lite of [false, true]) {
      const fx = make(lite)
      fx.shockwave(at, 0xff3df0, 1000)
      fx.frame(1100)
      expect(fx.lightsAlive()).toBe(2)
      expect(fx.over.children.some((c) => c instanceof Graphics)).toBe(false)
      fx.frame(1500)
      expect(fx.lightsAlive()).toBe(0)
    }
  })

  it('an explosion adds sparks on FULL only and ends before the end screen (960 ms)', () => {
    const lite = make(true)
    lite.explode(at, [0xffffff], 1000)
    lite.frame(1100)
    expect(lite.sparksAlive()).toBe(0)
    const fx = make()
    fx.explode(at, [0xffffff], 1000)
    fx.scatter(Array.from({ length: 40 }, (_, i) => ({ x: i * 10, y: 0 })), [0xffffff], 1120)
    fx.frame(1300)
    expect(fx.sparksAlive()).toBeGreaterThan(60)
    fx.frame(1960)
    expect(fx.sparksAlive()).toBe(0)
  })

  it('level clear: 4 bursts away from the text, FULL only, gone when the next level starts', () => {
    const fx = make()
    fx.salute(400, 1000)
    let seen = 0
    for (let t = 1000; t < 2500; t += 16) {
      fx.frame(t)
      seen = Math.max(seen, fx.sparksAlive())
      // Надпись — в середине поля: вспышки начинаются выше и ниже неё.
      for (const l of fx.lightsUnderAndOver()) if (l.alpha > 0) expect(Math.abs(l.y - 200)).toBeGreaterThan(80)
    }
    expect(seen).toBeGreaterThan(10)
    fx.salute(400, 5000)
    fx.frame(5400)
    fx.stopSalute()
    fx.frame(5700)
    expect(fx.sparksAlive() + fx.lightsAlive()).toBe(0)
    for (const quiet of [make(true), make(false, true)]) {
      quiet.salute(400, 1000)
      quiet.frame(1400)
      expect(quiet.sparksAlive() + quiet.lightsAlive()).toBe(0)
    }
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
