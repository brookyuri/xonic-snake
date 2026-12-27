import type { PlayerId } from '../../engine/types'

/** Токены темы 2026 для поля (VISUAL_2026.md раздел 2). */
export const C = {
  bg: '#050814',
  boardInner: '#0c1836',
  boardOuter: '#060b1c',
  grid: 'rgba(70,130,255,0.13)',
  cyan: 0x22e5ff,
  magenta: 0xff3df0,
  white: 0xffffff,
}

/** Земля: общая заливка, яркий контур по внешней границе и свечение от него внутрь (один штрих). */
export interface LandStyle {
  fill: string
  stroke: string
  grid: string
  glow: string
}

export const LAND: Record<'P1' | 'P2', LandStyle> = {
  P1: { fill: 'rgba(30,130,255,0.22)', stroke: 'rgba(130,242,255,0.95)', grid: 'rgba(120,200,255,0.13)', glow: 'rgba(34,229,255,0.045)' },
  P2: { fill: 'rgba(230,30,80,0.22)', stroke: 'rgba(255,120,146,0.95)', grid: 'rgba(255,140,170,0.13)', glow: 'rgba(255,51,85,0.05)' },
}

/** Змея игрока (синяя) и AI (красная). */
export interface SnakePalette {
  glow: number
  outline: number
  body: number
  deep: number
  ring: number
  sheen: number
  /** Вертикальный градиент головы сверху вниз. */
  head: [string, string, string]
  eye: number
  pupil: number
  tongue: number
  /** Свечение при угрозе следу. */
  danger: number
}

export const SNAKE: Record<PlayerId, SnakePalette> = {
  P1: {
    glow: 0x22e5ff,
    outline: 0x062a55,
    body: 0x1fb6ff,
    deep: 0x0b3f8f,
    ring: 0xff3df0,
    sheen: 0xd6fbff,
    head: ['#b8f8ff', '#1fb6ff', '#0b3f8f'],
    eye: 0xfff6a8,
    pupil: 0x041022,
    tongue: 0xff3df0,
    danger: 0xff3355,
  },
  P2: {
    glow: 0xff3355,
    outline: 0x4a0616,
    body: 0xff3355,
    deep: 0x7a0a22,
    ring: 0xffb020,
    sheen: 0xffd0d8,
    head: ['#ffc6d0', '#ff3355', '#6e0a20'],
    eye: 0xfff3a0,
    pupil: 0x1a0208,
    tongue: 0xffb020,
    danger: 0xffd23f,
  },
}
