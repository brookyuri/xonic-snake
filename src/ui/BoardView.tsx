import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEventHandler, type ReactNode } from 'react'
import { tickAlpha } from '../game/match'
import { createBoardRenderer, type Theme } from '../render/createRenderer'
import { Dom8bitRenderer } from '../render/dom8bit'
import type { BoardRenderer, EffectsLevel, RenderEvent, RenderSnapshot } from '../render/types'
import { nextHalfRate, PauseGate } from './drawBudget'
import { GraphicsGuard, type GraphicsStatus } from './graphicsGuard'
import { prefersReducedMotion } from './matchHooks'
import type { MotionSample } from './motion'

/** Для плавного движения: плановый момент последнего тика, его длина и идёт ли игра. */
export interface TickTiming {
  at: number
  tickMs: number
  running: boolean
  /** Фаза PAUSED: поле перестаёт рисоваться (PauseGate). */
  paused: boolean
}

interface Props {
  theme: Theme
  effects?: EffectsLevel
  snapshot: RenderSnapshot
  /** События последнего тика: рендерер получает их один раз — когда сменился tick. */
  events?: readonly RenderEvent[]
  tick?: number
  timing?: TickTiming
  /**
   * restoring — WebGL-контекст потерян, поле поднимается заново; failed — не поднялось (нет
   * WebGL и Canvas, чанк не загрузился, контекст не вернулся за 3 с); ok — снова рисуется.
   */
  onGraphics?: (status: GraphicsStatus) => void
  /** Сколько раз нажали RESTART GRAPHICS: новое число — новая попытка. */
  restarts?: number
  /** ?perf: сколько занял frame() рендерера на этом кадре и какое положение нарисовано. */
  onFrame?: (ms: number, now: number, motion?: MotionSample, paused?: boolean) => void
  className?: string
  style?: CSSProperties
  onPointerDown?: PointerEventHandler<HTMLDivElement>
  onPointerMove?: PointerEventHandler<HTMLDivElement>
  onPointerUp?: PointerEventHandler<HTMLDivElement>
  /** Оверлеи поверх поля (отсчёт, LEVEL CLEAR). */
  children?: ReactNode
}

/** Сторона поля внутри рамки, CSS px. */
function contentSize(el: HTMLElement): number {
  const cs = getComputedStyle(el)
  return el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
}

/**
 * Поле на экране: рамка (DOM), внутри — рендерер темы (BoardRenderer), сверху — оверлеи.
 * Рендерер монтируется прямо в элемент рамки и ставит свои узлы первыми, перед
 * React-оверлеями. update() — при каждой смене кадра (события — только на тике),
 * frame(alpha) — на каждом кадре rAF.
 */
