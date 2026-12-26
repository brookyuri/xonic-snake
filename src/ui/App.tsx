import { useCallback, useState } from 'react'
import { AutoEffects } from './autoEffects'
import { GameScreen } from './GameScreen'
import { HowToScreen } from './HowToScreen'
import { Menu2026 } from '../ui26/Menu2026'
import { SoloScreen } from './SoloScreen'
import { GraphicsLostError, type Theme } from '../render/createRenderer'
import { readJSON, writeJSON } from './storage'
import { loadSettings, saveSettings, type Settings } from './settings'
import { Toast, type ToastMessage } from './Toast'

const SEEN_RULES_KEY = 'ts_seen_rules'

type Screen = 'menu' | 'howto' | 'game'

export function App() {
  // При первом запуске сразу показываем правила.
  const [screen, setScreen] = useState<Screen>(() =>
    readJSON(SEEN_RULES_KEY, false) ? 'menu' : 'howto'
  )
  const [firstVisit, setFirstVisit] = useState(() => !readJSON(SEEN_RULES_KEY, false))
  const [settings, setSettings] = useState<Settings>(loadSettings)
  // Эффекты: выбранный уровень — в настройках, автоматическое снижение — только до перезагрузки.
  const [auto] = useState(() => new AutoEffects())
  const [effects, setEffects] = useState(settings.effects)
  const changeSettings = (next: Settings) => {
    setSettings(next)
    saveSettings(next)
  }
  const chooseEffects = (level: Settings['effects']) => {
    auto.clear()
    setEffects(level)
    changeSettings({ ...settings, effects: level })
  }
  // Запасное поле 1986 — до перезагрузки, в настройки не пишется.
  const [theme, setTheme] = useState<Theme>('2026')
  const [toast, setToast] = useState<ToastMessage | null>(null)
  const closeToast = useCallback(() => setToast(null), [])

  // VISUAL_2026.md раздел 1: WebGL и Canvas не поднялись — классическое поле и тост.
  const fallbackTo1986 = useCallback((error: unknown) => {
    if (error instanceof GraphicsLostError) {
      // Потерянный WebGL-контекст не вернулся: 1986 до перезагрузки, в хранилище не пишем
      // Партия идёт дальше — поле пересоздаётся.
      console.warn('2026 graphics lost, switching to 1986 for this session')
      setTheme('1986')
      setToast({ id: Date.now(), text: 'Graphics reset — switched to Classic 1986' })
      return
    }
    console.warn('2026 graphics unavailable, switching to 1986:', error)
    setTheme('1986')
    setToast({ id: Date.now(), text: "Classic mode — your device doesn't support 2026 graphics" })
  }, [])

  // VISUAL_2026.md раздел 5: тики опаздывают — эффекты снижаются сами, прямо в партии.
  const selected = settings.effects
  const reduceEffects = useCallback(() => {
    if (!auto.reduce(selected)) return
    setEffects(auto.level(selected))
    setToast({
      id: Date.now(),
      text: 'Effects reduced for smoother play',
      action: {
        label: 'UNDO',
        onClick: () => {
          auto.clear()
          setEffects(auto.level(selected))
        },
      },
    })
  }, [auto, selected])

  return (
    <>
      {renderScreen()}
      <Toast toast={toast} onClose={closeToast} theme={theme} />
    </>
  )

  function renderScreen() {
    if (screen === 'howto') {
      return (
        <HowToScreen
          mode={settings.mode}
          theme={theme}
          doneLabel={firstVisit ? "GOT IT — LET'S PLAY" : 'BACK'}
          onDone={() => {
            writeJSON(SEEN_RULES_KEY, true)
            setScreen(firstVisit ? 'game' : 'menu')
            setFirstVisit(false)
          }}
        />
      )
    }
    if (screen === 'game') {
      return settings.mode === 'solo' ? (
        <SoloScreen settings={settings} theme={theme} effects={effects} onMenu={() => setScreen('menu')} onRendererFallback={fallbackTo1986} onLateTicks={reduceEffects} />
      ) : (
        <GameScreen settings={settings} theme={theme} effects={effects} onMenu={() => setScreen('menu')} onRendererFallback={fallbackTo1986} onLateTicks={reduceEffects} />
      )
    }
    return (
      <Menu2026
        settings={settings}
        onSettingsChange={changeSettings}
        effects={effects}
        onEffectsChange={chooseEffects}
        onPlay={() => setScreen('game')}
        onHowTo={() => setScreen('howto')}
      />
    )
  }
}
