/** За столько после возврата на экран поле должно подняться заново, иначе — панель сбоя. */
export const RESTORE_TIMEOUT_MS = 3000
/** Пауза между попытками пересоздать рендерер (GPU после сброса может отказать не сразу). */
export const RESTORE_RETRY_MS = 500
/** Первый запуск и RESTART GRAPHICS (вместе с загрузкой чанка): дольше — сбой. */
export const RESTART_TIMEOUT_MS = 10_000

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
  /** Поле снова рисуется. */
  onRestored(): void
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
  /** Номер последней попытки: результаты прежних не важны. */
  private attempts = 0

  constructor(private readonly hooks: GraphicsGuardHooks) {}

  get status(): GuardState {
    return this.state
  }

  /** Первый запуск поля. */
  start(): void {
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
      const first = this.state === 'starting'
      this.state = 'ok'
      if (!first) this.hooks.onRestored()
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
    this.deadline = null
    this.retry = null
  }
}

/** Состояние поля для экрана: restarting — нажата RESTART GRAPHICS, панель ещё на экране. */
export type GraphicsStatus = 'ok' | 'restoring' | 'failed' | 'restarting'

/**
 * Без поля игра стоит: ни бот, ни таймер не идут вслепую. После сбоя и удачного RESTART партия
 * продолжается с того же места через отсчёт 3-2-1; если поле восстановилось само — ждёт RESUME.
 */
export function followGraphics(game: { pause(): void; resume(): void }, prev: GraphicsStatus, next: GraphicsStatus): void {
  if (next !== 'ok') game.pause()
  else if (prev === 'failed' || prev === 'restarting') game.resume()
}
