/** Нарисованный кадр поля: когда и в каком положении. */
export interface MotionSample {
  /** Время кадра (timestamp из requestAnimationFrame), мс. */
  at: number
  /** Сыграно тиков в нарисованном снимке. */
  tick: number
  /** Доля тика, с которой нарисован кадр. */
  alpha: number
  /** Идёт игра (RUNNING), и положение считается по alpha. */
  running: boolean
}

export interface MotionSummary {
  /** Рывков в секунду: шаг за кадр меньше 0.7 или больше 1.3 от нормы. */
  unevenPerSec: number
  /** Самый большой шаг за кадр относительно нормы. */
  maxRatio: number
  /** Кадров в секунду, пришедших позже 1.5 медианного интервала. */
  longGapsPerSec: number
}

export const UNEVEN_MIN = 0.7
export const UNEVEN_MAX = 1.3
export const LONG_GAP_FACTOR = 1.5

const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits

/**
 * Равномерность движения (?perf). Для соседних кадров игры:
 * ratio = (изменение (tick + alpha)) / (dt / tickMs); 1 — положение сдвинулось ровно на
 * прошедшее время. Не считаются кадры, пока после отсчёта не было тика (змея стоит), и пары
 * через перерыв (пауза, потеря жизни, экран уровня). Нечего считать — null.
 */
export function summarizeMotion(samples: readonly MotionSample[], tickMs: number): MotionSummary | null {
  const gaps: number[] = []
  let total = 0
  let uneven = 0
  let maxRatio = 0
  /** Тик, на котором игра стояла: до следующего тика движения нет. */
  let stoodAt = 0
  let prev: MotionSample | null = null
  for (const s of samples) {
    if (!s.running) stoodAt = s.tick
    if (!s.running || s.tick === stoodAt) {
      prev = null
      continue
    }
    const dt: number = prev ? s.at - prev.at : 0
    if (prev && dt > 0) {
      const ratio = ((s.tick + s.alpha - prev.tick - prev.alpha) * tickMs) / dt
      if (ratio < UNEVEN_MIN || ratio > UNEVEN_MAX) uneven++
      maxRatio = Math.max(maxRatio, ratio)
      gaps.push(dt)
      total += dt
    }
    prev = s
  }
  if (gaps.length === 0) return null
  const median = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)]
  const long = gaps.filter((dt) => dt > median * LONG_GAP_FACTOR).length
  return {
    unevenPerSec: round((uneven * 1000) / total, 1),
    maxRatio: round(maxRatio, 2),
    longGapsPerSec: round((long * 1000) / total, 1),
  }
}
