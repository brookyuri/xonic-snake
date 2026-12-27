import { describe, it, expect } from 'vitest'
import { CORNER, landCorners, landFills, LandState, withNeighbours } from '../land'

/** Карта земли: 1 — игрок, 2 — AI, точка — пусто. Возвращает углы клетки (x, y): NW, NE, SE, SW. */
const corners = (map: string[], x: number, y: number) => {
  const cols = map[0].length
  const kinds = Uint8Array.from(map.join('').replace(/\./g, '0'), Number)
  return landCorners(kinds, cols, map.length, x, y)
}

describe('landCorners: вид клетки по соседям', () => {
  it('a lonely cell has four outer corners', () => {
    expect(corners(['...', '.1.', '...'], 1, 1)).toEqual([CORNER.OUTER, CORNER.OUTER, CORNER.OUTER, CORNER.OUTER])
  })

  it('a cell deep inside has no contour at all', () => {
    expect(corners(['111', '111', '111'], 1, 1)).toEqual([CORNER.FULL, CORNER.FULL, CORNER.FULL, CORNER.FULL])
  })

  it('the board edge is the outer border of the land', () => {
    expect(corners(['111', '111', '111'], 0, 0)).toEqual([CORNER.OUTER, CORNER.TOP, CORNER.FULL, CORNER.SIDE])
  })

  it('a straight border has a line and no rounding', () => {
    expect(corners(['...', '111', '111'], 1, 1)).toEqual([CORNER.TOP, CORNER.TOP, CORNER.FULL, CORNER.FULL])
    expect(corners(['.11', '.11', '.11'], 1, 1)).toEqual([CORNER.SIDE, CORNER.FULL, CORNER.FULL, CORNER.SIDE])
  })

  it('all three cells around an inner corner bend the contour together', () => {
    const map = ['.1', '11']
    expect(corners(map, 1, 1)[0]).toBe(CORNER.INNER)
    expect(corners(map, 0, 1)[1]).toBe(CORNER.TOP_BEND)
    expect(corners(map, 1, 0)[3]).toBe(CORNER.SIDE_BEND)
  })

  it('cells that touch only by a corner stay separate', () => {
    expect(corners(['1.', '.1'], 0, 0)).toEqual([CORNER.OUTER, CORNER.OUTER, CORNER.OUTER, CORNER.OUTER])
  })

  it('player and AI land always have contours between them', () => {
    const map = ['1122', '1122', '1122']
    expect(corners(map, 1, 1)).toEqual([CORNER.FULL, CORNER.SIDE, CORNER.SIDE, CORNER.FULL])
    expect(corners(map, 2, 1)).toEqual([CORNER.SIDE, CORNER.FULL, CORNER.FULL, CORNER.SIDE])
  })
})

describe('landFills: чужой внутренний угол заходит в клетку', () => {
  const fills = (map: string[], x: number, y: number) =>
    landFills(Uint8Array.from(map.join('').replace(/\./g, '0'), Number), map[0].length, map.length, x, y)

  it('the cell wrapped by land finishes its rounded inner corner', () => {
    expect(fills(['11', '1.'], 1, 1)).toEqual([1, 0, 0, 0])
    expect(fills(['11', '12'], 1, 1)).toEqual([1, 0, 0, 0])
    expect(fills(['222', '2.2', '222'], 1, 1)).toEqual([2, 2, 2, 2])
  })

  it('nothing to finish without all three cells of one owner', () => {
    expect(fills(['.1', '1.'], 1, 1)).toEqual([0, 0, 0, 0])
    expect(fills(['12', '1.'], 1, 1)).toEqual([0, 0, 0, 0])
    expect(fills(['11', '11'], 1, 1)).toEqual([0, 0, 0, 0])
  })
})

describe('withNeighbours', () => {
  it('a changed cell redraws itself and its 8 neighbours, once each, inside the board', () => {
    expect([...withNeighbours([5], 4, 4)].sort((a, b) => a - b)).toEqual([0, 1, 2, 4, 5, 6, 8, 9, 10])
    expect([...withNeighbours([0], 4, 4)].sort((a, b) => a - b)).toEqual([0, 1, 4, 5])
    expect(withNeighbours([5, 6], 4, 4).size).toBe(12)
  })
})

describe('LandState: волна захвата', () => {
  const state = () => new LandState(3)

  it('without a wave cells change at once', () => {
    const s = state()
    expect(s.update(Uint8Array.of(1, 0, 2), 0)).toEqual([0, 2])
    expect([...s.shown]).toEqual([1, 0, 2])
    expect(s.update(Uint8Array.of(1, 0, 2), 0)).toEqual([])
  })

  it('a captured cell stays as it was until the wave reaches it', () => {
    const s = state()
    s.update(Uint8Array.of(1, 0, 2), 0)
    s.hold(1, 100)
    s.hold(2, 200)
    expect(s.update(Uint8Array.of(1, 1, 1), 10)).toEqual([])
    expect([...s.shown]).toEqual([1, 0, 2])
    expect(s.reveal(99)).toEqual([])
    expect(s.reveal(120)).toEqual([1])
    expect([...s.shown]).toEqual([1, 1, 2])
    expect(s.pending).toBe(true)
    expect(s.reveal(500)).toEqual([2])
    expect(s.pending).toBe(false)
  })

  it('an update in the middle of the wave does not open the cells early', () => {
    const s = state()
    s.hold(1, 100)
    s.update(Uint8Array.of(0, 1, 0), 0)
    expect(s.update(Uint8Array.of(0, 1, 0), 50)).toEqual([])
    expect(s.update(Uint8Array.of(0, 1, 0), 100)).toEqual([1])
  })

  it('a new level in the middle of the wave drops it', () => {
    const s = state()
    s.hold(1, 100)
    s.update(Uint8Array.of(0, 1, 0), 0)
    expect(s.update(Uint8Array.of(0, 0, 0), 50)).toEqual([])
    expect(s.pending).toBe(false)
    expect(s.reveal(200)).toEqual([])
  })
})
