import { CanvasRenderer, Container, Graphics, isWebGLSupported, RenderTexture, Sprite, Texture, WebGLRenderer, type Renderer } from 'pixi.js'
import type { PlayerId } from '../../engine/types'
import { maxResolution } from '../resolution'
import type { BoardRenderer, BoardVariant, EffectsLevel, MountOptions, RenderEvent, RenderSnapshot } from '../types'
import { BallSprites } from './balls'
import { Effects } from './effects'
import { LandLayer } from './land'
import { DEATH_FLASH_MS, SnakeSprite, snakeMetrics } from './snake'
import { Stars } from './stars'
import { boardTexture, gridTexture, liveTextureCount, tracked } from './textures'

export type PixiPreference = 'webgl' | 'canvas'

/**
 * Первый доступный рендерер Pixi. Не autoDetectRenderer: тот грузит рендереры отдельными
 * чанками, а Safari запоминает неудачную загрузку вложенного чанка, и RESTART GRAPHICS
 * не помогал бы до перезагрузки страницы.
 */
function createPixiRenderer(preference: PixiPreference[]): Renderer {
  for (const type of preference) {
    if (type === 'canvas') return new CanvasRenderer() as Renderer
    if (isWebGLSupported()) return new WebGLRenderer() as Renderer
  }
  throw new Error('No available renderer for the current environment')
}

/** Клетка столкновения: неоновая рамка red, 3 пульса по 320 мс, затем статично. */
const HIT_PULSES = 3
const HIT_PULSE_MS = 320
const HIT_RED = 0xff3355
const BALL_COLOR = 0xff3df0

/**
 * Тема 2026 (VISUAL_2026.md раздел 3): поле на PixiJS. Фон с сеткой — один спрайт; земля —
 * RenderTexture, в которой перерисовываются только изменившиеся клетки и их соседи (LandLayer).
 */
export class Pixi2026Renderer implements BoardRenderer {
  /** Смонтированные и ещё не уничтоженные рендереры (?perf: утечки при рестартах). */
  private static readonly live = new Set<Pixi2026Renderer>()

  /** ?perf: живые рендереры, текстуры поля и текстуры в памяти GPU (по всем рендерерам). */
  static stats(): { renderers: number; textures: number; glTextures: number } {
    let glTextures = 0
    for (const r of Pixi2026Renderer.live) {
      const system = (r.renderer as unknown as { texture?: { managedTextures?: unknown[] } } | null)?.texture
      // Pixi оставляет в списке пустые места уничтоженных текстур (до своей уборки).
      glTextures += system?.managedTextures?.filter(Boolean).length ?? 0
    }
    return { renderers: Pixi2026Renderer.live.size, textures: liveTextureCount(), glTextures }
  }

  private renderer: Renderer | null = null
  private readonly stage = new Container()
  private readonly baseSprite = new Sprite()
  /** Звёзды и сетка над ними — отдельно только в FULL; в LITE сетка — в самом фоне. */
  private stars: Stars | null = null
  private readonly gridSprite = new Sprite()
  private gridTexture: Texture | null = null
  /** Всё, что поверх фона: от большого захвата чуть трясётся, фон и рамка поля стоят. */
  private readonly content = new Container()
  private readonly land = new LandLayer()
  private baseTexture: Texture | null = null
  private readonly trailLayer = new Container()
  private readonly snakeLayer = new Container()
  private readonly ballLayer = new Container()
  private readonly snakes = new Map<PlayerId, SnakeSprite>()
  private balls: BallSprites | null = null
  private readonly hit = new Graphics()
  /** Свечение рамки столкновения — отдельно, пульсирует прозрачностью. */
  private readonly hitGlow = new Graphics()
  private hitStartedAt = 0
  private hitKey = ''
  private effects: Effects | null = null
  /** Последняя потеря жизни — удар шариком: вместо рамки клетки — ударная волна. */
  private ballHit = false
  /** Доска пройденного уровня: пока она на экране, идёт салют. */
  private clearedBoard: RenderSnapshot['board'] | null = null

