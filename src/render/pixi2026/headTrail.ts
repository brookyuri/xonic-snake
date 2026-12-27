import { Container, Sprite, Texture } from 'pixi.js'
import type { Pt } from '../geometry'

const GLOWS = 14
const SPARKS = 8
/** Пятно шлейфа — каждые столько клеток пути. */
const GLOW_STEP = 0.3
const GLOW_MS = 460
/** Искра — на каждом N-м пятне: редкие. */
const SPARK_EVERY = 5
const SPARK_MS = 420

interface Mark {
  sprite: Sprite
  start: number
  x: number
  y: number
  dx: number
  dy: number
}

/**
 * Мягкий светящийся шлейф и редкие искры из-под головы (только FULL). Лежит под змеёй;
 * пулы спрайтов создаются один раз, пятна стоят на месте и гаснут.
 */
export class HeadTrail {
  readonly container = new Container()
  private readonly glows: Mark[]
  private readonly sparks: Mark[]
  private cell = 1
  private count = 0
  private sparkCount = 0
  private last: Pt | null = null
  /** Есть что гасить: иначе кадр не обходит пулы. */
  private busy = false

  constructor(color: number) {
    const make = (n: number, tint: number): Mark[] =>
      Array.from({ length: n }, () => {
        const sprite = new Sprite(Texture.EMPTY)
        sprite.anchor.set(0.5)
        sprite.alpha = 0
        sprite.tint = tint
        sprite.blendMode = 'add'
        this.container.addChild(sprite)
        return { sprite, start: -1e9, x: 0, y: 0, dx: 0, dy: 0 }
      })
    this.glows = make(GLOWS, color)
    this.sparks = make(SPARKS, color)
  }

  /** Новый размер клетки: прежние пятна гаснут. */
  setTextures(glow: Texture, spark: Texture, cell: number): void {
    this.cell = cell
    this.last = null
    for (const [marks, texture] of [
      [this.glows, glow],
      [this.sparks, spark],
    ] as const) {
      for (const m of marks) {
        m.sprite.texture = texture
        m.sprite.alpha = 0
        m.start = -1e9
      }
    }
    for (const m of this.sparks) m.sprite.setSize(cell * 0.5, cell * 0.13)
  }

  /** at, angle — голова на этом кадре; on — змея жива и эффекты включены. */
  frame(at: Pt, angle: number, on: boolean, now: number): void {
    this.last ??= { x: at.x, y: at.y }
    if (!on) {
      this.last.x = at.x
      this.last.y = at.y
    }
    const moved = Math.hypot(at.x - this.last.x, at.y - this.last.y)
    if (moved > this.cell * 2) {
      // Возрождение, новый уровень: шлейф не тянется через поле.
      this.last.x = at.x
      this.last.y = at.y
    } else if (moved >= this.cell * GLOW_STEP) {
      this.last.x = at.x
      this.last.y = at.y
      this.drop(at, angle, now)
    }
    if (!this.busy) return
    this.busy = false
    for (const m of this.glows) {
      const t = (now - m.start) / GLOW_MS
      if (t < 0 || t >= 1) {
        if (m.sprite.alpha !== 0) m.sprite.alpha = 0
        continue
      }
      this.busy = true
      m.sprite.setSize(this.cell * (2.6 - 1.2 * t))
      m.sprite.alpha = 0.45 * (1 - t)
    }
    for (const m of this.sparks) {
      const t = (now - m.start) / SPARK_MS
      if (t < 0 || t >= 1) {
        if (m.sprite.alpha !== 0) m.sprite.alpha = 0
        continue
      }
      this.busy = true
      const ease = 1 - (1 - t) * (1 - t)
      m.sprite.position.set(m.x + m.dx * ease, m.y + m.dy * ease)
      m.sprite.alpha = 0.9 * (1 - t)
    }
  }

  private drop(at: Pt, angle: number, now: number): void {
    const glow = this.glows[this.count++ % GLOWS]
    glow.start = now
    this.busy = true
    glow.sprite.position.set(at.x, at.y)
    if (this.count % SPARK_EVERY !== 0) return
    const k = this.sparkCount++
    const spark = this.sparks[k % SPARKS]
    // Назад и вбок, то влево, то вправо от тела; разброс — из номера искры.
    const spread = 0.6 + 0.5 * ((k * 0.618) % 1)
    const dir = angle + Math.PI + (k % 2 === 0 ? spread : -spread)
    spark.start = now
    spark.x = at.x
    spark.y = at.y
    spark.dx = Math.cos(dir) * this.cell * 1.3
    spark.dy = Math.sin(dir) * this.cell * 1.3
    spark.sprite.rotation = dir
  }

  destroy(): void {
    this.container.destroy({ children: true })
  }
}
