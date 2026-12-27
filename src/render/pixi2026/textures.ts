import { CanvasSource, Rectangle, Texture, type TextureSource } from 'pixi.js'
import { CORNER, CORNER_COUNT, CORNER_DIRS } from '../land'
import type { LandFrame } from './land'
import { C, LAND, type LandStyle } from './palette'

/**
 * Текстуры поля 2026 рисуются один раз (на старте и при смене размера) обычным Canvas2D
 * и дальше живут как спрайты: свечение и градиенты не пересчитываются на кадре.
 */

/** ?perf: сколько созданных полем текстур (Canvas2D и RenderTexture) ещё не уничтожено. */
let liveTextures = 0
export const liveTextureCount = (): number => liveTextures

/** Учесть текстуру в liveTextureCount до её destroy(). */
export function tracked<T extends Texture>(texture: T): T {
  liveTextures++
  texture.source.once('destroy', (_: TextureSource) => liveTextures--)
  return texture
}

function canvasTexture(width: number, height: number, res: number, draw: (ctx: CanvasRenderingContext2D) => void): Texture {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.ceil(width * res))
  canvas.height = Math.max(1, Math.ceil(height * res))
  const ctx = canvas.getContext('2d')!
  ctx.scale(res, res)
  draw(ctx)
  return tracked(new Texture({ source: new CanvasSource({ resource: canvas, resolution: res }) }))
}

/** Фон поля: радиальный градиент (центр 50% 40%); grid — сразу с сеткой (LITE: один слой). */
export function boardTexture(size: number, cols: number, rows: number, res: number, grid: boolean): Texture {
  return canvasTexture(size, size, res, (ctx) => {
    const g = ctx.createRadialGradient(size * 0.5, size * 0.4, 0, size * 0.5, size * 0.4, size * 0.75)
    g.addColorStop(0, C.boardInner)
    g.addColorStop(1, C.boardOuter)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, size, size)
    if (grid) drawGrid(ctx, size, cols, rows)
  })
}

/** Только сетка: в FULL она лежит над звёздами. */
export function gridTexture(size: number, cols: number, rows: number, res: number): Texture {
  return canvasTexture(size, size, res, (ctx) => drawGrid(ctx, size, cols, rows))
}

/** Тонкая сетка 0.5px. */
function drawGrid(ctx: CanvasRenderingContext2D, size: number, cols: number, rows: number): void {
  ctx.strokeStyle = C.grid
  ctx.lineWidth = 0.5
  ctx.beginPath()
  for (let x = 1; x < cols; x++) {
    const px = (x * size) / cols
    ctx.moveTo(px, 0)
    ctx.lineTo(px, size)
  }
  for (let y = 1; y < rows; y++) {
    const py = (y * size) / rows
    ctx.moveTo(0, py)
    ctx.lineTo(size, py)
  }
  ctx.stroke()
}

/** Земля в долях клетки: отступ контура от края, скругление наружу и внутрь. */
const LAND_INSET = 0.06
const LAND_ROUND = 0.34
const LAND_FILLET = 0.3
/** Поле вокруг четверти в атласе, px: сглаживание не должно брать соседнюю четверть. */
const LAND_PAD = 3
const GLOW_STEPS = 10

/**
 * Атлас земли: все виды угла клетки (landCorners) × 4 угла × 2 владельца. Одна четверть —
 * общая заливка, свечение внутрь и яркий контур по границе области.
 */
export function landAtlas(cell: number, res: number): { texture: Texture; frame: LandFrame } {
  const q = cell / 2
  const step = Math.ceil(q) + LAND_PAD * 2
  const at = (owner: 1 | 2, kind: number, corner: number) => ({
    x: kind * step + LAND_PAD,
    y: ((owner - 1) * 4 + corner) * step + LAND_PAD,
  })
  const texture = canvasTexture(step * CORNER_COUNT, step * 8, res, (ctx) => {
    for (const owner of [1, 2] as const) {
      const style = owner === 1 ? LAND.P1 : LAND.P2
      for (let kind = 0; kind < CORNER_COUNT; kind++) {
        CORNER_DIRS.forEach(([dx, dy], corner) => {
          const { x, y } = at(owner, kind, corner)
          ctx.save()
          ctx.beginPath()
          ctx.rect(x - LAND_PAD, y - LAND_PAD, q + LAND_PAD * 2, q + LAND_PAD * 2)
          ctx.clip()
          // Угол клетки — в (0, 0), оси — внутрь клетки: четыре угла — отражения одного рисунка.
          ctx.translate(dx > 0 ? x + q : x, dy > 0 ? y + q : y)
          ctx.scale(-dx, -dy)
          landQuarter(ctx, kind, cell, style)
          ctx.restore()
        })
      }
    }
  })
  return {
    texture,
    frame: (owner, kind, corner) => {
      const { x, y } = at(owner, kind, corner)
      return new Rectangle(x, y, q, q)
    },
  }
}

