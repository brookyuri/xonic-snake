import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MatchController } from '../../game/match'
import { SoloMatchController } from '../../game/soloMatch'
import { asStepped } from '../../bot/types'
import { followGraphics, GraphicsGuard, LOADING_NOTE_MS, RESTART_TIMEOUT_MS, RESTORE_RETRY_MS, RESTORE_TIMEOUT_MS, type GraphicsGuardHooks, type GraphicsStatus } from '../graphicsGuard'

function setup(results: (boolean | 'throw')[], hidden = false) {
  const log: string[] = []
  const state = { hidden }
  const hooks: GraphicsGuardHooks = {
    mount: async () => {
      const next = results.length > 1 ? results.shift()! : results[0]
      log.push('mount')
      if (next === 'throw') throw new Error('no context')
      return next
    },
    teardown: () => log.push('teardown'),
    hidden: () => state.hidden,
    onLost: () => log.push('lost'),
    onSlow: () => log.push('slow'),
    onReady: () => log.push('ready'),
    onGiveUp: () => log.push('giveUp'),
  }
  return { guard: new GraphicsGuard(hooks), log, state }
}

describe('GraphicsGuard', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('контекст потерян на видимой вкладке: рендерер пересоздаётся сразу', async () => {
    const { guard, log } = setup([true])
    guard.lost()
    await vi.advanceTimersByTimeAsync(0)
    expect(log).toEqual(['teardown', 'lost', 'mount', 'ready'])
    expect(guard.status).toBe('ok')
    // Таймер 3 с снят: сбоя нет.
    await vi.advanceTimersByTimeAsync(RESTORE_TIMEOUT_MS * 2)
    expect(log).not.toContain('giveUp')
  })

  it('потерян в фоне: ждём возврата на вкладку, потом пересоздаём', async () => {
    const { guard, log, state } = setup([true], true)
    guard.lost()
    await vi.advanceTimersByTimeAsync(RESTORE_TIMEOUT_MS * 3)
    expect(log).toEqual(['teardown', 'lost'])
    state.hidden = false
    guard.visible()
    await vi.advanceTimersByTimeAsync(0)
    expect(log).toEqual(['teardown', 'lost', 'mount', 'ready'])
  })

  it('первые попытки рисуют пусто или падают — повторяет, пока не выйдет', async () => {
    const { guard, log } = setup(['throw', false, true])
    guard.lost()
    await vi.advanceTimersByTimeAsync(RESTORE_RETRY_MS * 2)
    expect(log.filter((e) => e === 'mount')).toHaveLength(3)
    expect(log[log.length - 1]).toBe('ready')
  })

  it('контекст не вернулся за 3 с — сбой графики, попыток больше нет', async () => {
    const { guard, log } = setup(['throw'])
    guard.lost()
    await vi.advanceTimersByTimeAsync(RESTORE_TIMEOUT_MS - 1)
    expect(log).not.toContain('giveUp')
    await vi.advanceTimersByTimeAsync(1)
    expect(log[log.length - 1]).toBe('giveUp')
    expect(guard.status).toBe('failed')
    const mounts = log.filter((e) => e === 'mount').length
    await vi.advanceTimersByTimeAsync(RESTORE_TIMEOUT_MS)
    expect(log.filter((e) => e === 'mount')).toHaveLength(mounts)
  })

  it('повторная потеря во время восстановления не запускает второй цикл', async () => {
    const { guard, log } = setup([true], true)
    guard.lost()
    guard.lost()
    expect(log).toEqual(['teardown', 'lost'])
  })
})

