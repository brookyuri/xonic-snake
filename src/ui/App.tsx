import { useCallback, useState } from 'react'
import { AutoEffects } from './autoEffects'
import { GameScreen } from './GameScreen'
import { HowToScreen } from './HowToScreen'
import { Menu2026 } from '../ui26/Menu2026'
import { SoloScreen } from './SoloScreen'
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
  const [toast, setToast] = useState<ToastMessage | null>(null)
  const closeToast = useCallback(() => setToast(null), [])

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
      <Toast toast={toast} onClose={closeToast} theme="2026" />
    </>
  )

  function renderScreen() {
    if (screen === 'howto') {
      return (
        <HowToScreen
          mode={settings.mode}
          theme="2026"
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
        <SoloScreen settings={settings} effects={effects} onMenu={() => setScreen('menu')} onLateTicks={reduceEffects} />
      ) : (
        <GameScreen settings={settings} effects={effects} onMenu={() => setScreen('menu')} onLateTicks={reduceEffects} />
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
