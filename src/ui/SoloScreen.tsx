import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { assertSoloInvariants, difficultyOf, SOLO_BOARD_SIZE, START_LIVES, type SoloState } from '../engine/solo'
import type { Direction, Pos } from '../engine/types'
import { SPEEDS } from '../game/config'
import { lastQueuedDirection } from '../game/input'
import { SoloMatchController } from '../game/soloMatch'
import { BoardView } from './BoardView'
import { snapshotFromSolo } from '../render/adapters'
import type { EffectsLevel, RenderSnapshot } from '../render/types'
import { PerfPanel } from './PerfPanel'
import { EventLine2026, SoloHud2026 } from '../ui26/Hud2026'
import { Controls2026 } from '../ui26/Controls2026'
import { Countdown2026, GameOver2026, GraphicsStopped2026, LevelClear2026, Pause2026 } from '../ui26/Overlays2026'
import { useGraphics } from './useGraphics'
import { MESSAGE_HOLD_MS, MessageFeed } from './messageFeed'
import { prefersReducedMotion, useAutoPause, useFrameLoop, useMatchKeys, useSwipe } from './matchHooks'
import { createFrameRecorder, createPerfRecorder, perfEnabled, perfReport, summarizePerf } from './perf'
import { LateTickMonitor } from './lateTicks'
import type { Settings } from './settings'
import { describeSoloTick, levelIntro, soloEndReason } from './soloText'
import { useGameLayout } from './useGameLayout'
import { markLastGameRematch, recordSoloAbandoned, recordSoloGame, unrecordAbandoned } from './stats'

/** Рамка клетки удара мигает 3 раза по 320 мс, потом — отсчёт или GAME OVER. */
const HIT_BLINK_MS = 960

const randomSeed = () => Math.floor(Math.random() * 2 ** 32)

interface Props {
  settings: Settings
  /** Фактический уровень эффектов. */
  effects: EffectsLevel
  onMenu: () => void
  /** Тики опаздывают — App снижает эффекты. */
  onLateTicks: () => void
}

/** Экран Solo. Каждая партия — отдельный SoloMatch с новым key: рестарт сбрасывает всё. */
export function SoloScreen({ settings, effects, onMenu, onLateTicks }: Props) {
  const [matchId, setMatchId] = useState(0)
  const restart = useCallback((afterFinishedGame: boolean) => {
    if (afterFinishedGame) markLastGameRematch()
    setMatchId((id) => id + 1)
  }, [])
  return <SoloMatch key={matchId} settings={settings} effects={effects} onMenu={onMenu} onRestart={restart} onLateTicks={onLateTicks} />
}

interface MatchProps extends Props {
  onRestart: (afterFinishedGame: boolean) => void
}