describe('GraphicsGuard: запуск и RESTART GRAPHICS', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('поле не поднялось при запуске (чанк, WebGL и Canvas) — сразу сбой', async () => {
    const { guard, log } = setup(['throw'])
    guard.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(log).toEqual(['mount', 'teardown', 'giveUp'])
    expect(guard.status).toBe('failed')
  })

  it('неудачная повторная попытка — снова сбой, следующая удачная — поле работает', async () => {
    const { guard, log } = setup(['throw', 'throw', false, true])
    guard.start()
    await vi.advanceTimersByTimeAsync(0)
    for (const expected of ['failed', 'failed', 'ok']) {
      guard.restart()
      expect(guard.status).toBe('restarting')
      await vi.advanceTimersByTimeAsync(0)
      expect(guard.status).toBe(expected)
    }
    expect(log.filter((e) => e === 'giveUp')).toHaveLength(3)
    expect(log[log.length - 1]).toBe('ready')
    // После успеха потеря контекста снова восстанавливается сама.
    guard.lost()
    await vi.advanceTimersByTimeAsync(0)
    expect(guard.status).toBe('ok')
  })

  it('RESTART после потери контекста, которая не восстановилась за 3 с', async () => {
    const results: (boolean | 'throw')[] = ['throw']
    const { guard, log } = setup(results)
    guard.lost()
    await vi.advanceTimersByTimeAsync(RESTORE_TIMEOUT_MS)
    expect(guard.status).toBe('failed')
    results[0] = true
    guard.restart()
    await vi.advanceTimersByTimeAsync(0)
    expect(guard.status).toBe('ok')
    expect(log[log.length - 1]).toBe('ready')
  })

  it('двойное нажатие — одна попытка; пока поле работает, RESTART ничего не делает', async () => {
    const { guard, log } = setup(['throw', true])
    guard.restart()
    expect(log).toEqual([])
    guard.start()
    await vi.advanceTimersByTimeAsync(0)
    guard.restart()
    guard.restart()
    await vi.advanceTimersByTimeAsync(0)
    expect(log.filter((e) => e === 'mount')).toHaveLength(2)
  })

  it('зависшая попытка: через таймаут — сбой, её опоздавший рендерер уже не нужен', async () => {
    const pending: { current: () => boolean; resolve: (ok: boolean) => void }[] = []
    const log: string[] = []
    const guard = new GraphicsGuard({
      mount: (current) => new Promise((resolve) => pending.push({ current, resolve })),
      teardown: () => log.push('teardown'),
      hidden: () => false,
      onLost: () => {},
      onSlow: () => {},
      onReady: () => log.push('ready'),
      onGiveUp: () => log.push('giveUp'),
    })
    guard.start()
    pending[0].resolve(false) // первый запуск: пустая проверка кадра — ещё не сбой
    await vi.advanceTimersByTimeAsync(0)
    expect(guard.status).toBe('ok')
    guard.lost()
    await vi.advanceTimersByTimeAsync(RESTORE_TIMEOUT_MS)
    guard.restart()
    expect(pending[1].current()).toBe(false)
    expect(pending[2].current()).toBe(true)
    await vi.advanceTimersByTimeAsync(RESTART_TIMEOUT_MS)
    expect(guard.status).toBe('failed')
    expect(pending[2].current()).toBe(false)
    guard.restart()
    // Старая попытка закончилась позже: новую не трогает.
    log.length = 0
    pending[2].resolve(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(guard.status).toBe('restarting')
    expect(log).toEqual([])
    pending[3].resolve(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(log).toEqual(['ready'])
  })
})

describe('GraphicsGuard: первый запуск сообщает о готовности', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  /** Поле поднимается через ms. */
  function slow(ms: number) {
    const log: string[] = []
    const guard = new GraphicsGuard({
      mount: () => new Promise((resolve) => setTimeout(() => resolve(true), ms)),
      teardown: () => {},
      hidden: () => false,
      onLost: () => log.push('lost'),
      onSlow: () => log.push('slow'),
      onReady: () => log.push('ready'),
      onGiveUp: () => log.push('giveUp'),
    })
    guard.start()
    return { guard, log }
  }

  it('быстрая загрузка: ready без надписи Loading', async () => {
    const { log } = slow(LOADING_NOTE_MS - 1)
    await vi.advanceTimersByTimeAsync(RESTART_TIMEOUT_MS * 2)
    expect(log).toEqual(['ready'])
  })

  it('дольше 300 мс: сначала Loading, потом ready', async () => {
    const { log } = slow(6000)
    await vi.advanceTimersByTimeAsync(LOADING_NOTE_MS)
    expect(log).toEqual(['slow'])
    await vi.advanceTimersByTimeAsync(6000)
    expect(log).toEqual(['slow', 'ready'])
  })

  it('дольше 10 с: сбой, опоздавшее поле игру не запускает', async () => {
    const { log } = slow(12_000)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(log).toEqual(['slow', 'giveUp'])
  })

  it('экран закрыли во время загрузки: ничего не сообщает', async () => {
    const { guard, log } = slow(6000)
    guard.dispose()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(log).toEqual([])
  })
})

