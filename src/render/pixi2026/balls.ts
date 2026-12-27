import { Container, Graphics, Sprite, Texture } from 'pixi.js'
import { ballFraction, bounced, nextBallMotion, type BallMotion } from '../ballMotion'
import { cellCenter, interpolateCell } from '../geometry'
import type { BallView } from '../types'
import { ballGlowTexture, ballTexture } from './textures'

/** Ореол: 1 оборот за 3 с. */
const HALO_TURN_MS = 3000
const HALO_DASHES = 14
/** След кометы: столько пятен, каждое — где шарик был на COMET_LAG_MS раньше предыдущего. */
export const COMET = 5
const COMET_LAG_MS = 50
const COMET_COLOR = 0xff3df0
const BOUNCE_MS = 200
/** Кадров истории на шарик: 5 × 50 мс при 120 Гц. */
const HISTORY = 48

interface BallItem {
  root: Container
  glow: Sprite
  sphere: Sprite
  halo: Graphics
  /** Где шарик был на последних кадрах: кольцо из x, y, время. */
  past: Float64Array
  head: number
  bounceAt: number
  bounceX: number
  bounceY: number
}

/**
 * Шарики Solo (VISUAL_2026.md «Шарики»): текстуры сферы и свечения рисуются один раз,
 * дальше — спрайты. Ореол — пунктирная окружность, медленно вращается.
 */
export class BallSprites {
  readonly container = new Container()
  /** Под всеми шариками: следы (по COMET на шарик) и вспышки отскока (по одной). */
  readonly comet = new Container()
  readonly flashes = new Container()
  private readonly spheres = new Container()
  private items: BallItem[] = []
  private views: readonly BallView[] = []
  /** Движение каждого шарика: на Easy шаг растянут на 2 тика (без остановок через тик). */
  private motions: BallMotion[] = []
  private span = 1
  private settled = false
  private sphereTexture: Texture | null = null
  private glowTexture: Texture | null = null
  private spot: Texture = Texture.EMPTY
  private cell = 0
  /** LITE: без вращающегося ореола, следа и вспышек отскока. */
  lite = false

  constructor(private readonly reducedMotion: boolean) {
    this.container.addChild(this.comet, this.flashes, this.spheres)
  }

  /** Размер клетки сменился: новые текстуры и ореолы. spot — мягкое пятно света (Effects.glow). */
  setCell(cell: number, res: number, spot: Texture): void {
    this.cell = cell
    this.spot = spot
    // Не на кадре, а при смене уровня: в LITE этих спрайтов в сцене нет вовсе.
    this.comet.visible = this.flashes.visible = !this.lite && !this.reducedMotion
    for (const s of [...this.comet.children, ...this.flashes.children] as Sprite[]) {
      s.texture = spot
      s.alpha = 0
    }
    for (const item of this.items) {
      item.past.fill(NaN)
      item.bounceAt = -Infinity
    }
    this.sphereTexture?.destroy(true)
    this.glowTexture?.destroy(true)
    this.sphereTexture = ballTexture(cell, res)
    this.glowTexture = ballGlowTexture(cell, res)
    for (const item of this.items) this.style(item)
  }

  private style(item: BallItem): void {
    item.glow.texture = this.glowTexture!
    item.sphere.texture = this.sphereTexture!
    const radius = this.cell / 2 + 4 * (this.cell / 24)
    const g = item.halo.clear()
    if (this.lite) return
    const step = (Math.PI * 2) / HALO_DASHES
    for (let i = 0; i < HALO_DASHES; i++) {
      const a = i * step
      g.moveTo(Math.cos(a) * radius, Math.sin(a) * radius)
      g.arc(0, 0, radius, a, a + step * 0.55)
    }
    g.stroke({ width: 1, color: 0xff8cf6, alpha: 0.8 })
  }

