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
