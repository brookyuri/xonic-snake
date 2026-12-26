/** frame() в среднем дороже — рисуем через кадр. */
export const HALF_RATE_ON_MS = 6
/** Снова каждый кадр — только когда в среднем дешевле. */
export const HALF_RATE_OFF_MS = 4

/**
 * Защита от перегрузки (VISUAL_2026.md раздел 5 — тики важнее кадров): рисовать ли через кадр
 * (~30 FPS). Между порогами режим не меняется — у границы он не переключается туда-сюда.
 */
export function nextHalfRate(half: boolean, avgFrameMs: number): boolean {
  return half ? avgFrameMs >= HALF_RATE_OFF_MS : avgFrameMs > HALF_RATE_ON_MS
}

/** Столько после PAUSE поле ещё рисуется: эффекты (до 800 мс) доигрывают. */
export const PAUSE_DRAW_MS = 1000

/**
 * На паузе поле стоит — рисовать каждый кадр незачем. Ещё PAUSE_DRAW_MS после паузы кадры
 * идут, дальше — по одному кадру на изменение: update(), resize() или новый рендерер
 * (сами они на экран не рисуют, это делает frame()).
 */
export class PauseGate {
  private pausedAt: number | null = null
  private changed = false

  setPaused(paused: boolean, now: number): void {
    if (paused === (this.pausedAt !== null)) return
    this.pausedAt = paused ? now : null
    // Хотя бы один кадр паузы нужен всегда, даже если секунда прошла в скрытой вкладке.
    this.changed = true
  }

  /** Картинка изменилась — нужен кадр. */
  invalidate(): void {
    this.changed = true
  }

  /** Рисовать ли этот кадр. Вызывать, только если кадр при «да» правда будет нарисован. */
  shouldDraw(now: number): boolean {
    const draw = this.changed || this.pausedAt === null || now - this.pausedAt < PAUSE_DRAW_MS
    this.changed = false
    return draw
  }
}