function SoloMatch({ settings, effects, onMenu, onRestart, onLateTicks }: MatchProps) {
  const tickMs = SPEEDS[settings.speed]
  const [controller] = useState(
    () => new SoloMatchController({ tickMs, seed: randomSeed(), difficulty: settings.soloDifficulty, waitForBoard: true })
  )
  const subscribe = useCallback((listener: () => void) => controller.subscribe(listener), [controller])
  const snap = useSyncExternalStore(subscribe, () => controller.snapshot)
  const { state, phase, events, ticks } = snap

  // Состояние до последнего тика. При потере жизни движок сразу убирает след и ставит
  // змейку на старт; на время вспышки показываем кадр удара — след, голову и шарики.
  const history = useRef({ ticks, state, before: state })
  if (history.current.ticks !== ticks) {
    history.current.before = history.current.state
    history.current.ticks = ticks
  }
  history.current.state = state

  const [endVisible, setEndVisible] = useState(false)
  const feed = useRef(new MessageFeed(MESSAGE_HOLD_MS, 2))
  // Сколько жизней было максимум: потерянные показываются рамкой.
  const peakLives = useRef(START_LIVES)
  peakLives.current = Math.max(peakLives.current, state.lives)
  const [perfSamples] = useState(() => (perfEnabled ? createPerfRecorder() : null))
  const [frames] = useState(() => (perfEnabled ? createFrameRecorder() : null))
  const [lateTicks] = useState(() => new LateTickMonitor(tickMs))

  const skipHold = useCallback(() => controller.skipHold(), [controller])
  useFrameLoop(controller)
  useAutoPause(controller)
  const graphics = useGraphics(controller)
  useMatchKeys(graphics.controls, skipHold)
  const swipe = useSwipe(controller)
  const { layout, headerRef } = useGameLayout(SOLO_BOARD_SIZE)

  const match = useRef({ startedAt: new Date().toISOString(), captures: 0, recorded: false })
  const [best, setBest] = useState<{ previousBest: number; newBest: boolean } | null>(null)
  const record = () => ({
    startedAt: match.current.startedAt,
    rounds: controller.snapshot.ticks,
    level: controller.snapshot.state.level,
    score: controller.snapshot.state.score,
    captures: match.current.captures,
    speed: settings.speed,
    // Рекорды и записи — своей сложности (SOLO_RULES v0.3, раздел 13).
    difficulty: difficultyOf(controller.snapshot.state),
  })

  /**
   * Брошенная партия (RESTART / MENU с паузы, уход со страницы): в ts_games с reason
   * ABANDONED. Отсчёт до первого тика и уже записанные партии не пишутся.
   */
  const abandon = useCallback((): string | null => {
    const { ticks: played, phase: now } = controller.snapshot
    if (played === 0 || now === 'FINISHED' || match.current.recorded) return null
    match.current.recorded = true
    return recordSoloAbandoned(record())
  }, [controller]) // eslint-disable-line react-hooks/exhaustive-deps

  // Уход со страницы: запись ABANDONED; если вкладка вернулась из bfcache — снимаем её,
  // партия стоит на паузе (RESUME — через отсчёт 3-2-1). Так же, как в Duel.
  const bfcacheRecord = useRef<string | null>(null)
  useEffect(() => {
    const onPageHide = (event: PageTransitionEvent) => {
      const id = abandon()
      if (event.persisted) {
        bfcacheRecord.current = id
        controller.pause()
      }
    }
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      if (bfcacheRecord.current) {
        unrecordAbandoned(bfcacheRecord.current)
        bfcacheRecord.current = null
        match.current.recorded = false
      }
      controller.pause()
    }
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [abandon, controller])

  // Начало уровня: «LEVEL 2 — 3 BALLS». Лента живёт в ref — перерисовываем сами.
  const [, redraw] = useState(0)
  useEffect(() => {
    feed.current.push([levelIntro(state.level, difficultyOf(state))], performance.now())
    redraw((n) => n + 1)
  }, [state.level])

  // Только dev-сборка: контроллер для автоматических проверок в браузере.
  useEffect(() => {
    if (!import.meta.env.DEV) return
    ;(window as { __tsMatch?: unknown }).__tsMatch = controller
  }, [controller])

  // Каждый тик: опоздания (VISUAL_2026.md раздел 5 — снижение эффектов) и ?perf —
  // сколько прошло от начала тика до коммита DOM.
  useLayoutEffect(() => {
    if (ticks === 0) return
    const counted = lateTicks.tick(snap.lastTickAt)
    if (phase !== 'RUNNING') lateTicks.pause()
    if (lateTicks.shouldReduce()) onLateTicks()
    perfSamples?.push({
      tick: ticks,
      at: snap.lastTickAt,
      costMs: snap.lastTickCostMs,
      botMs: 0,
      commitMs: performance.now() - snap.lastTickAt,
      afterBreak: !counted,
      fx: events.filter((e) => e.type === 'CAPTURED' || e.type === 'LIFE_LOST').length,
    })
  }, [ticks]) // eslint-disable-line react-hooks/exhaustive-deps

  // Пауза, отсчёт, вспышка удара: интервал через перерыв — не опоздание.
  useEffect(() => {
    if (phase !== 'RUNNING') lateTicks.pause()
  }, [phase, lateTicks])

  // Всё, что происходит один раз за тик.
  useEffect(() => {
    if (ticks === 0) return
    if (import.meta.env.DEV) {
      try {
        assertSoloInvariants(state)
      } catch (error) {
        console.error(error)
      }
    }
    const lines = describeSoloTick(events)
    if (lines.length > 0) {
      feed.current.push(lines, performance.now())
      // Во время вспышки удара новых снимков нет — без перерисовки «BALL HIT!» не появится.
      redraw((n) => n + 1)
    }

    for (const e of events) if (e.type === 'CAPTURED') match.current.captures++

    if (state.status === 'GAME_OVER' && !match.current.recorded) {
      match.current.recorded = true
      setBest(recordSoloGame(record()))
    }
  }, [ticks]) // eslint-disable-line react-hooks/exhaustive-deps

  // Конец партии: сначала мигает клетка удара, потом оверлей GAME OVER.
  useEffect(() => {
    if (phase !== 'FINISHED') return
    const id = setTimeout(() => setEndVisible(true), prefersReducedMotion() ? 0 : HIT_BLINK_MS)
    return () => clearTimeout(id)
  }, [phase])

  // Клетка удара: мигает её рамка во время LIFE_LOST (при reduced motion — статичная рамка)
  // и на экране конца; шарик и след в клетке видны. Поле — кадр удара: доска и след до
  // тика, голова в клетке удара.
  const boardSnapshot = useMemo((): RenderSnapshot => {
    const hit = phase === 'LIFE_LOST' || phase === 'FINISHED' ? lifeLostAt(events) : null
    const moved = events.find((e) => e.type === 'MOVED')
    const before = history.current.before
    const view: SoloState =
      hit && moved?.type === 'MOVED'
        ? {
            ...before,
            player: { ...before.player, head: moved.to, direction: stepDirection(moved.from, moved.to) },
            balls: state.balls,
          }
        : state
    return {
      ...snapshotFromSolo(view, events),
      highlight: hit ? [hit] : undefined,
      // Игра стоит — шарики в своих клетках (на Easy шаг растянут на 2 тика только в игре).
      settled: phase !== 'RUNNING',
    }
  }, [state, events, phase])
  const canSteer = phase === 'RUNNING' || phase === 'COUNTDOWN'
  const heading = lastQueuedDirection(snap.queue, state.player.direction)
  const lines = feed.current.visible(performance.now())
  const levelBonus = events.find((e) => e.type === 'LEVEL_COMPLETE')

  return (
    <div className="t26-screen">
      <div className="relative mx-auto flex h-full w-full max-w-[480px] flex-col px-4">
        {perfSamples && <PerfPanel summary={summarizePerf(perfSamples, tickMs)} frames={frames?.summary()} />}
        <header ref={headerRef} className="shrink-0 pt-3">
          <SoloHud2026
            score={state.score}
            level={state.level}
            difficulty={difficultyOf(state)}
            lives={state.lives}
            slots={Math.max(peakLives.current, state.lives)}
            progressPercent={Math.floor(state.progress * 100)}
            targetPercent={75}
          />
          <EventLine2026 lines={lines} tone="solo" />
        </header>

        <div
          // Рамка шире сетки на отступ (скос вне сетки) — слот заходит в поля экрана,
          // чтобы сетка осталась ≥ 343 px на 375×667.
          className="board-slot board-slot-2026 flex min-h-0 flex-1 items-center justify-center py-1"
        >
          <BoardView
            effects={effects}
            snapshot={boardSnapshot}
            events={events}
            tick={ticks}
            timing={{ at: snap.tickAnchorAt, tickMs, running: phase === 'RUNNING', paused: phase === 'PAUSED' }}
            onGraphics={graphics.onGraphics}
            restarts={graphics.restarts}
            onFrame={frames?.record}
            className="board-fit"
            // Поле — по раскладке экрана (gameLayout); 100cqw / 100cqh — страховка до замера.
            style={{ touchAction: 'none', width: layout ? `min(${layout.boardPx}px, 100cqw, 100cqh)` : undefined }}
            {...swipe}
          >
            {phase === 'COUNTDOWN' && <Countdown2026 value={snap.countdown} />}
            {phase === 'LEVEL_CLEAR' && levelBonus?.type === 'LEVEL_COMPLETE' && (
              <LevelClear2026 level={levelBonus.level} bonus={levelBonus.bonus} onSkip={skipHold} />
            )}
          </BoardView>
        </div>

        <Controls2026 heading={heading} onSteer={(d) => controller.steer(d)} canSteer={canSteer} onPause={() => controller.pause()} layout={layout} />

        {(phase === 'PAUSED' || phase === 'WAITING') && graphics.stopped && (
          <GraphicsStopped2026
            restarting={graphics.restarting}
            onRestart={graphics.restart}
            onMenu={() => {
              abandon()
              onMenu()
            }}
          />
        )}

        {phase === 'PAUSED' && !graphics.stopped && (
          <Pause2026
            mode="solo"
            onResume={graphics.controls.resume}
            onRestart={() => {
              abandon()
              onRestart(false)
            }}
            onMenu={() => {
              abandon()
              onMenu()
            }}
          />
        )}

        {phase === 'FINISHED' && endVisible && (
          <GameOver2026
            title={`LEVEL ${state.level}`}
            reason={soloEndReason(events)}
            onPlayAgain={() => onRestart(true)}
            onMenu={onMenu}
            perfJson={perfSamples ? () => perfReport(summarizePerf(perfSamples, tickMs), settings, { selected: settings.effects, actual: effects }, frames?.summary(), frames?.motion(tickMs)) : undefined}
          >
            <div className="t26-num text-xl font-bold text-[var(--c26-gold)]" data-testid="solo-score">
              SCORE {state.score}
            </div>
            {best && (
              <div className="text-sm font-semibold tracking-[0.12em]" data-testid="solo-best">
                {best.newBest ? (
                  <span className="text-[var(--c26-magenta-soft)]">NEW BEST!</span>
                ) : (
                  <span className="text-[var(--c26-text-muted)]">BEST {best.previousBest}</span>
                )}
              </div>
            )}
          </GameOver2026>
        )}
      </div>
    </div>
  )
}

const stepDirection = (from: Pos, to: Pos): Direction =>
  to.x > from.x ? 'RIGHT' : to.x < from.x ? 'LEFT' : to.y > from.y ? 'DOWN' : 'UP'

function lifeLostAt(events: SoloMatchController['snapshot']['events']): Pos | null {
  const e = events.find((ev) => ev.type === 'LIFE_LOST')
  return e?.type === 'LIFE_LOST' ? e.at : null
}
