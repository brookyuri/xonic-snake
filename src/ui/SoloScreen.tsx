import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { assertSoloInvariants, difficultyOf, SOLO_BOARD_SIZE, START_LIVES, type SoloState } from '../engine/solo'
import type { Direction, PlayerId, Pos } from '../engine/types'
import { SPEEDS } from '../game/config'
import { lastQueuedDirection } from '../game/input'
import { SoloMatchController } from '../game/soloMatch'
import { SOLO_LEGEND, type Flash } from './Board'
import { BoardView } from './BoardView'
import { snapshotFromSolo } from '../render/adapters'
import type { Theme } from '../render/createRenderer'
import type { EffectsLevel, RenderSnapshot } from '../render/types'
import { DPad } from './DPad'
import { CountdownOverlay, EventLine, PauseButton, PerfPanel } from './GameChrome'
import { GameOverScreen } from './GameOverScreen'
import { PauseScreen } from './PauseScreen'
import { EventLine2026, SoloHud2026 } from '../ui26/Hud2026'
import { Controls2026 } from '../ui26/Controls2026'
import { Countdown2026, GameOver2026, GraphicsStopped2026, LevelClear2026, Pause2026 } from '../ui26/Overlays2026'
import { useGraphics } from './useGraphics'
import { MESSAGE_HOLD_MS, MessageFeed } from './messageFeed'
import { prefersReducedMotion, useAutoPause, useFrameLoop, useMatchKeys, useSwipe } from './matchHooks'
import { createFrameRecorder, createPerfRecorder, perfEnabled, perfReport, summarizePerf } from './perf'
import { LateTickMonitor } from './lateTicks'
import type { Settings } from './settings'
import { describeSoloTick, levelIntro, progressLabel, soloEndReason } from './soloText'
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
  const theme = '2026' as Theme
  const tickMs = SPEEDS[settings.speed]
  const [controller] = useState(
    () => new SoloMatchController({ tickMs, seed: randomSeed(), difficulty: settings.soloDifficulty })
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

  const [flash, setFlash] = useState<Flash | null>(null)
  const [endVisible, setEndVisible] = useState(false)
  const flashId = useRef(0)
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
  const { layout, headerRef } = useGameLayout(theme, SOLO_BOARD_SIZE)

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

    // Захваченные клетки на один тик белые (не при reduced motion).
    const captured = new Map<number, PlayerId>()
    for (const e of events) {
      if (e.type !== 'CAPTURED') continue
      match.current.captures++
      for (const c of e.cells) captured.set(c.y * SOLO_BOARD_SIZE + c.x, 'P1')
    }
    if (captured.size > 0 && !prefersReducedMotion()) {
      const id = ++flashId.current
      setFlash({ cells: captured })
      setTimeout(() => {
        if (flashId.current === id) setFlash(null)
      }, tickMs)
    }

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
      flash: flash?.cells ?? null,
      loading: phase === 'COUNTDOWN',
      highlight: hit ? [hit] : undefined,
      highlightStyle: 'frame',
      // Игра стоит — шарики в своих клетках (на Easy шаг растянут на 2 тика только в игре).
      settled: phase !== 'RUNNING',
    }
  }, [state, events, phase, flash])
  const canSteer = phase === 'RUNNING' || phase === 'COUNTDOWN'
  const heading = lastQueuedDirection(snap.queue, state.player.direction)
  const lines = feed.current.visible(performance.now())
  const levelBonus = events.find((e) => e.type === 'LEVEL_COMPLETE')

  // Тема 2026: свои HUD, строка событий и управление (VISUAL_2026.md раздел 4); 1986 — как было.
  const t26 = theme === '2026'

  return (
    <div className={t26 ? 't26-screen' : 'screen'}>
      <div className="relative mx-auto flex h-full w-full max-w-[480px] flex-col px-4">
        {perfSamples && <PerfPanel summary={summarizePerf(perfSamples, tickMs)} frames={frames?.summary()} />}
        {t26 ? (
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
        ) : (
        <header ref={headerRef} className="shrink-0 pt-3">
          <SoloHud state={state} peakLives={peakLives.current}>
            <PauseButton disabled={!canSteer} onPause={() => controller.pause()} />
          </SoloHud>
          <EventLine lines={lines} />
        </header>
        )}

        <div
          // 2026: рамка шире сетки на отступ (скос вне сетки) — слот заходит в поля экрана,
          // чтобы сетка осталась ≥ 343 px на 375×667.
          className={`board-slot flex min-h-0 flex-1 items-center justify-center py-1 ${theme === '2026' ? 'board-slot-2026' : ''}`}
        >
          <BoardView
            theme={theme}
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
            {phase === 'COUNTDOWN' && (t26 ? <Countdown2026 value={snap.countdown} /> : <CountdownOverlay value={snap.countdown} />)}
            {phase === 'LEVEL_CLEAR' && levelBonus?.type === 'LEVEL_COMPLETE' && t26 && (
              <LevelClear2026 level={levelBonus.level} bonus={levelBonus.bonus} onSkip={skipHold} />
            )}
            {phase === 'LEVEL_CLEAR' && levelBonus?.type === 'LEVEL_COMPLETE' && !t26 && (
              <button
                type="button"
                data-testid="level-clear"
                onClick={skipHold}
                className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-ts-scrim font-pixel"
              >
                <span className="text-base text-ts-text">LEVEL {levelBonus.level} CLEAR</span>
                <span className="text-xs text-ts-timer">BONUS +{levelBonus.bonus}</span>
                <span className="text-[10px] text-ts-text2">TAP TO GO ON</span>
              </button>
            )}
          </BoardView>
        </div>

        {t26 ? (
          <Controls2026 heading={heading} onSteer={(d) => controller.steer(d)} canSteer={canSteer} onPause={() => controller.pause()} layout={layout} />
        ) : (
        <div className="flex shrink-0 justify-center pb-4 pt-2" data-testid="dpad">
          <DPad heading={heading} onSteer={(d) => controller.steer(d)} disabled={!canSteer} size={layout?.padPx} />
        </div>
        )}

        {phase === 'PAUSED' && graphics.stopped && (
          <GraphicsStopped2026
            restarting={graphics.restarting}
            onRestart={graphics.restart}
            onMenu={() => {
              abandon()
              onMenu()
            }}
          />
        )}

        {phase === 'PAUSED' && !graphics.stopped && t26 && (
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

        {phase === 'PAUSED' && !t26 && (
          <PauseScreen
            legend={SOLO_LEGEND}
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

        {phase === 'FINISHED' && endVisible && t26 && (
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

        {phase === 'FINISHED' && endVisible && !t26 && (
          <GameOverScreen
            title={`LEVEL ${state.level}`}
            reason={soloEndReason(events)}
            onPlayAgain={() => onRestart(true)}
            onMenu={onMenu}
            perfJson={perfSamples ? () => perfReport(summarizePerf(perfSamples, tickMs), settings, { selected: settings.effects, actual: effects }, frames?.summary(), frames?.motion(tickMs)) : undefined}
          >
            <div className="font-pixel text-xs text-ts-timer" data-testid="solo-score">
              SCORE {state.score}
            </div>
            {best && (
              <div className="font-pixel text-[10px]" data-testid="solo-best">
                {best.newBest ? (
                  <span className="text-ts-ball">NEW BEST!</span>
                ) : (
                  <span className="text-ts-text2">BEST {best.previousBest}</span>
                )}
              </div>
            )}
          </GameOverScreen>
        )}
      </div>
    </div>
  )
}

/** HUD Solo: «LV 1» · «42%/75%» · жизни квадратиками · очки. Помещается в 288px (320 − поля). */
function SoloHud({ state, peakLives, children }: { state: SoloState; peakLives: number; children: ReactNode }) {
  const slots = Math.max(peakLives, state.lives)
  return (
    <div className="flex items-center gap-1.5 whitespace-nowrap font-pixel text-[10px]" data-testid="hud">
      {/* Сложность — мелко под LV: строка HUD не становится шире и выше (её высоту задаёт пауза). */}
      <span className="flex shrink-0 flex-col items-start gap-0.5 text-ts-text">
        <span>LV {state.level}</span>
        <span className="text-[8px] leading-none text-ts-text2" data-testid="difficulty">
          {difficultyOf(state).toUpperCase()}
        </span>
      </span>
      <span className="shrink-0 text-ts-blue" data-testid="progress">
        {progressLabel(state)}
      </span>
      <span
        className="flex flex-1 items-center justify-center gap-0.5"
        role="img"
        aria-label={`${state.lives} ${state.lives === 1 ? 'life' : 'lives'} left`}
        data-testid="lives"
      >
        {Array.from({ length: slots }, (_, i) => (
          <span key={i} className={`life ${i < state.lives ? 'life-full' : ''}`} />
        ))}
      </span>
      <span className="shrink-0 text-ts-timer" data-testid="score">
        {state.score}
      </span>
      {children}
    </div>
  )
}

const stepDirection = (from: Pos, to: Pos): Direction =>
  to.x > from.x ? 'RIGHT' : to.x < from.x ? 'LEFT' : to.y > from.y ? 'DOWN' : 'UP'

function lifeLostAt(events: SoloMatchController['snapshot']['events']): Pos | null {
  const e = events.find((ev) => ev.type === 'LIFE_LOST')
  return e?.type === 'LIFE_LOST' ? e.at : null
}