  private lite = false
  private res = 1
  private size = 0
  private cols = 0
  private rows = 0
  private variant: BoardVariant | null = null
  private reducedMotion = false
  private snapshot: RenderSnapshot | null = null

  constructor(private readonly preference: PixiPreference[] = ['webgl', 'canvas']) {
    // Шарики поверх змей: в одной клетке они бывают только в момент удара — шарик должен быть виден.
    this.content.addChild(this.land.sprite, this.trailLayer, this.snakeLayer, this.ballLayer, this.hitGlow, this.hit)
    this.stage.addChild(this.baseSprite, this.gridSprite, this.content)
  }

  get rendererName(): string {
    return this.renderer?.name ?? 'none'
  }

  async mount(el: HTMLElement, opts: MountOptions): Promise<void> {
    this.size = opts.sizePx
    this.cols = opts.cols
    this.rows = opts.rows
    this.reducedMotion = opts.reducedMotion
    this.balls = new BallSprites(this.reducedMotion)
    this.ballLayer.addChild(this.balls.container)
    this.effects = new Effects(this.reducedMotion)
    this.stars = new Stars(this.reducedMotion)
    this.stage.addChildAt(this.stars.container, this.stage.getChildIndex(this.gridSprite))
    this.applyLevel(opts.effects)
    this.effects.mountLabels(el)
    // Волна захвата — над землёй, под змеями; частицы и ударные волны — поверх всего.
    this.content.addChildAt(this.effects.under, this.content.getChildIndex(this.land.sprite) + 1)
    this.content.addChild(this.effects.over)
    const renderer = createPixiRenderer(this.preference)
    await renderer.init({
      width: this.size,
      height: this.size,
      resolution: this.res,
      autoDensity: true,
      // Без MSAA: вместе с записью в RenderTexture земли он давал паузы GPU 200–400 мс на
      // захвате (замер на Intel UHD). При DPR 2 края и так гладкие.
      antialias: false,
      backgroundAlpha: 0,
      // Выборочный импорт: без автозагрузки browserAll / webworkerAll (доступность, DOM,
      // события, фильтры, спрайтшиты) — полю нужны только рендерер, спрайты и Graphics.
      skipExtensionImports: true,
    })
    this.renderer = renderer
    const canvas = this.renderer.canvas as HTMLCanvasElement
    canvas.className = 'board-canvas'
    // Какой рендерер Pixi поднялся (webgl / canvas) — видно в DOM для проверок.
    canvas.dataset.renderer = this.renderer.name
    canvas.addEventListener('webglcontextlost', this.handleContextLost)
    el.prepend(canvas)
    Pixi2026Renderer.live.add(this)
  }

  private contextLost: (() => void) | null = null
  private readonly handleContextLost = (event: Event) => {
    // Без preventDefault браузер не вернёт контекст; Pixi делает то же, но не полагаемся на это.
    event.preventDefault()
    const callback = this.contextLost
    this.contextLost = null
    callback?.()
  }

  onContextLost(callback: () => void): void {
    this.contextLost = callback
  }

  /**
   * Поле правда рисуется: контекст жив, а в центре только что отрисованного кадра — непрозрачный
   * фон поля (спрайт фона покрывает всё поле). Только для WebGL; Canvas контекст не теряет.
   */
  healthy(): boolean {
    const r = this.renderer
    if (!r) return false
    if (r.name !== 'webgl' || !this.snapshot) return true
    const gl = (r as unknown as { gl: WebGLRenderingContext }).gl
    if (gl.isContextLost()) return false
    // readPixels — в той же задаче, что и render: буфер кадра ещё не отдан компоновщику.
    r.render({ container: this.stage })
    const px = new Uint8Array(4)
    gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
    return px[3] > 0
  }