describe.each(['duel', 'solo'] as const)('Партия ждёт первого готового поля: %s', (mode) => {
  function setupWaiting() {
    let t = 1000
    const common = { tickMs: 200, now: () => t, waitForBoard: true }
    const match =
      mode === 'duel'
        ? new MatchController({ ...common, maxRounds: 100, bot: asStepped((s) => s.players.P2.direction) })
        : new SoloMatchController({ ...common, seed: 1 })
    const initial = match.snapshot.state
    const run = (ms: number) => {
      for (const end = t + ms; t < end; ) {
        t += 50
        match.frame()
      }
    }
    const untouched = () => {
      expect(match.snapshot).toMatchObject({ phase: 'WAITING', ticks: 0, countdown: 0, queue: [] })
      expect(match.snapshot.state).toBe(initial)
    }
    const follow = (prev: GraphicsStatus, next: GraphicsStatus, hidden = false) => followGraphics(match, prev, next, hidden)
    return { match, run, untouched, follow }
  }

  it('до готовности ничего не идёт, затем полный отсчёт 3-2-1 и тики', () => {
    const { match, run, untouched, follow } = setupWaiting()
    run(6000)
    untouched()
    follow('loading', 'ok')
    expect(match.snapshot).toMatchObject({ phase: 'COUNTDOWN', countdown: 3, ticks: 0 })
    run(2950)
    expect(match.snapshot.phase).toBe('COUNTDOWN')
    run(250)
    expect(match.snapshot.ticks).toBe(1)
  })

  it('клавиши, свайпы, пауза и RESUME во время ожидания не запускают игру', () => {
    const { match, run, untouched } = setupWaiting()
    match.steer('LEFT')
    match.pause()
    match.resume()
    match.togglePause()
    match.togglePause()
    match.skipHold()
    run(5000)
    untouched()
  })

  it('поле готово на скрытой вкладке: отсчёт — только после возврата', () => {
    const { match, run, untouched, follow } = setupWaiting()
    match.pause() // автопауза при сворачивании
    follow('loading', 'ok', true)
    run(5000)
    untouched()
    match.start() // вкладка видна
    expect(match.snapshot).toMatchObject({ phase: 'COUNTDOWN', countdown: 3 })
  })

  it('сбой загрузки и удачный RESTART: отсчёт 3-2-1 с начала', () => {
    const { match, run, untouched, follow } = setupWaiting()
    follow('loading', 'failed')
    run(5000)
    untouched()
    follow('failed', 'restarting')
    follow('restarting', 'ok')
    expect(match.snapshot).toMatchObject({ phase: 'COUNTDOWN', countdown: 3, ticks: 0 })
  })

  it('start() не трогает идущую партию и паузу', () => {
    const { match, run, follow } = setupWaiting()
    follow('loading', 'ok')
    run(3300)
    const { ticks } = match.snapshot
    match.start()
    expect(match.snapshot).toMatchObject({ phase: 'RUNNING', ticks })
    match.pause()
    match.start()
    expect(match.snapshot.phase).toBe('PAUSED')
  })
})

