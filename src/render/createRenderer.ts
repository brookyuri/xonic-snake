import type { BoardRenderer } from './types'

/** Чанк Pixi: один промис на всё приложение (меню может начать загрузку заранее). */
let pixiChunk: Promise<typeof import('./pixi2026')> | null = null
export function preloadPixi(): Promise<typeof import('./pixi2026')> {
  pixiChunk ??= import('./pixi2026')
  // Не удалось загрузить (офлайн) — в следующий раз попробуем снова.
  pixiChunk.catch(() => (pixiChunk = null))
  return pixiChunk
}

/**
 * Для проверок: ?renderer=canvas — только Canvas-рендерер Pixi, ?renderer=fail — Pixi не
 * поднимается (проверка панели «Graphics stopped»).
 */
function rendererOverride(): string | null {
  return typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('renderer')
}

/** Рендерер поля — после загрузки чанка; ошибка — сбой графики (GraphicsGuard). */
export async function createBoardRenderer(): Promise<BoardRenderer> {
  const override = rendererOverride()
  if (override === 'fail') throw new Error('Board renderer disabled by ?renderer=fail')
  const { Pixi2026Renderer } = await preloadPixi()
  return new Pixi2026Renderer(override === 'canvas' ? ['canvas'] : override === 'webgl' ? ['webgl'] : ['webgl', 'canvas'])
}
