import type { EffectsLevel } from './types'

/**
 * Предел чёткости поля, пикселей на CSS px: 2 (FULL) и 1.5 (LITE). ?res=3 поднимает предел
 * FULL до 3 — только для сравнения на телефоне, по умолчанию не включается.
 */
export function maxResolution(level: EffectsLevel, search = typeof location === 'undefined' ? '' : location.search): number {
  if (level === 'lite') return 1.5
  return new URLSearchParams(search).get('res') === '3' ? 3 : 2
}