describe('Игра и состояние графики', () => {
  const setupGame = () => {
    let t = 1000
    const match = new MatchController({ tickMs: 200, maxRounds: 100, bot: asStepped((s) => s.players.P2.direction), now: () => t })
    const run = (ms: number) => {
      for (const end = t + ms; t < end; ) {
        t += 50
        match.frame()
      }
    }
    return { match, run, follow: (prev: GraphicsStatus, next: GraphicsStatus) => followGraphics(match, prev, next) }
  }

  it('сбой при запуске: отсчёт, бот и таймер стоят; успех — та же партия через 3-2-1', () => {
    const { match, run, follow } = setupGame()
    run(500)
    follow('ok', 'failed')
    expect(match.snapshot.phase).toBe('PAUSED')
    const { state } = match.snapshot
    run(20_000)
    expect(match.snapshot.ticks).toBe(0)
    expect(match.snapshot.state).toBe(state)
    follow('failed', 'ok')
    expect(match.snapshot.phase).toBe('COUNTDOWN')
    expect(match.snapshot.countdown).toBe(3)
    expect(match.snapshot.state).toBe(state)
  })

  it('сбой посреди партии: продолжение с того же места', () => {
    const { match, run, follow } = setupGame()
    run(3500)
    expect(match.snapshot.ticks).toBeGreaterThan(0)
    follow('ok', 'restoring')
    const { state, ticks } = match.snapshot
    run(3000)
    follow('restoring', 'failed')
    run(5000)
    follow('failed', 'ok')
    expect(match.snapshot).toMatchObject({ phase: 'COUNTDOWN', ticks })
    expect(match.snapshot.state).toBe(state)
  })

  it('RESTART удался на скрытой вкладке посреди партии: игра ждёт RESUME', () => {
    const { match, run } = setupGame()
    run(3500)
    followGraphics(match, 'ok', 'failed')
    followGraphics(match, 'restarting', 'ok', true)
    expect(match.snapshot.phase).toBe('PAUSED')
  })

  it('само восстановилось за 3 с: игра ждёт RESUME, как раньше', () => {
    const { match, run, follow } = setupGame()
    run(3500)
    follow('ok', 'restoring')
    follow('restoring', 'ok')
    expect(match.snapshot.phase).toBe('PAUSED')
  })
})

describe('Duel: потеря графики', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('автопауза: бот не ходит, пока поле восстанавливается; дальше RESUME с отсчётом 3-2-1', async () => {
    let t = 1000
    const TICK = 280
    // RED кружит по периметру своего дома (как в match.test.ts).
    const circle = ['LEFT', 'UP', 'RIGHT', 'RIGHT', 'DOWN', 'DOWN', 'LEFT', 'LEFT'] as const
    const match = new MatchController({
      tickMs: TICK,
      maxRounds: 100,
      bot: asStepped((state) => circle[state.round % circle.length]),
      now: () => t,
      strict: true,
    })
    t += 3000
    match.frame()
    expect(match.snapshot.phase).toBe('RUNNING')
    t += TICK
    match.frame()
    expect(match.snapshot.ticks).toBe(1)

    // Как GameScreen: BoardView onGraphicsLost → controller.pause().
    let restore: (ok: boolean) => void = () => {}
    const guard = new GraphicsGuard({
      mount: () => new Promise<boolean>((resolve) => (restore = resolve)),
      teardown: () => {},
      hidden: () => false,
      onLost: () => match.pause(),
      onSlow: () => {},
      onReady: () => {},
      onGiveUp: () => {},
    })
    guard.lost()
    expect(match.snapshot.phase).toBe('PAUSED')
    const frozen = match.snapshot.state
    for (let i = 0; i < 10; i++) {
      t += TICK
      match.frame()
    }
    expect(match.snapshot.ticks).toBe(1)
    expect(match.snapshot.state).toBe(frozen)

    // Поле поднялось — игра сама не продолжается.
    restore(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(guard.status).toBe('ok')
    t += TICK * 5
    match.frame()
    expect(match.snapshot.phase).toBe('PAUSED')

    // RESUME — обычный отсчёт 3-2-1, потом тики.
    match.resume()
    expect(match.snapshot.phase).toBe('COUNTDOWN')
    expect(match.snapshot.countdown).toBe(3)
    t += 3000
    match.frame()
    expect(match.snapshot.phase).toBe('RUNNING')
    t += TICK
    match.frame()
    expect(match.snapshot.ticks).toBe(2)
  })
})
