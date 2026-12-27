import { Container, Sprite, Texture } from 'pixi.js'

const COUNT = 36
const TINTS = [0xffffff, 0xbfd8ff, 0x9fc4ff]
/** Дрейф самых быстрых звёзд, доли поля в секунду (~2 px/с). */
const DRIFT = 0.0055

/** Дробная часть — и для отрицательных. */
const wrap = (v: number): number => v - Math.floor(v)

/**
 * Тусклые звёзды под сеткой и землёй (только FULL). Мелкие, белые и голубые — с шариком не
 * спутать. Места постоянны; дрейф — функция времени, поэтому resize и пауза его не сбивают.
 */
export class Stars {
  readonly container = new Container()
  private readonly stars: { sprite: Sprite; x: number; y: number; depth: number }[] = []
  private size = 0
  private lite = false

  constructor(private readonly reducedMotion: boolean) {
    for (let i = 0; i < COUNT; i++) {
      const sprite = new Sprite(Texture.EMPTY)
      sprite.anchor.set(0.5)
      sprite.alpha = 0
      sprite.tint = TINTS[i % TINTS.length]
      this.container.addChild(sprite)
      // Равномерная россыпь (последовательность R2) без случайностей.
      this.stars.push({ sprite, x: wrap(0.5 + i * 0.7548776662), y: wrap(0.5 + i * 0.569840291), depth: 0.4 + 0.6 * wrap(i * 0.618034) })
    }
  }

  layout(glow: Texture, size: number, cell: number, lite: boolean): void {
    this.size = size
    this.lite = lite
    // Не на кадре, а при смене уровня: в LITE звёзд в сцене нет вовсе.
    this.container.visible = !lite
    for (const s of this.stars) {
      s.sprite.texture = glow
      s.sprite.setSize(cell * 0.3 * s.depth)
      s.sprite.alpha = lite ? 0 : 0.5 * s.depth
    }
    this.place(0)
  }

  frame(now: number): void {
    if (this.lite || this.reducedMotion) return
    this.place(now / 1000)
  }

  private place(seconds: number): void {
    for (const s of this.stars) {
      const way = seconds * DRIFT * s.depth
      s.sprite.position.set(wrap(s.x + way) * this.size, wrap(s.y + way * 0.35) * this.size)
    }
  }
}
