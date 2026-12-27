/** За столько после возврата на экран поле должно подняться заново, иначе — панель сбоя. */
export const RESTORE_TIMEOUT_MS = 3000
/** Пауза между попытками пересоздать рендерер (GPU после сброса может отказать не сразу). */
export const RESTORE_RETRY_MS = 500
/** Первый запуск и RESTART GRAPHICS (вместе с загрузкой чанка): дольше — сбой. */
export const RESTART_TIMEOUT_MS = 10_000

/** Первый запуск дольше этого — «Loading…»; быстрее — надпись не мелькает. */
export const LOADING_NOTE_MS = 300

export interface GraphicsGuardHooks {
  /**
   * Поднять новый рендерер и отдать ему текущий кадр; true — он реально рисует. current() —
   * нужна ли ещё эта попытка: после таймаута или новой попытки её рендерер убирают сразу.
   */
  mount(current: () => boolean): Promise<boolean>
  /** Убрать текущий рендерер (если есть). */
  teardown(): void
  /** Вкладка скрыта: пересоздавать пока бессмысленно. */
  hidden(): boolean
  /** Графика пропала: пауза и «Restoring graphics…». */
  onLost(): void
  /** Первый запуск идёт дольше LOADING_NOTE_MS: «Loading…». */
  onSlow(): void
  /** Поле рисуется: первый запуск, восстановление или RESTART. */
  onReady(): void
  /** Не поднялось: панель «Graphics stopped». */
  onGiveUp(): void
}

type GuardState = 'ok' | 'starting' | 'lost' | 'restoring' | 'restarting' | 'failed'

/**
 * Жизнь рендерера поля. Потеря WebGL-контекста (Android при сворачивании / блокировке экрана):
 * текстуры шаров и свечений, RenderTexture земли пропадают. Ничего не чиним по частям —
 * рендерер пересоздаётся целиком, когда вкладка видна. Не вышло за RESTORE_TIMEOUT_MS или не
 * поднялось при запуске — onGiveUp; дальше — только restart() (кнопка RESTART GRAPHICS).
 */
export class GraphicsGuard {
  private state: GuardState = 'ok'
  private deadline: ReturnType<typeof setTimeout> | null = null
  private retry: ReturnType<typeof setTimeout> | null = null
  private slow: ReturnType<typeof setTimeout> | null = null
  /** Номер последней попытки: результаты прежних не важны. */
  private attempts = 0

  constructor(private readonly hooks: GraphicsGuardHooks) {}

  get status(): GuardState {
    return this.state
  }

  /** Первый запуск поля. */
  start(): void {
    this.slow = setTimeout(() => this.hooks.onSlow(), LOADING_NOTE_MS)
    this.begin('starting', RESTART_TIMEOUT_MS)
  }

  /** Попробовать ещё раз после сбоя. */
  restart(): void {
    if (this.state === 'failed') this.begin('restarting', RESTART_TIMEOUT_MS)
  }

  /** Контекст потерян или проверка показала пустую отрисовку. */
  lost(): void {
    if (this.state !== 'ok') return
    this.state = 'lost'
    this.hooks.teardown()
    this.hooks.onLost()
    if (!this.hooks.hidden()) this.begin('restoring', RESTORE_TIMEOUT_MS)
  }

  /** Вкладка снова видна. */
  visible(): void {
    if (this.state === 'lost') this.begin('restoring', RESTORE_TIMEOUT_MS)
  }

  dispose(): void {
    this.state = 'failed'
    this.attempts++
    this.clearTimers()
  }

  private begin(state: GuardState, timeoutMs: number): void {
    this.state = state
    this.deadline = setTimeout(() => this.giveUp(), timeoutMs)
    this.attempt()
  }

  private attempt(): void {
    this.retry = null
    const id = ++this.attempts
    const current = () => id === this.attempts
    this.hooks.mount(current).then(
      // Первый запуск: пустая проверка кадра — ещё не сбой, сбой — только ошибка.
      (ok) => current() && this.settle(ok || this.state === 'starting'),
      (error) => {
        if (!current()) return
        console.warn('Board renderer failed to start:', error)
        this.settle(false)
      }
    )
  }

  private settle(ok: boolean): void {
    if (ok) {
      this.clearTimers()
      this.state = 'ok'
      this.hooks.onReady()
    } else if (this.state === 'restoring') {
      this.hooks.teardown()
      this.retry = setTimeout(() => this.attempt(), RESTORE_RETRY_MS)
    } else {
      this.giveUp()
    }
  }

  private giveUp(): void {
    this.attempts++
    this.clearTimers()
    this.state = 'failed'
    this.hooks.teardown()
    this.hooks.onGiveUp()
  }

  private clearTimers(): void {
    if (this.deadline) clearTimeout(this.deadline)
    if (this.retry) clearTimeout(this.retry)
    if (this.slow) clearTimeout(this.slow)
    this.deadline = null
    this.retry = null
    this.slow = null
  }
}

/** Состояние поля для экрана: loading — первый запуск; restarting — нажата RESTART GRAPHICS, панель ещё на экране. */
export type GraphicsStatus = 'loading' | 'ok' | 'restoring' | 'failed' | 'restarting'

/**
 * Без поля игра стоит: ни бот, ни таймер не идут вслепую. Первое готовое поле начинает партию
 * с отсчёта 3-2-1. После сбоя и удачного RESTART партия продолжается с того же места через
 * отсчёт; если поле восстановилось само — ждёт RESUME. На скрытой вкладке (hidden) отсчёт не
 * запускаем: он истёк бы, пока её не видно.
 */
export function followGraphics(
  game: { start(): void; pause(): void; resume(): void },
  prev: GraphicsStatus,
  next: GraphicsStatus,
  hidden = false
): void {
  if (next !== 'ok') game.pause()
  else if (!hidden) {
    game.start()
    if (prev === 'failed' || prev === 'restarting') game.resume()
  }
}
