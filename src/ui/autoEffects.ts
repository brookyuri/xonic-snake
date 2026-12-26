import type { EffectsLevel } from '../render/types'

/**
 * Автоматическое снижение эффектов, когда тики опаздывают (VISUAL_2026.md раздел 5): один раз
 * за сессию (до перезагрузки) и без записи в настройки. Назад на FULL — только вручную.
 */
export class AutoEffects {
  private reduced = false
  private used = false

  /** Фактический уровень при выбранном в настройках selected. */
  level(selected: EffectsLevel): EffectsLevel {
    return this.reduced ? 'lite' : selected
  }

  /** Тики опаздывают. true — уровень снижен сейчас. */
  reduce(selected: EffectsLevel): boolean {
    if (this.used || selected === 'lite') return false
    this.used = this.reduced = true
    return true
  }

  /** UNDO или ручной выбор в Settings: действует выбранный уровень. */
  clear(): void {
    this.reduced = false
  }
}