function landQuarter(ctx: CanvasRenderingContext2D, kind: number, cell: number, style: LandStyle): void {
  const far = cell
  const i = Math.max(1, cell * LAND_INSET)
  const r = cell * LAND_ROUND
  const f = cell * LAND_FILLET
  /** Контур в этой четверти; area — продолжить его до замкнутой области земли. */
  const border = (area: boolean) => {
    ctx.beginPath()
    if (kind === CORNER.OUTER) {
      ctx.moveTo(i, far)
      ctx.arcTo(i, i, far, i, r)
      ctx.lineTo(far, i)
      if (area) ctx.lineTo(far, far)
    } else if (kind === CORNER.TOP || kind === CORNER.TOP_BEND) {
      if (kind === CORNER.TOP) ctx.moveTo(-far, i)
      else {
        ctx.moveTo(-i, -far)
        ctx.arcTo(-i, i, far, i, f)
      }
      ctx.lineTo(far, i)
      if (area) for (const [x, y] of [[far, far], [-far, far], [-far, -far]]) ctx.lineTo(x, kind === CORNER.TOP ? Math.max(y, i) : y)
    } else if (kind === CORNER.SIDE || kind === CORNER.SIDE_BEND) {
      if (kind === CORNER.SIDE) ctx.moveTo(i, -far)
      else {
        ctx.moveTo(-far, -i)
        ctx.arcTo(i, -i, i, far, f)
      }
      ctx.lineTo(i, far)
      if (area) for (const [x, y] of [[far, far], [far, -far], [-far, -far]]) ctx.lineTo(kind === CORNER.SIDE ? Math.max(x, i) : x, y)
    } else if (kind === CORNER.INNER) {
      ctx.moveTo(-far, i)
      ctx.arcTo(i, i, i, -far, f)
      ctx.lineTo(i, -far)
      if (area) for (const [x, y] of [[far, -far], [far, far], [-far, far]]) ctx.lineTo(x, y)
    } else if (kind === CORNER.FILL) {
      ctx.moveTo(-i, far)
      ctx.arcTo(-i, -i, far, -i, f)
      ctx.lineTo(far, -i)
      if (area) for (const [x, y] of [[far, -far], [-far, -far], [-far, far]]) ctx.lineTo(x, y)
    } else if (area) ctx.rect(-far, -far, far * 2, far * 2)
  }
  border(true)
  ctx.fillStyle = style.fill
  ctx.fill()
  // Сетка внутри земли — только чтобы можно было считать клетки.
  ctx.strokeStyle = style.grid
  ctx.lineWidth = 0.5
  ctx.beginPath()
  if (kind === CORNER.FULL || kind === CORNER.SIDE || kind === CORNER.SIDE_BEND) {
    ctx.moveTo(kind === CORNER.FULL ? -far : i, 0)
    ctx.lineTo(far, 0)
  }
  if (kind === CORNER.FULL || kind === CORNER.TOP || kind === CORNER.TOP_BEND) {
    ctx.moveTo(0, kind === CORNER.FULL ? -far : i)
    ctx.lineTo(0, far)
  }
  ctx.stroke()
  if (kind === CORNER.FULL) return
  // Свечение внутрь: широкие полупрозрачные штрихи, обрезанные по земле. Не шире четверти —
  // иначе у соседней четверти оно оборвалось бы.
  ctx.save()
  border(true)
  ctx.clip()
  border(false)
  ctx.strokeStyle = style.glow
  for (let k = 1; k <= GLOW_STEPS; k++) {
    ctx.lineWidth = (cell * 0.8 * k) / GLOW_STEPS
    ctx.stroke()
  }
  ctx.restore()
  border(false)
  ctx.strokeStyle = style.stroke
  ctx.lineWidth = Math.max(1.25, cell * 0.075)
  ctx.stroke()
}

