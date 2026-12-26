import { describe, it, expect } from 'vitest'
import { AutoEffects } from '../autoEffects'

describe('AutoEffects — автоматическое снижение эффектов', () => {
  it('ticks are late: FULL becomes LITE, the chosen setting is not touched', () => {
    const auto = new AutoEffects()
    expect(auto.level('full')).toBe('full')
    expect(auto.reduce('full')).toBe(true)
    expect(auto.level('full')).toBe('lite')
  })

  it('reduces once per session and never goes back to FULL by itself', () => {
    const auto = new AutoEffects()
    auto.reduce('full')
    expect(auto.reduce('full')).toBe(false)
    expect(auto.level('full')).toBe('lite')
  })

  it('UNDO returns FULL; no more reductions in this session', () => {
    const auto = new AutoEffects()
    auto.reduce('full')
    auto.clear()
    expect(auto.level('full')).toBe('full')
    expect(auto.reduce('full')).toBe(false)
    expect(auto.level('full')).toBe('full')
  })

  it('LITE chosen by hand: nothing to reduce, and the one attempt is not spent', () => {
    const auto = new AutoEffects()
    expect(auto.reduce('lite')).toBe(false)
    expect(auto.level('lite')).toBe('lite')
    expect(auto.reduce('full')).toBe(true)
  })
})