  update(balls: readonly BallView[], span = 1, fresh = false, settled = false, now = 0): void {
    this.views = balls
    this.span = span
    this.settled = settled
    const before = this.motions
    this.motions = balls.map((b, i) => nextBallMotion(before[i], b, span, fresh))
    while (this.items.length > balls.length) {
      this.items.pop()!.root.destroy({ children: true })
      this.flashes.children[this.flashes.children.length - 1].destroy()
      for (let k = 0; k < COMET; k++) this.comet.children[this.comet.children.length - 1].destroy()
    }
    while (this.items.length < balls.length) {
      const item: BallItem = { root: new Container(), glow: new Sprite(), sphere: new Sprite(), halo: new Graphics(), past: new Float64Array(HISTORY * 3).fill(NaN), head: 0, bounceAt: -Infinity, bounceX: 0, bounceY: 0 }
      item.glow.anchor.set(0.5)
      item.sphere.anchor.set(0.5)
      item.root.addChild(item.glow, item.halo, item.sphere)
      this.style(item)
      this.spheres.addChild(item.root)
      this.items.push(item)
      for (let k = 0; k <= COMET; k++) {
        const s = new Sprite(this.spot)
        s.anchor.set(0.5)
        s.alpha = 0
        s.tint = k === COMET ? 0xffa8fa : COMET_COLOR
        s.blendMode = 'add'
        ;(k === COMET ? this.flashes : this.comet).addChild(s)
      }
    }
    if (!fresh || this.lite || this.reducedMotion) return
    this.motions.forEach((m, i) => {
      if (m === before[i] || !bounced(before[i], m)) return
      const at = cellCenter(m.from, this.cell)
      this.items[i].bounceAt = now
      this.items[i].bounceX = at.x
      this.items[i].bounceY = at.y
    })
  }

  frame(alpha: number, now: number): void {
    const turn = this.reducedMotion ? 0 : ((now % HALO_TURN_MS) / HALO_TURN_MS) * Math.PI * 2
    this.views.forEach((b, i) => {
      const item = this.items[i]
      const m = this.motions[i]
      const p = m ? interpolateCell(m.from, m.to, ballFraction(m, alpha, this.span, this.settled), this.cell) : interpolateCell(b.pos, b.pos, 1, this.cell)
      item.root.position.set(p.x, p.y)
      item.halo.rotation = turn
      this.drawComet(item, i, p.x, p.y, now)
    })
  }

  /** След и вспышка отскока: только позиция, размер и прозрачность готовых спрайтов. */
  private drawComet(item: BallItem, i: number, x: number, y: number, now: number): void {
    if (this.lite || this.reducedMotion) return
    const { past } = item
    // Игра встала (шарик сразу в своей клетке) или прыжок (новый уровень): прежнего пути нет.
    if (this.settled || Math.hypot(past[item.head * 3] - x, past[item.head * 3 + 1] - y) > this.cell * 3) past.fill(NaN)
    item.head = (item.head + 1) % HISTORY
    past[item.head * 3] = x
    past[item.head * 3 + 1] = y
    past[item.head * 3 + 2] = now
    let back = 0
    for (let k = 0; k < COMET; k++) {
      const s = this.comet.children[i * COMET + k] as Sprite
      const when = now - (k + 1) * COMET_LAG_MS
      while (back < HISTORY - 1 && past[((item.head - back + HISTORY) % HISTORY) * 3 + 2] > when) back++
      const at = ((item.head - back + HISTORY) % HISTORY) * 3
      // Стоящий шарик: след втянулся под него.
      if (!(Math.hypot(past[at] - x, past[at + 1] - y) > this.cell * 0.1)) {
        if (s.alpha !== 0) s.alpha = 0
        continue
      }
      s.position.set(past[at], past[at + 1])
      s.setSize(this.cell * (1.5 - 0.17 * k))
      s.alpha = 0.42 - 0.075 * k
    }
    const flash = this.flashes.children[i] as Sprite
    const t = (now - item.bounceAt) / BOUNCE_MS
    if (t < 0 || t >= 1) {
      if (flash.alpha !== 0) flash.alpha = 0
      return
    }
    flash.position.set(item.bounceX, item.bounceY)
    flash.setSize(this.cell * (1.6 + 2 * t))
    flash.alpha = 0.75 * (1 - t)
  }

  destroy(): void {
    this.container.destroy({ children: true })
    this.sphereTexture?.destroy(true)
    this.glowTexture?.destroy(true)
  }
}
