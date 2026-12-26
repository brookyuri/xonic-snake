import { describe, it, expect } from 'vitest'
// Цвета берём прямо из src/theme.css — тест следит за токенами, а не за копией значений.
import css from '../../theme.css?raw'

const token = (name: string): string => {
  const m = css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`))
  if (!m) throw new Error(`token --${name} not found`)
  return m[1]
}

/** Относительная яркость по WCAG 2.x. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('text contrast (WCAG AA ≥ 4.5:1)', () => {
  // Цвета текста — на фоне экрана и на заливке панелей (текст стоит и там, и там).
  const textTokens = ['c26-text', 'c26-text-muted', 'c26-cyan', 'c26-cyan-soft', 'c26-magenta-soft', 'c26-gold', 'c26-red', 'c26-magenta', 'c26-slogan', 'c26-logo-snake']
  const backgrounds = ['c26-bg', 'c26-panel', 'c26-panel-2']

  it.each(textTokens.flatMap((t) => backgrounds.map((b) => [t, b])))('--%s on --%s', (text, bg) => {
    expect(contrast(token(text), token(bg))).toBeGreaterThanOrEqual(4.5)
  })

  it('reports the values', () => {
    console.log(textTokens.map((n) => `${n} ${token(n)}: ${backgrounds.map((b) => contrast(token(n), token(b)).toFixed(2)).join(' / ')}`).join('\n'))
  })
})