/** Шарик: сфера диаметром cell − 2, блик в точке (35%, 35%). */
export function ballTexture(cell: number, res: number): Texture {
  const d = Math.max(4, cell - 2)
  return canvasTexture(d, d, res, (ctx) => {
    const g = ctx.createRadialGradient(d * 0.35, d * 0.35, 0, d / 2, d / 2, d / 2)
    g.addColorStop(0, '#ffffff')
    g.addColorStop(0.24, '#ff9cf8')
    g.addColorStop(0.58, '#ff3df0')
    g.addColorStop(1, '#6a0f73')
    ctx.beginPath()
    ctx.arc(d / 2, d / 2, d / 2, 0, Math.PI * 2)
    ctx.fillStyle = g
    ctx.fill()
  })
}

/** Свечение шарика: два круга magenta побольше (α 0.35 и 0.15) с мягким краем. */
export function ballGlowTexture(cell: number, res: number): Texture {
  const outer = cell * 0.95
  const inner = cell * 0.68
  const size = outer * 2
  return canvasTexture(size, size, res, (ctx) => {
    const c = size / 2
    for (const [r, a] of [
      [outer, 0.15],
      [inner, 0.35],
    ] as const) {
      const g = ctx.createRadialGradient(c, c, r * 0.55, c, c, r)
      g.addColorStop(0, `rgba(255,61,240,${a})`)
      g.addColorStop(1, 'rgba(255,61,240,0)')
      ctx.beginPath()
      ctx.arc(c, c, r, 0, Math.PI * 2)
      ctx.fillStyle = g
      ctx.fill()
    }
  })
}

/** Мягкое пятно света, белое (цвет — tint). Общее для вспышек и свечения. */
export function glowTexture(res: number): Texture {
  const size = 64
  return canvasTexture(size, size, res, (ctx) => {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
    for (const [at, a] of [
      [0, 1],
      [0.2, 0.7],
      [0.5, 0.24],
      [0.8, 0.05],
      [1, 0],
    ]) g.addColorStop(at, `rgba(255,255,255,${a})`)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, size, size)
  })
}

/** Искра: вытянутый огонёк, ярче к голове (правый конец). */
export function sparkTexture(res: number): Texture {
  return canvasTexture(32, 8, res, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 32, 0)
    g.addColorStop(0, 'rgba(255,255,255,0)')
    g.addColorStop(0.75, 'rgba(255,255,255,0.9)')
    g.addColorStop(1, 'rgba(255,255,255,1)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.moveTo(0, 4)
    ctx.quadraticCurveTo(24, 0, 29, 1)
    ctx.arc(29, 4, 3, -Math.PI / 2, Math.PI / 2)
    ctx.quadraticCurveTo(24, 8, 0, 4)
    ctx.fill()
  })
}

/** Кольцо света: яркая линия у края и мягкое свечение внутрь. */
export function ringTexture(res: number): Texture {
  const size = 256
  return canvasTexture(size, size, res, (ctx) => {
    const c = size / 2
    const g = ctx.createRadialGradient(c, c, 0, c, c, c)
    for (const [at, a] of [
      [0.6, 0],
      [0.84, 0.22],
      [0.91, 0.55],
      [0.94, 1],
      [0.965, 0.6],
      [1, 0],
    ]) g.addColorStop(at, `rgba(255,255,255,${a})`)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, size, size)
  })
}

/** Частицы: белый квадрат и белый треугольник (цвет — tint спрайта). */
export function particleTextures(res: number): Texture[] {
  const size = 8
  return [
    canvasTexture(size, size, res, (ctx) => {
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, size, size)
    }),
    canvasTexture(size, size, res, (ctx) => {
      ctx.fillStyle = '#fff'
      ctx.beginPath()
      ctx.moveTo(size / 2, 0)
      ctx.lineTo(size, size)
      ctx.lineTo(0, size)
      ctx.closePath()
      ctx.fill()
    }),
  ]
}
