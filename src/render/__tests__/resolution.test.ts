import { describe, it, expect } from 'vitest'
import { maxResolution } from '../resolution'

describe('maxResolution', () => {
  it('2 for FULL and 1.5 for LITE by default', () => {
    expect(maxResolution('full', '')).toBe(2)
    expect(maxResolution('full', '?perf')).toBe(2)
    expect(maxResolution('lite', '')).toBe(1.5)
  })
  it('?res=3 raises only the FULL limit; other values change nothing', () => {
    expect(maxResolution('full', '?perf&res=3')).toBe(3)
    expect(maxResolution('lite', '?res=3')).toBe(1.5)
    for (const q of ['?res=4', '?res=1', '?res=', '?res=abc']) expect(maxResolution('full', q)).toBe(2)
  })
})
