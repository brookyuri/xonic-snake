/**
 * Земля поля — чистые функции без Pixi: как рисовать клетку по её соседям и какие клетки
 * уже открыла волна захвата. Земля — цельная область: контур только по её внешней границе.
 */

/** Вид клетки земли: 0 — пусто, 1 — игрок (и рамка Solo), 2 — AI. */
export type LandKind = 0 | 1 | 2

/**
 * Угол клетки (четверть). Соседи по вертикали и горизонтали решают, есть ли здесь контур;
 * сосед по диагонали — скругляется ли он внутрь. BEND — прямая граница, которая у этого
 * угла поворачивает к соседу: внутренний угол рисуют вместе три клетки вокруг него.
 */
export const CORNER = {
  FULL: 0,
  OUTER: 1,
  /** Контур сверху или снизу. */
  TOP: 2,
  /** Контур слева или справа. */
  SIDE: 3,
  INNER: 4,
  TOP_BEND: 5,
  SIDE_BEND: 6,
  /** Клетка не своя: сюда заходит скругление внутреннего угла соседней земли. */
  FILL: 7,
} as const
export const CORNER_COUNT = 8

/** Углы по порядку NW, NE, SE, SW: в какую сторону от клетки смотреть. */
export const CORNER_DIRS = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
] as const

export function landCorners(kinds: Uint8Array, cols: number, rows: number, x: number, y: number): number[] {
  const own = kinds[y * cols + x]
  const same = (cx: number, cy: number) => cx >= 0 && cy >= 0 && cx < cols && cy < rows && kinds[cy * cols + cx] === own
  return CORNER_DIRS.map(([dx, dy]) => {
    const side = same(x + dx, y)
    const top = same(x, y + dy)
    const diagonal = same(x + dx, y + dy)
    if (side && top) return diagonal ? CORNER.FULL : CORNER.INNER
    if (side) return diagonal ? CORNER.TOP_BEND : CORNER.TOP
    if (top) return diagonal ? CORNER.SIDE_BEND : CORNER.SIDE
    return CORNER.OUTER
  })
}

/**
 * Чья земля огибает угол клетки (0 — ничья): три соседа у угла — одного владельца, а сама
 * клетка — нет. Скругление внутреннего угла этой земли дорисовывается в клетке.
 */
export function landFills(kinds: Uint8Array, cols: number, rows: number, x: number, y: number): number[] {
  const at = (cx: number, cy: number) => (cx >= 0 && cy >= 0 && cx < cols && cy < rows ? kinds[cy * cols + cx] : 0)
  const own = at(x, y)
  return CORNER_DIRS.map(([dx, dy]) => {
    const owner = at(x + dx, y + dy)
    return owner !== own && at(x + dx, y) === owner && at(x, y + dy) === owner ? owner : 0
  })
}

/** Изменившиеся клетки и их соседи: у соседей мог смениться контур. */
export function withNeighbours(cells: readonly number[], cols: number, rows: number): Set<number> {
  const out = new Set<number>()
  for (const i of cells) {
    const x = i % cols
    const y = (i - x) / cols
    for (let cy = Math.max(0, y - 1); cy <= Math.min(rows - 1, y + 1); cy++) {
      for (let cx = Math.max(0, x - 1); cx <= Math.min(cols - 1, x + 1); cx++) out.add(cy * cols + cx)
    }
  }
  return out
}

/**
 * Что показано на поле. Захваченная клетка остаётся прежней, пока до неё не дошла волна
 * (hold), поэтому контур земли движется вместе с волной, а не появляется раньше неё.
 */
export class LandState {
  readonly shown: Uint8Array
  private target: Uint8Array
  /** Клетка → момент, когда её открывает волна. */
  private readonly holds = new Map<number, number>()

  constructor(size: number) {
    this.shown = new Uint8Array(size)
    this.target = new Uint8Array(size)
  }

  get pending(): boolean {
    return this.holds.size > 0
  }

  hold(index: number, until: number): void {
    this.holds.set(index, until)
  }

  /** Новая доска. Возвращает клетки, вид которых сменился сейчас. */
  update(target: Uint8Array, now: number): number[] {
    this.target = target
    const changed: number[] = []
    for (let i = 0; i < target.length; i++) {
      if (target[i] === this.shown[i]) this.holds.delete(i)
      else if (!this.holds.has(i)) this.show(i, changed)
    }
    return [...changed, ...this.reveal(now)]
  }

  /** Клетки, до которых дошла волна. */
  reveal(now: number): number[] {
    const changed: number[] = []
    for (const [i, until] of this.holds) {
      if (until > now) continue
      this.holds.delete(i)
      this.show(i, changed)
    }
    return changed
  }

  private show(i: number, changed: number[]): void {
    if (this.shown[i] === this.target[i]) return
    this.shown[i] = this.target[i]
    changed.push(i)
  }
}