  /** Всё, что зависит от размера клетки: текстуры, RenderTexture земли. */
  private layout(s: RenderSnapshot): void {
    const r = this.renderer!
    this.variant = s.variant
    this.cols = s.cols
    this.rows = s.rows
    const cell = this.size / this.cols

    this.baseTexture?.destroy(true)
    this.baseTexture = boardTexture(this.size, this.cols, this.rows, this.res, this.lite)
    this.baseSprite.texture = this.baseTexture
    this.gridTexture?.destroy(true)
    this.gridTexture = this.lite ? null : gridTexture(this.size, this.cols, this.rows, this.res)
    this.gridSprite.texture = this.gridTexture ?? Texture.EMPTY

    const m = snakeMetrics(cell, s.variant)
    this.trailLayer.visible = !this.lite && !this.reducedMotion
    // Сначала эффекты: их текстуры общие со звёздами, шлейфом змей и шариками.
    this.effects!.setCell(cell, this.res, this.cols * this.rows)
    this.stars!.layout(this.effects!.glow, this.size, cell, this.lite)
    for (const snake of this.snakes.values()) {
      snake.setMetrics(m)
      snake.trail.setTextures(this.effects!.glow, this.effects!.spark, cell)
    }
    this.balls!.setCell(cell, this.res, this.effects!.glow)
    this.land.layout(r, this.size, this.cols, this.rows, this.res)
  }

  /**
   * Прогрев (во время отсчёта): один раз рисуем в скрытую текстуру змею со следом и шарики —
   * всё, что появится только когда игра пойдёт. Иначе первые выходы из дома платят за сборку
   * шейдеров, буферов и пулов прямо на тиках (замер: пики frame() 90–220 мс при 6× CPU).
   */
  private warmUp(s: RenderSnapshot): void {
    const r = this.renderer!
    const cell = this.size / this.cols
    const warm = new Container()
    const cx = Math.floor(s.cols / 2)
    const cy = Math.floor(s.rows / 2)
    const trail = [0, 1, 2, 3, 4].map((i) => ({ x: cx - 2 + i, y: cy + (i > 2 ? 1 : 0) }))
    for (const id of ['P1', 'P2'] as const) {
      const snake = new SnakeSprite(id, snakeMetrics(cell, s.variant), this.reducedMotion)
      snake.update({ id, trail, head: trail[4], prevHead: trail[3], direction: 'RIGHT', alive: true })
      snake.frame(0.5, 0)
      warm.addChild(snake.container)
    }
    const balls = new BallSprites(this.reducedMotion)
    balls.lite = this.lite
    balls.setCell(cell, this.res, this.effects!.glow)
    balls.update([{ pos: { x: cx, y: cy }, prev: { x: cx - 1, y: cy - 1 } }])
    balls.frame(0.5, 0)
    // Текстуры эффектов (волна захвата, частицы, кольцо) — тоже до игры.
    const fx = this.effects!.warmSprites()
    warm.addChild(...fx)
    warm.addChild(balls.container, this.stage)
    const target = tracked(RenderTexture.create({ width: this.size, height: this.size, resolution: this.res }))
    r.render({ container: warm, target, clear: true })
    warm.removeChild(this.stage, balls.container)
    warm.destroy({ children: true })
    balls.destroy()
    target.destroy(true)
    // И первый кадр на экран — здесь, при монтировании (идёт отсчёт), а не в первом frame().
    r.render({ container: this.stage })
  }

  update(s: RenderSnapshot, events: readonly RenderEvent[]): void {
    if (!this.renderer) return
    const first = !this.snapshot
    if (s.variant !== this.variant || s.cols !== this.cols || s.rows !== this.rows || first) this.layout(s)
    if (first) this.warmUp(s)
    this.snapshot = s
    const now = performance.now()
    this.updateSnakes(s)
    // Новый тик — когда пришли события движка; reduced motion — без интерполяции (settled).
    this.balls!.update(s.balls, s.ballSpan ?? 1, events.length > 0, (s.settled ?? false) || this.reducedMotion, now)
    // Сначала события: захват придерживает свои клетки, пока до них не дойдёт волна.
    this.playEvents(s, events, now)
    this.land.update(this.renderer, s, now)
    this.updateHit(s)
  }

