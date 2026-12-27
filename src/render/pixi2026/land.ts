import { Container, Rectangle, RenderTexture, Sprite, Texture, type Renderer } from 'pixi.js'
import type { Pos } from '../../engine/types'
import { CORNER, CORNER_COUNT, CORNER_DIRS, landCorners, landFills, LandState, withNeighbours, type LandKind } from '../land'
import type { RenderSnapshot } from '../types'
import { landAtlas, tracked } from './textures'

const KIND: Record<string, LandKind> = { NONE: 0, P1: 1, P2: 2 }

/**
 * Земля — цельная светящаяся область. Лежит в RenderTexture, где перерисовываются только
 * изменившиеся клетки и их соседи. Клетка — 4 четверти из общего атласа (вид — landCorners).
 */
export class LandLayer {
  readonly sprite = new Sprite()
  private target: RenderTexture | null = null
  private atlas: Texture | null = null
  /** Четверти атласа: [владелец 1 | 2][вид угла × 4 + угол]. */
  private quarters: Texture[][] = []
  /** Штамп: сначала стираем клетки, потом кладём четверти. */
  private readonly stamp = new Container()
  private readonly eraseLayer = new Container()
  private readonly quarterLayer = new Container()
  /** Сколько спрайтов слоя видно: волна захвата рисует землю много раз, пул не обходим целиком. */
  private erasedShown = 0
  private quartersShown = 0
  private state = new LandState(0)
  private next = new Uint8Array(0)
  private cols = 0
  private rows = 0
  private cell = 0

  constructor() {
    this.stamp.addChild(this.eraseLayer, this.quarterLayer)
  }

  /** Новый размер поля или чёткость: текстуры заново, земля рисуется с нуля (волна обрывается). */
  layout(renderer: Renderer, size: number, cols: number, rows: number, res: number): void {
    this.cols = cols
    this.rows = rows
    this.cell = size / cols
    this.releaseTextures()
    const { texture, frame } = landAtlas(this.cell, res)
    this.atlas = texture
    this.quarters = [1, 2].map((owner) =>
      Array.from(
        { length: CORNER_COUNT * 4 },
        (_, i) => new Texture({ source: texture.source, frame: frame(owner as 1 | 2, Math.floor(i / 4), i % 4) })
      )
    )
    this.target = tracked(RenderTexture.create({ width: size, height: size, resolution: res }))
    renderer.render({ container: new Container(), target: this.target, clear: true })
    this.sprite.texture = this.target
    this.state = new LandState(cols * rows)
    this.next = new Uint8Array(cols * rows)
  }

  /** Захват: клетка меняется, только когда до неё дойдёт волна (until — по клеткам). */
  hold(cells: readonly Pos[], until: readonly number[]): void {
    cells.forEach((c, i) => this.state.hold(c.y * this.cols + c.x, until[i]))
  }

  update(renderer: Renderer, s: RenderSnapshot, now: number): void {
    const next = this.next
    for (let y = 0; y < this.rows; y++) {
      const row = s.board[y]
      for (let x = 0; x < this.cols; x++) next[y * this.cols + x] = KIND[row[x].territory] ?? 0
    }
    this.draw(renderer, this.state.update(next, now))
  }

  frame(renderer: Renderer, now: number): void {
    if (this.state.pending) this.draw(renderer, this.state.reveal(now))
  }

  private draw(renderer: Renderer, changed: readonly number[]): void {
    if (changed.length === 0) return
    const { cell, cols, rows } = this
    const half = cell / 2
    const kinds = this.state.shown
    let erased = 0
    let used = 0
    for (const i of withNeighbours(changed, cols, rows)) {
      const x = i % cols
      const y = (i - x) / cols
      const erase = this.pooled(this.eraseLayer, erased++, Texture.WHITE)
      erase.blendMode = 'erase'
      erase.position.set(x * cell, y * cell)
      erase.setSize(cell, cell)
      const put = (owner: number, kind: number, corner: number) => {
        const q = this.pooled(this.quarterLayer, used++, this.quarters[owner - 1][kind * 4 + corner])
        const [dx, dy] = CORNER_DIRS[corner]
        q.position.set(x * cell + (dx > 0 ? half : 0), y * cell + (dy > 0 ? half : 0))
      }
      landFills(kinds, cols, rows, x, y).forEach((owner, corner) => owner > 0 && put(owner, CORNER.FILL, corner))
      if (kinds[i] > 0) landCorners(kinds, cols, rows, x, y).forEach((kind, corner) => put(kinds[i], kind, corner))
    }
    this.trim(this.eraseLayer, erased, this.erasedShown)
    this.trim(this.quarterLayer, used, this.quartersShown)
    this.erasedShown = erased
    this.quartersShown = used
    renderer.render({ container: this.stamp, target: this.target!, clear: false })
  }

  /** Спрайт из пула слоя (создаётся при нехватке). */
  private pooled(layer: Container, index: number, texture: Texture): Sprite {
    let sprite = layer.children[index] as Sprite | undefined
    if (!sprite) {
      sprite = new Sprite()
      layer.addChild(sprite)
    }
    sprite.texture = texture
    sprite.visible = true
    return sprite
  }

  /** visible здесь можно: штамп — отдельная сцена, он рисуется только при смене земли. */
  private trim(layer: Container, used: number, shown: number): void {
    for (let i = used; i < shown; i++) layer.children[i].visible = false
  }

  private releaseTextures(): void {
    // Спрайты пула не должны держать уничтоженные текстуры.
    for (const layer of [this.eraseLayer, this.quarterLayer]) {
      for (const child of layer.children) (child as Sprite).texture = Texture.EMPTY
    }
    this.sprite.texture = Texture.EMPTY
    for (const set of this.quarters) for (const t of set) t.destroy(false)
    this.quarters = []
    this.atlas?.destroy(true)
    this.target?.destroy(true)
    this.atlas = this.target = null
  }

  destroy(): void {
    this.releaseTextures()
    this.stamp.destroy({ children: true })
  }
}

export type LandFrame = (owner: 1 | 2, kind: number, corner: number) => Rectangle
