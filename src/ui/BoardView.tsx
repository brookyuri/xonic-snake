import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEventHandler, type ReactNode } from 'react'
import { tickAlpha } from '../game/match'
import { createBoardRenderer, GraphicsLostError, type Theme } from '../render/createRenderer'
import { Dom8bitRenderer } from '../render/dom8bit'
import type { BoardRenderer, RenderEvent, RenderSnapshot } from '../render/types'
import { GraphicsGuard } from './graphicsGuard'
import { prefersReducedMotion } from './matchHooks'
import type { MotionSample } from './motion'

/** Для плавного движения: когда начался последний тик, его длина и идёт ли игра. */
export interface TickTiming {
  at: number
  tickMs: number
  running: boolean
}

interface Props {
  theme: Theme
  snapshot: RenderSnapshot
  /** События последнего тика: рендерер получает их один раз — когда сменился tick. */
  events?: readonly RenderEvent[]
  tick?: number
  timing?: TickTiming
  /**
   * Тема 2026 не поднялась (нет WebGL и Canvas, чанк не загрузился) или пропавший
   * WebGL-контекст не восстановился за 3 с (GraphicsLostError).
   */
  onFallback?: (error: unknown) => void
  /** WebGL-контекст поля потерян: экран ставит игру на паузу. */
  onGraphicsLost?: () => void
  /** ?perf: сколько занял frame() рендерера на этом кадре и какое положение нарисовано. */
  onFrame?: (ms: number, now: number, motion?: MotionSample) => void
  className?: string
  style?: CSSProperties
  onPointerDown?: PointerEventHandler<HTMLDivElement>
  onPointerMove?: PointerEventHandler<HTMLDivElement>
  onPointerUp?: PointerEventHandler<HTMLDivElement>
  /** Оверлеи поверх поля (отсчёт, LEVEL CLEAR). */
  children?: ReactNode
}

/** Кадр ближе этого к следующему тику не рисуется (тик придёт в этом же rAF). */
const FRAME_GUARD_MS = 4
/** frame() в среднем дороже — рисуем через кадр. */
const SLOW_FRAME_MS = 6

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
  snapshot,
  events = [],
  tick = 0,
  timing,
  onFallback,
  onGraphicsLost,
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
  const latest = useRef({ snapshot, tick, timing, onFallback, onGraphicsLost, onFrame })
  latest.current = { snapshot, tick, timing, onFallback, onGraphicsLost, onFrame }
  // Поле 2026 пересоздаётся после потери WebGL-контекста — поверх него «Restoring graphics…».
  const [restoring, setRestoring] = useState(false)
  const { cols, rows } = snapshot

  useLayoutEffect(() => {
    const el = hostRef.current!
    const reduced = prefersReducedMotion()
    const opts = { cols, rows, sizePx: contentSize(el), reducedMotion: reduced }
    // 1986 движется дискретно — кадры ей не нужны (кроме замеров ?perf).
    const animated = theme !== '1986' || latest.current.onFrame !== undefined
    let disposed = false
    let raf = 0
    let mounted: BoardRenderer | null = null

    const start = (r: BoardRenderer) => {
      mounted = r
      // Только dev-сборка: рендерер для автоматических проверок в браузере.
      if (import.meta.env.DEV && theme !== '1986') (window as { __tsRenderer?: unknown }).__tsRenderer = r
      renderer.current = r
      lastTick.current = latest.current.tick
      r.update(latest.current.snapshot, [])
      if (!animated) return
      // Бюджет на слабых устройствах (VISUAL_2026.md раздел 5 — тики важнее кадров):
      // 1) кадр, в котором вот-вот будет тик, не рисуем — его занимают тик и коммит React,
      //    а картинка при alpha ≈ 1 почти не отличается от предыдущей;
      // 2) если frame() в среднем дороже SLOW_FRAME_MS, рисуем через кадр (~30 FPS).
      let avg = 0
      let odd = false
      raf = requestAnimationFrame(function loop(time) {
        raf = requestAnimationFrame(loop)
        const started = performance.now()
        const t = latest.current.timing
        // Только в узком окне у ожидаемого тика: после отсчёта или паузы последний тик давний,
        // и правило «перед тиком» не должно гасить все кадры до первого тика.
        const due = t ? t.at + t.tickMs : 0
        if (t?.running && started >= due - FRAME_GUARD_MS && started < due + FRAME_GUARD_MS * 2) return
        odd = !odd
        if (avg > SLOW_FRAME_MS && odd) return
        const alpha = t && !reduced ? tickAlpha(started, t.at, t.tickMs, t.running) : 1
        r.frame(alpha)
        const ms = performance.now() - started
        avg = avg === 0 ? ms : avg * 0.9 + ms * 0.1
        const { onFrame, tick } = latest.current
        // Без интерполяции (1986, reduced motion) равномерность не измеряется.
        if (onFrame) onFrame(ms, started, theme !== '1986' && !reduced ? { at: time, tick, alpha, running: t?.running ?? false } : undefined)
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
    const mount2026 = async (): Promise<boolean> => {
      const r = await createBoardRenderer(theme)
      if (disposed) {
        r.destroy()
        return false
      }
      try {
        await r.mount(el, { ...opts, sizePx: contentSize(el) })
      } catch (error) {
        r.destroy()
        throw error
      }
      if (disposed) {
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
        latest.current.onGraphicsLost?.()
      },
      onRestored: () => setRestoring(false),
      onGiveUp: () => {
        setRestoring(false)
        latest.current.onFallback?.(new GraphicsLostError())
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
      mount2026().catch((error) => {
        if (!disposed) latest.current.onFallback?.(error)
      })
    }

    const resize = new ResizeObserver(() => renderer.current?.resize(contentSize(el)))
    resize.observe(el)
    return () => {
      disposed = true
      guard.dispose()
      document.removeEventListener('visibilitychange', onVisibility)
      resize.disconnect()
      teardown()
      setRestoring(false)
    }
  }, [theme, cols, rows])

  useLayoutEffect(() => {
    const fresh = tick !== lastTick.current
    lastTick.current = tick
    renderer.current?.update(snapshot, fresh ? events : [])
  }, [snapshot]) // eslint-disable-line react-hooks/exhaustive-deps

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