  /**
   * Эффекты — только по событиям движка этого тика (VISUAL_2026.md «Эффекты»):
   * CAPTURED — волна, частицы, «+N»; DIED / LIFE_LOST — смерть змеи и взрыв; удар шариком —
   * ударная волна вместо рамки клетки; LEVEL_COMPLETE — салют.
   */
  private playEvents(s: RenderSnapshot, events: readonly RenderEvent[], now: number): void {
    if (this.clearedBoard && s.board !== this.clearedBoard) {
      this.clearedBoard = null
      this.effects!.stopSalute()
    }
    for (const e of events) {
      if (e.type === 'CAPTURED') {
        const owner: PlayerId = 'player' in e ? e.player : 'P1'
        const snake = s.snakes.find((v) => v.id === owner)
        this.land.hold(e.cells, this.effects!.capture(e.cells, snake?.head ?? e.cells[0], owner, now))
      } else if (e.type === 'DIED' || e.type === 'LIFE_LOST') {
        const snake = this.snakes.get(e.type === 'DIED' ? e.player : 'P1')
        if (snake) this.effects!.scatter(snake.die(now), snake.deathColors, now + DEATH_FLASH_MS)
        if (e.type === 'LIFE_LOST') {
          this.ballHit = e.reason === 'BALL_HIT'
          if (this.ballHit) this.effects!.shockwave(e.at, BALL_COLOR, now)
        }
        if (snake) this.effects!.explode(e.at, snake.deathColors, now)
      } else if (e.type === 'LEVEL_COMPLETE') {
        this.effects!.salute(this.size, now)
        this.clearedBoard = s.board
      }
    }
  }

  /** Змеи: BLUE, затем RED — RED сверху. */
  private updateSnakes(s: RenderSnapshot): void {
    const seen = new Set<PlayerId>()
    for (const view of s.snakes) {
      seen.add(view.id)
      let snake = this.snakes.get(view.id)
      if (!snake) {
        snake = new SnakeSprite(view.id, snakeMetrics(this.size / this.cols, s.variant), this.reducedMotion)
        snake.lite = this.lite
        snake.trail.setTextures(this.effects!.glow, this.effects!.spark, this.size / this.cols)
        this.snakes.set(view.id, snake)
        this.trailLayer.addChild(snake.trail.container)
        this.snakeLayer.addChild(snake.container)
      }
      // Угроза — только следу человека (P1).
      snake.update(view, view.id === 'P1' && (s.danger ?? false))
    }
    for (const [id, snake] of this.snakes) {
      if (seen.has(id)) continue
      snake.destroy()
      this.snakes.delete(id)
    }
  }

  /** Клетка удара / столкновения: рамка мигает 3 раза, затем остаётся (reduced motion — сразу). */
  private updateHit(s: RenderSnapshot): void {
    // Удар шариком показывает ударная волна, рамка клетки — только для остальных столкновений.
    if (!s.highlight?.length) this.ballHit = false
    const cells = this.ballHit ? [] : (s.highlight ?? [])
    // Graphics трогаем, только когда рамка меняется: clear() на каждом обновлении заставлял
    // Pixi пересобирать инструкции всей сцены на каждом тике.
    const key = cells.map((p) => `${p.x},${p.y}`).join(' ') + `|${this.size}`
    if (key === this.hitKey) return
    this.hitKey = key
    this.hit.clear()
    this.hitGlow.clear()
    if (cells.length === 0) {
      this.hitStartedAt = 0
      return
    }
    if (this.hitStartedAt === 0) this.hitStartedAt = performance.now()
    // Неоновая рамка red со свечением (3 широких полупрозрачных штриха без BlurFilter).
    const cell = this.size / this.cols
    const px = cell / 24
    const w = Math.max(1.5, 2 * px)
    const rect = (g: Graphics, p: { x: number; y: number }, grow: number) =>
      g.roundRect(p.x * cell + w / 2 - grow, p.y * cell + w / 2 - grow, cell - w + grow * 2, cell - w + grow * 2, 3 * px + grow)
    for (const [width, alpha] of [
      [10 * px, 0.14],
      [6 * px, 0.24],
      [3.5 * px, 0.45],
    ] as const) {
      for (const p of cells) rect(this.hitGlow, p, 0)
      this.hitGlow.stroke({ width, color: HIT_RED, alpha, join: 'round' })
    }
    for (const p of cells) rect(this.hit, p, 0)
    this.hit.stroke({ width: w, color: HIT_RED, join: 'round' })
    for (const p of cells) rect(this.hit, p, -w * 0.6)
    this.hit.stroke({ width: Math.max(0.75, 0.8 * px), color: 0xffd0d8, alpha: 0.85, join: 'round' })
  }

