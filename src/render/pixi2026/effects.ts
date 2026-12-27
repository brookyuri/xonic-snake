import { Container, Sprite, Texture } from 'pixi.js'
import type { PlayerId, Pos } from '../../engine/types'
import { capturePower, captureSparks, plusSize, shakeAmplitude, shakeAt, slowTime, type Shake } from '../fxMath'
import { cellCenter, waveDelays, type Pt } from '../geometry'
import { glowTexture, particleTextures, ringTexture, sparkTexture } from './textures'

/**
 * Эффекты поля 2026 (VISUAL_2026.md раздел 3 «Эффекты»). Запускаются только событиями
 * движка (захват, смерть, удар) — сами ничего о правилах не знают. Всё по времени кадра;
 * пулы спрайтов создаются один раз, неактивные спрайты — прозрачные (не visible: смена
 * visible пересобирает список отрисовки сцены).
 */

/** Волна захвата: вся за ≤ 300 мс, затем каждая клетка 400 мс гаснет до обычной земли. */
export const WAVE_MS = 300
/** Волна идёт ступенями: земля под ней перерисовывается не чаще, чем раз в столько мс. */
const WAVE_STEP_MS = 25
const LITE_WAVE_STEP_MS = 60
export const WAVE_FADE_MS = 400
const PARTICLE_MS = 600
export const PARTICLE_POOL = 220
/** LITE хватает стольких; остальные спрайты там вне сцены. */
const LITE_PARTICLE_POOL = 80
/** Частиц на одну смерть, не больше. */
const SCATTER_MAX = 80
/** Вспышек и колец одновременно (в каждом слое). */
const LIGHT_POOL = 16
const SHOCK_MS = 400
/** Радиус яркой линии кольца в долях половины текстуры (ringTexture). */
const RING_EDGE = 0.94
/** Частицы удара живут столько (плюс замедление): всё кончается до экрана конца. */
const BLAST_MS = 440
const BLAST_SPARKS = 30
/** Салют LEVEL CLEAR: место (доли поля, в стороне от надписи), задержка, цвет. */
const SALUTE: readonly (readonly [x: number, y: number, delay: number, color: number])[] = [
  [0.24, 0.15, 150, 0x22e5ff],
  [0.76, 0.17, 420, 0xff3df0],
  [0.26, 0.85, 690, 0xffd23f],
  [0.75, 0.83, 940, 0x8ff4ff],
]
const SALUTE_SPARKS = 18
const SALUTE_MS = 560
/** «+N»: всплывает и гаснет за 800 мс — CSS-анимация .fx-plus (index.css), на кадре работы нет. */
const PLUS_MS = 800
const PLUS_RISE = 28

const PARTICLE_COLORS: Record<PlayerId, number[]> = {
  P1: [0x8ff4ff, 0x22e5ff, 0xffd23f, 0xff3df0, 0xffffff],
  P2: [0xffd0d8, 0xff3355, 0xffd23f, 0xffb020, 0xffffff],
}
const LIGHT_COLOR: Record<PlayerId, number> = { P1: 0x22e5ff, P2: 0xff3355 }

interface WaveCell {
  sprite: Sprite
  start: number
  alpha: number
}

interface Particle {
  sprite: Sprite
  start: number
  x: number
  y: number
  dx: number
  dy: number
  angle: number
  spin: number
  ms: number
  /** Частица удара: сначала летит замедленно. */
  slow: boolean
  salute: boolean
}

/** Вспышка или кольцо: растёт от r0 до r1 и гаснет. */
interface Light {
  sprite: Sprite
  start: number
  ms: number
  r0: number
  r1: number
  alpha: number
}

