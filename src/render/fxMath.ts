/** Сила эффектов поля — чистые функции без Pixi. */

/** Сила захвата 0..1: 60 клеток и больше — полная. Корень: 5, 20 и 60 клеток заметно разные. */
export const capturePower = (cells: number): number => Math.min(1, Math.sqrt(cells / 60))

/** Искр на захват: FULL — от числа клеток, LITE — вдвое меньше прежних 12–20. */
export function captureSparks(cells: number, lite: boolean): number {
  return lite ? Math.ceil((12 + Math.min(8, Math.floor(cells / 4))) / 2) : Math.min(64, 8 + cells)
}

/** Размер «+N», px. */
export const plusSize = (cells: number): number => Math.round(18 + 16 * capturePower(cells) ** 1.5)

/** Тряска: только от SHAKE_FROM клеток, до 3 px, затухает за SHAKE_MS. */
export const SHAKE_FROM = 12
export const SHAKE_MS = 200
export const shakeAmplitude = (cells: number): number =>
  cells < SHAKE_FROM ? 0 : Math.min(3, 1.2 + (1.8 * (cells - SHAKE_FROM)) / (60 - SHAKE_FROM))

export interface Shake {
  x: number
  y: number
  /** Увеличение содержимого вокруг центра поля: сдвиг не открывает его края. */
  scale: number
}

const STILL: Shake = { x: 0, y: 0, scale: 1 }

export function shakeAt(t: number, amplitude: number, size: number): Shake {
  if (t < 0 || t >= SHAKE_MS || amplitude <= 0) return STILL
  const reach = amplitude * (1 - t / SHAKE_MS) ** 2
  return { x: reach * Math.sin(t * 0.13), y: reach * Math.cos(t * 0.17), scale: 1 + (2 * reach) / size }
}

/** Удар: частицы первые SLOW_MS летят замедленно. Замедляются только они — не игра и не паузы. */
export const SLOW_MS = 350
const SLOW_RATE = 0.3

/** Сколько времени прошло для частицы через t мс после вылета. */
export const slowTime = (t: number): number => (t <= 0 ? t : t < SLOW_MS ? t * SLOW_RATE : t - SLOW_MS * (1 - SLOW_RATE))