  frame(alpha: number): void {
    if (!this.renderer || !this.snapshot) return
    const now = performance.now()
    const a = this.reducedMotion ? 1 : alpha
    for (const snake of this.snakes.values()) snake.frame(a, now)
    this.balls!.frame(a, now)
    this.effects!.frame(now)
    this.stars!.frame(now)
    this.land.frame(this.renderer, now)
    const shake = this.effects!.shake(now, this.size)
    const inset = (this.size * (1 - shake.scale)) / 2
    this.content.position.set(shake.x + inset, shake.y + inset)
    this.content.scale.set(shake.scale)
    if (this.hitStartedAt > 0) {
      const t = now - this.hitStartedAt
      // alpha, а не visible: смена visible пересобирает список отрисовки сцены.
      // 3 плавных пульса свечения (и чуть — самой рамки), затем статично; reduced motion — сразу.
      const done = this.reducedMotion || t >= HIT_PULSES * HIT_PULSE_MS
      const wave = done ? 1 : 0.5 - 0.5 * Math.cos((t / HIT_PULSE_MS) * Math.PI * 2)
      this.hitGlow.alpha = done ? 1 : 0.2 + 0.8 * wave
      this.hit.alpha = done ? 1 : 0.65 + 0.35 * wave
    }
    this.renderer.render({ container: this.stage })
  }

  private applyLevel(level: EffectsLevel): void {
    this.lite = level === 'lite'
    this.res = Math.min(window.devicePixelRatio || 1, maxResolution(level))
    this.balls!.lite = this.effects!.lite = this.lite
    for (const snake of this.snakes.values()) snake.lite = this.lite
  }

  setEffects(level: EffectsLevel): void {
    if (!this.renderer || this.lite === (level === 'lite')) return
    this.applyLevel(level)
    this.relayout()
  }

  resize(sizePx: number): void {
    if (!this.renderer || sizePx === this.size || sizePx <= 0) return
    this.size = sizePx
    this.relayout()
  }

  /** Новый размер или чёткость: холст, текстуры и земля — заново, кадр — тот же. */
  private relayout(): void {
    this.renderer!.resize(this.size, this.size, this.res)
    if (this.snapshot) {
      this.layout(this.snapshot)
      this.update(this.snapshot, [])
    }
  }

  destroy(): void {
    Pixi2026Renderer.live.delete(this)
    this.contextLost = null
    ;(this.renderer?.canvas as HTMLCanvasElement | undefined)?.removeEventListener('webglcontextlost', this.handleContextLost)
    this.land.destroy()
    this.baseTexture?.destroy(true)
    this.gridTexture?.destroy(true)
    this.snakes.clear()
    this.balls?.destroy()
    this.balls = null
    this.effects?.destroy()
    this.effects = null
    this.stage.destroy({ children: true })
    this.renderer?.destroy({ removeView: true })
    this.renderer = null
    this.snapshot = null
  }
}