/** Детерминированный генератор для разлёта частиц (без Math.random — кадры повторяемы). */
function rng(seed: number): () => number {
  let a = seed | 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const isLit = (s: { alpha: number }) => s.alpha > 0

/** Пул вспышек одного слоя: самая старая переиспользуется. */
class LightPool {
  readonly container = new Container()
  private readonly items: Light[] = []
  private next = 0
  /** Есть что гасить: иначе кадр не обходит пул. */
  busy = false

  constructor() {
    for (let i = 0; i < LIGHT_POOL; i++) {
      const sprite = new Sprite(Texture.EMPTY)
      sprite.anchor.set(0.5)
      sprite.alpha = 0
      sprite.blendMode = 'add'
      this.container.addChild(sprite)
      this.items.push({ sprite, start: 0, ms: 0, r0: 0, r1: 0, alpha: 0 })
    }
  }

  add(texture: Texture, at: Pt, r0: number, r1: number, ms: number, alpha: number, tint: number, now: number): void {
    const light = this.items[this.next]
    this.next = (this.next + 1) % LIGHT_POOL
    light.sprite.texture = texture
    light.sprite.tint = tint
    light.sprite.alpha = 0
    light.sprite.position.set(at.x, at.y)
    light.start = now
    light.ms = ms
    light.r0 = r0
    light.r1 = r1
    light.alpha = alpha
    this.busy = true
  }

  frame(now: number): void {
    if (!this.busy) return
    this.busy = false
    for (const l of this.items) {
      const t = l.ms > 0 ? (now - l.start) / l.ms : 1
      if (t < 1) this.busy = true
      if (t < 0 || t >= 1) {
        if (l.sprite.alpha !== 0) l.sprite.alpha = 0
        continue
      }
      const ease = 1 - (1 - t) * (1 - t)
      l.sprite.setSize(2 * (l.r0 + (l.r1 - l.r0) * ease))
      l.sprite.alpha = l.alpha * (1 - t)
    }
  }

  stop(): void {
    for (const l of this.items) l.ms = 0
  }

  /** Текстуры сейчас уничтожат: погасить всё. */
  reset(): void {
    for (const l of this.items) {
      l.ms = 0
      l.sprite.alpha = 0
      l.sprite.texture = Texture.EMPTY
    }
  }
}

export class Effects {
  /**
   * Над землёй, под змеями: волна захвата. Слой всегда включён (пустые спрайты прозрачны):
   * включение visible на захвате пересобирало список отрисовки всей сцены — пик кадра до 28 мс.
   */
  readonly under = new Container()
  /** Поверх всего: частицы, ударные волны. */
  readonly over = new Container()
  /** LITE: частиц меньше, тряски нет; волна и «+N» — те же (они помогают понимать игру). */
  lite = false
  private cell = 0
  private px = 1
  private shapes: Texture[] = []
  /** Мягкое пятно и искра — общие со шлейфом змей и шариками. */
  glow: Texture = Texture.EMPTY
  spark: Texture = Texture.EMPTY
  private ring: Texture = Texture.EMPTY
  private readonly waveLayer = new Container()
  private readonly lightsUnder = new LightPool()
  private readonly lightsOver = new LightPool()
  private readonly saluteLights = new LightPool()
  private readonly particleLayer = new Container()
  /** Частицы сверх LITE_PARTICLE_POOL — только FULL. */
  private readonly extraLayer = new Container()
  private wave: WaveCell[] = []
  private waveFree: Sprite[] = []
  private readonly particles: Particle[] = []
  private nextParticle = 0
  private particlesBusy = false
  private shakeStart = 0
  private shakePower = 0
  private seed = 1
  /** DOM-слой для «+N» (поверх canvas). */
  private labels: HTMLElement | null = null
  private plusLabels: { el: HTMLElement; start: number }[] = []

  constructor(private readonly reducedMotion: boolean) {
    // Свои группы рендеринга: сотни спящих спрайтов не загружаются в GPU заново на каждом
    // кадре только потому, что где-то на поле сдвинулся шарик.
    this.under.isRenderGroup = this.over.isRenderGroup = true
    this.under.addChild(this.waveLayer, this.lightsUnder.container)
    this.over.addChild(this.lightsOver.container, this.saluteLights.container, this.particleLayer, this.extraLayer)
    for (let i = 0; i < PARTICLE_POOL; i++) {
      const sprite = new Sprite(Texture.EMPTY)
      sprite.anchor.set(0.5)
      sprite.alpha = 0
      ;(i < LITE_PARTICLE_POOL ? this.particleLayer : this.extraLayer).addChild(sprite)
      this.particles.push({ sprite, start: 0, x: 0, y: 0, dx: 0, dy: 0, angle: 0, spin: 0, ms: 0, slow: false, salute: false })
    }
  }

  mountLabels(host: HTMLElement): void {
    this.labels = host
  }

  /** Размер клетки сменился: новые текстуры. cells — клеток на поле. */
  setCell(cell: number, res: number, cells: number): void {
    this.cell = cell
    this.px = cell / 24
    // Эффекты прежнего размера обрываются; спрайты пулов не должны держать уничтоженные
    // текстуры: прозрачные тоже проходят отрисовку, и каждый кадр после смены размера падал бы.
    for (const w of this.wave) this.waveFree.push(w.sprite)
    this.wave = []
    for (const sprite of this.waveFree) sprite.alpha = 0
    for (const p of this.particles) {
      p.ms = 0
      p.sprite.alpha = 0
      p.sprite.texture = Texture.EMPTY
    }
    for (const pool of [this.lightsUnder, this.lightsOver, this.saluteLights]) pool.reset()
    // Уровень меняется только вместе с размером (relayout), поэтому visible здесь можно: не на кадре.
    this.extraLayer.visible = this.saluteLights.container.visible = !this.lite
    // Списки отрисовки этих групп ссылаются на прежние текстуры, а сам Pixi их не пересоберёт:
    // пустая текстура спящих спрайтов в пачке уже есть. Без этого смена размера посреди
    // эффекта рисовала бы уничтоженную текстуру, и кадр падал.
    for (const layer of [this.under, this.over]) layer.renderGroup.structureDidChange = true
    this.nextParticle = 0
    this.destroyTextures()
    this.shapes = particleTextures(res)
    this.glow = glowTexture(res)
    this.spark = sparkTexture(res)
    this.ring = ringTexture(res)
    // Пул волны — сразу на все клетки поля: большой захват не создаёт сотни спрайтов в одном
    // кадре (замер: пик 28 мс при 1× на захвате).
    while (this.waveFree.length < cells) this.waveFree.push(this.newWaveSprite())
  }

  /** Для прогрева рендерера: по спрайту с каждой текстурой эффектов (загрузка в GPU до игры). */
  warmSprites(): Sprite[] {
    const normal = this.shapes.map((t) => new Sprite(t))
    const added = [Texture.WHITE, this.glow, this.spark, this.ring].map((t) => new Sprite({ texture: t, blendMode: 'add' }))
    return [...normal, ...added]
  }

  /**
   * Захват: волна света от точки замыкания, вспышка, искры, «+N»; сила — от числа клеток.
   * Возвращает, когда волна доходит до каждой клетки (reduced motion — сразу): до этого
   * земля под ней не меняется.
   */
  capture(cells: readonly Pos[], origin: Pos, owner: PlayerId, now: number): number[] {
    if (this.reducedMotion || cells.length === 0) return cells.map(() => now)
    const power = capturePower(cells.length)
    const step = this.lite ? LITE_WAVE_STEP_MS : WAVE_STEP_MS
    const starts = waveDelays(cells, origin, WAVE_MS).map((d) => now + Math.round(d / step) * step)
    let reach = 0
    let sx = 0
    let sy = 0
    cells.forEach((c, i) => {
      const sprite = this.waveFree.pop() ?? this.newWaveSprite()
      sprite.position.set(c.x * this.cell, c.y * this.cell)
      sprite.alpha = 0
      sprite.setSize(this.cell, this.cell)
      sprite.tint = LIGHT_COLOR[owner]
      this.wave.push({ sprite, start: starts[i], alpha: 0.3 + 0.35 * power })
      reach = Math.max(reach, Math.hypot(c.x - origin.x, c.y - origin.y))
      sx += c.x - origin.x
      sy += c.y - origin.y
    })
    const o = cellCenter(origin, this.cell)
    const color = LIGHT_COLOR[owner]
    this.lightsUnder.add(this.ring, o, 0.3 * this.cell, (reach + 1.5) * this.cell, WAVE_MS + 120, 0.3 + 0.6 * power, color, now)
    this.lightsUnder.add(this.glow, o, this.cell, (1.5 + 5 * power) * this.cell, 260, 0.5 + 0.5 * power, color, now)
    this.captureParticles(o, Math.atan2(sy, sx), cells.length, power, owner, now)
    if (owner === 'P1' && !this.lite && shakeAmplitude(cells.length) > 0) {
      this.shakeStart = now
      this.shakePower = shakeAmplitude(cells.length)
    }
    this.plus(o, cells.length, now)
    return starts
  }

  private captureParticles(o: Pt, inward: number, cells: number, power: number, owner: PlayerId, now: number): void {
    const rand = rng(this.seed++)
    const count = captureSparks(cells, this.lite)
    for (let i = 0; i < count; i++) {
      const color = PARTICLE_COLORS[owner][i % 5]
      if (this.lite) {
        // Вверх и в стороны: угол от −160° до −20°, 20–70 px (в px спецификации).
        const angle = (-160 + rand() * 140) * (Math.PI / 180)
        const dist = (20 + rand() * 50) * this.px
        const size = (3 + rand() * 5) * this.px
        this.emit(this.shapes[i % 3 === 0 ? 1 : 0], o, angle, dist, size, size, color, (rand() - 0.5) * 6, now, PARTICLE_MS)
      } else {
        // Искры — веером внутрь захваченной области: чем больше захват, тем дальше.
        const angle = inward + (rand() - 0.5) * 3.6
        const dist = (25 + rand() * 60) * (1 + 1.2 * power) * this.px
        this.streak(o, angle, dist, (0.8 + 0.5 * power) * (0.6 + rand() * 0.8), color, now, PARTICLE_MS * (0.6 + rand() * 0.4))
      }
    }
  }

  private newWaveSprite(): Sprite {
    const s = new Sprite(Texture.WHITE)
    s.alpha = 0
    s.blendMode = 'add'
    this.waveLayer.addChild(s)
    return s
  }

  /** Искра: вытянута по направлению полёта. */
  private streak(o: Pt, angle: number, dist: number, scale: number, color: number, now: number, ms: number): Particle {
    return this.emit(this.spark, o, angle, dist, 16 * scale * this.px, 4 * scale * this.px, color, 0, now, ms)
  }

  /** Одна частица из кольцевого пула (PARTICLE_POOL): самая старая переиспользуется. */
  private emit(texture: Texture, o: Pt, angle: number, dist: number, w: number, h: number, color: number, spin: number, now: number, ms: number): Particle {
    const p = this.particles[this.nextParticle]
    this.nextParticle = (this.nextParticle + 1) % (this.lite ? LITE_PARTICLE_POOL : PARTICLE_POOL)
    p.sprite.texture = texture
    p.sprite.tint = color
    p.sprite.alpha = 0
    p.sprite.setSize(w, h)
    p.start = now
    p.x = o.x
    p.y = o.y
    p.dx = Math.cos(angle) * dist
    p.dy = Math.sin(angle) * dist
    p.angle = spin === 0 ? angle : 0
    p.spin = spin
    p.ms = ms
    this.particlesBusy = true
    p.slow = p.salute = false
    return p
  }

  /** «+N» цвета gold над точкой захвата: всплывает и гаснет за 800 мс (DOM). */
  private plus(at: Pt, n: number, now: number): void {
    if (!this.labels) return
    const el = document.createElement('div')
    el.className = 'fx-plus'
    el.textContent = `+${n}`
    const size = plusSize(n)
    el.style.fontSize = `${size}px`
    const canvas = this.labels.querySelector('.board-canvas') as HTMLElement | null
    // Крупная надпись у края поля не должна обрезаться.
    const half = size * 0.36 * (el.textContent.length + 0.5)
    const width = canvas?.clientWidth ?? Infinity
    const x = Math.min(Math.max(at.x, half), Math.max(half, width - half))
    const y = Math.max(at.y, size * 1.5 + PLUS_RISE)
    el.style.left = `${(canvas?.offsetLeft ?? 0) + x}px`
    el.style.top = `${(canvas?.offsetTop ?? 0) + y}px`
    this.labels.appendChild(el)
    this.plusLabels.push({ el, start: now })
  }

  /** Смерть: частицы вдоль тела (по 2–3 на клетку, не больше SCATTER_MAX). */
  scatter(points: readonly Pt[], colors: readonly number[], now: number): void {
    if (this.reducedMotion || points.length === 0) return
    const rand = rng(this.seed++)
    const step = Math.max(1, Math.ceil(points.length / SCATTER_MAX)) * (this.lite ? 2 : 1)
    for (let i = 0; i < points.length; i += step) {
      const angle = rand() * Math.PI * 2
      const dist = (10 + rand() * 25) * this.px
      const size = (3 + rand() * 4) * this.px
      this.emit(this.shapes[i % 2], points[i], angle, dist, size, size, colors[i % colors.length], (rand() - 0.5) * 6, now + rand() * 120, this.lite ? 600 : BLAST_MS).slow = !this.lite
    }
  }

  /** Ударная волна: два кольца 0 → 2.5 клетки за 400 мс (готовая текстура). */
  shockwave(at: Pos, color: number, now: number): void {
    if (this.reducedMotion) return
    const o = cellCenter(at, this.cell)
    const r = (2.5 * this.cell) / RING_EDGE
    this.lightsOver.add(this.ring, o, 0, r, SHOCK_MS, 1, color, now)
    this.lightsOver.add(this.ring, o, 0, r * 0.7, SHOCK_MS, 0.6, 0xffffff, now)
  }

  /** Взрыв в точке удара (FULL): вспышка, большое медленное кольцо и искры во все стороны. */
  explode(at: Pos, colors: readonly number[], now: number): void {
    if (this.reducedMotion || this.lite) return
    const rand = rng(this.seed++)
    const o = cellCenter(at, this.cell)
    this.lightsOver.add(this.glow, o, this.cell, 3 * this.cell, 320, 0.9, colors[0], now)
    this.lightsOver.add(this.ring, o, 0, 4.2 * this.cell, 700, 0.5, colors[0], now + 60)
    for (let i = 0; i < BLAST_SPARKS; i++) {
      const angle = ((i + rand()) / BLAST_SPARKS) * Math.PI * 2
      this.streak(o, angle, (1 + rand() * 3) * this.cell, 0.8 + rand() * 0.8, colors[i % colors.length], now, BLAST_MS).slow = true
    }
  }

  /** LEVEL CLEAR (FULL): 4 вспышки вокруг надписи. size — сторона поля. */
  salute(size: number, now: number): void {
    if (this.reducedMotion || this.lite) return
    const rand = rng(this.seed++)
    for (const [x, y, delay, color] of SALUTE) {
      const o = { x: x * size, y: y * size }
      const start = now + delay
      this.saluteLights.add(this.glow, o, 0.5 * this.cell, 2.6 * this.cell, 380, 0.9, color, start)
      for (let i = 0; i < SALUTE_SPARKS; i++) {
        const angle = ((i + rand() * 0.6) / SALUTE_SPARKS) * Math.PI * 2
        const dist = (i % 2 === 0 ? 3.2 : 2) * (0.85 + rand() * 0.3) * this.cell
        this.streak(o, angle, dist, 1.1, i % 3 === 0 ? 0xffffff : color, start, SALUTE_MS).salute = true
      }
    }
  }

  /** Следующий уровень начался раньше, чем догорел салют. */
  stopSalute(): void {
    for (const p of this.particles) {
      if (!p.salute) continue
      p.ms = 0
      p.sprite.alpha = 0
    }
    this.saluteLights.stop()
  }

  /** Сдвиг содержимого поля от большого захвата (фон и рамка стоят). */
  shake(now: number, size: number): Shake {
    return shakeAt(now - this.shakeStart, this.shakePower, size)
  }

  frame(now: number): void {
    this.frameWave(now)
    this.lightsUnder.frame(now)
    this.lightsOver.frame(now)
    this.saluteLights.frame(now)
    if (this.particlesBusy) this.frameParticles(now)
    this.framePlus(now)
    // Спящий слой прозрачен целиком: такую группу Pixi не рисует вовсе (и не пересобирает
    // сцену, как от visible). Иначе сотни прозрачных спрайтов рисовались бы каждый кадр.
    this.under.alpha = this.wave.length > 0 || this.lightsUnder.busy ? 1 : 0
    this.over.alpha = this.particlesBusy || this.lightsOver.busy || this.saluteLights.busy ? 1 : 0
  }

  private frameParticles(now: number): void {
    this.particlesBusy = false
    for (const p of this.particles) {
      if (p.ms === 0) continue
      const age = p.slow ? slowTime(now - p.start) : now - p.start
      const t = age / p.ms
      if (t >= 1) {
        p.ms = 0
        p.sprite.alpha = 0
        continue
      }
      this.particlesBusy = true
      // Ещё не вылетела: спрайт прозрачен с запуска (emit).
      if (t < 0) continue
      const ease = 1 - (1 - t) * (1 - t)
      p.sprite.position.set(p.x + p.dx * ease, p.y + p.dy * ease)
      p.sprite.rotation = p.angle + p.spin * t
      p.sprite.alpha = 1 - t * t
    }
  }

  private framePlus(now: number): void {
    for (let i = this.plusLabels.length - 1; i >= 0; i--) {
      const { el, start } = this.plusLabels[i]
      if (now - start < PLUS_MS) continue
      el.remove()
      this.plusLabels.splice(i, 1)
    }
  }

  private frameWave(now: number): void {
    if (this.wave.length === 0) return
    let active = 0
    for (const w of this.wave) {
      const t = now - w.start
      if (t >= WAVE_FADE_MS) {
        w.sprite.alpha = 0
        continue
      }
      active++
      // Клетка загорается, когда до неё дошла волна, и гаснет до обычной земли под ней.
      if (t >= 0) w.sprite.alpha = w.alpha * (1 - t / WAVE_FADE_MS)
    }
    if (active > 0) return
    for (const w of this.wave) this.waveFree.push(w.sprite)
    this.wave = []
  }

  /** Для проверок: сколько частиц, клеток волны и вспышек видно. */
  sparksAlive = (): number => this.particles.filter((p) => isLit(p.sprite)).length
  waveAlive = (): number => this.waveLayer.children.filter(isLit).length
  lightsUnderAndOver = (): Container[] => [this.lightsUnder, this.lightsOver, this.saluteLights].flatMap((p) => p.container.children)
  lightsAlive = (): number => this.lightsUnderAndOver().filter(isLit).length
  sprites = (): Container[] => [...this.waveLayer.children, ...this.particles.map((p) => p.sprite), ...this.lightsUnderAndOver()]

  private destroyTextures(): void {
    for (const t of [...this.shapes, this.glow, this.spark, this.ring]) if (t !== Texture.EMPTY) t.destroy(true)
    this.shapes = []
    this.glow = this.spark = this.ring = Texture.EMPTY
  }

  destroy(): void {
    for (const { el } of this.plusLabels) el.remove()
    this.destroyTextures()
    this.under.destroy({ children: true })
    this.over.destroy({ children: true })
  }
}