export function BoardView({
  theme,
  effects = 'full',
  snapshot,
  events = [],
  tick = 0,
  timing,
  onGraphics,
  restarts = 0,
  onFrame,
  className = '',
  style,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  children,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const renderer = useRef<BoardRenderer | null>(null)
  const lastTick = useRef(tick)
  const guardRef = useRef<GraphicsGuard | null>(null)
  const [gate] = useState(() => new PauseGate())
  const latest = useRef({ effects, snapshot, tick, timing, onGraphics, onFrame })
  latest.current = { effects, snapshot, tick, timing, onGraphics, onFrame }
  // Поле 2026 пересоздаётся после потери WebGL-контекста — поверх него «Restoring graphics…».
  const [restoring, setRestoring] = useState(false)
  const { cols, rows } = snapshot

  useLayoutEffect(() => {
    const el = hostRef.current!
    const reduced = prefersReducedMotion()
    const opts = { cols, rows, sizePx: contentSize(el), reducedMotion: reduced, effects }
    // 1986 движется дискретно — кадры ей не нужны (кроме замеров ?perf).
    const animated = theme !== '1986' || latest.current.onFrame !== undefined
    let raf = 0
    let mounted: BoardRenderer | null = null

    const start = (r: BoardRenderer) => {
      mounted = r
      // Уровень мог смениться, пока рендерер поднимался.
      r.setEffects?.(latest.current.effects)
      // Только dev-сборка: рендерер для автоматических проверок в браузере.
      if (import.meta.env.DEV && theme !== '1986') (window as { __tsRenderer?: unknown }).__tsRenderer = r
      renderer.current = r
      lastTick.current = latest.current.tick
      r.update(latest.current.snapshot, [])
      gate.invalidate()
      if (!animated) return
      // Бюджет на слабых устройствах (VISUAL_2026.md раздел 5 — тики важнее кадров): если
      // frame() в среднем дорогой, рисуем через кадр (~30 FPS, пороги — nextHalfRate).
      // Положение — по времени кадра time, тому же, по которому контроллер решает о тике.
      let avg = 0
      let half = false
      let odd = false
      raf = requestAnimationFrame(function loop(time) {
        raf = requestAnimationFrame(loop)
        const started = performance.now()
        const t = latest.current.timing
        odd = !odd
        if (half && odd) return
        if (!gate.shouldDraw(time)) return
        const alpha = t && !reduced ? tickAlpha(time, t.at, t.tickMs, t.running) : 1
        r.frame(alpha)
        const ms = performance.now() - started
        avg = avg === 0 ? ms : avg * 0.9 + ms * 0.1
        half = nextHalfRate(half, avg)
        const { onFrame, tick } = latest.current
        // Без интерполяции (1986, reduced motion) равномерность не измеряется.
        if (onFrame) onFrame(ms, time, theme !== '1986' && !reduced ? { at: time, tick, alpha, running: t?.running ?? false } : undefined, t?.paused)
      })
    }

    // Убрать рендерер (потеря контекста, неудачная попытка восстановления).
    const teardown = () => {
      cancelAnimationFrame(raf)
      const r = mounted
      mounted = null
      renderer.current = null
      try {
        r?.destroy()
      } catch (error) {
        // Разрушение на потерянном контексте не должно мешать пересозданию.
        console.warn('2026 renderer destroy failed:', error)
      }
    }

    // Новый рендерер 2026 сразу получает текущий кадр (в start); true — он правда рисует.
    const mount2026 = async (current: () => boolean): Promise<boolean> => {
      const r = await createBoardRenderer(theme)
      if (!current()) {
        r.destroy()
        return false
      }
      try {
        await r.mount(el, { ...opts, sizePx: contentSize(el), effects: latest.current.effects })
      } catch (error) {
        r.destroy()
        throw error
      }
      if (!current()) {
        r.destroy()
        return false
      }
      start(r)
      r.onContextLost?.(() => guard.lost())
      return r.healthy?.() ?? true
    }

    const guard = new GraphicsGuard({
      mount: mount2026,
      teardown,
      hidden: () => document.hidden,
      onLost: () => {
        setRestoring(true)
        latest.current.onGraphics?.('restoring')
      },
      onRestored: () => {
        setRestoring(false)
        latest.current.onGraphics?.('ok')
      },
      onGiveUp: () => {
        setRestoring(false)
        latest.current.onGraphics?.('failed')
      },
    })

    // Возврат на вкладку: восстановить потерянное поле или проверить, что живое правда рисует.
    const onVisibility = () => {
      if (document.hidden) return
      if (guard.status === 'lost') guard.visible()
      else if (guard.status === 'ok' && mounted?.healthy?.() === false) guard.lost()
    }

    if (theme === '1986') {
      // Dom8bitRenderer монтируется синхронно: поле в DOM уже в этом кадре.
      const r = new Dom8bitRenderer()
      void r.mount(el, opts)
      start(r)
    } else {
      document.addEventListener('visibilitychange', onVisibility)
      guardRef.current = guard
      guard.start()
    }

    const resize = new ResizeObserver(() => {
      renderer.current?.resize(contentSize(el))
      gate.invalidate()
    })
    resize.observe(el)
    return () => {
      guard.dispose()
      document.removeEventListener('visibilitychange', onVisibility)
      resize.disconnect()
      teardown()
      setRestoring(false)
    }
  }, [theme, cols, rows])

  useLayoutEffect(() => {
    if (restarts > 0) guardRef.current?.restart()
  }, [restarts])

  useLayoutEffect(() => {
    const fresh = tick !== lastTick.current
    lastTick.current = tick
    renderer.current?.update(snapshot, fresh ? events : [])
    gate.invalidate()
  }, [snapshot]) // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    renderer.current?.setEffects?.(effects)
    gate.invalidate()
  }, [gate, effects])

  const paused = timing?.paused ?? false
  useLayoutEffect(() => gate.setPaused(paused, performance.now()), [gate, paused])

  const frame = theme === '1986' ? `board-frame ${snapshot.loading ? 'board-loading' : ''}` : 'board-2026'
  return (
    <div
      ref={hostRef}
      data-theme={theme}
      className={`${frame} relative aspect-square overflow-hidden ${className}`}
      style={style}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {children}
      {restoring && (
        <div data-testid="restoring-graphics" className="t26-scrim absolute inset-0 z-[3] flex items-center justify-center text-sm font-semibold tracking-[0.12em] text-[var(--c26-text)]">
          Restoring graphics…
        </div>
      )}
    </div>
  )
}
