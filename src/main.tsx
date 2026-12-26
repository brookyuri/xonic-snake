import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './ui/App'
// Шрифты (VISUAL_2026.md раздел 2): только latin, font-display: swap (так в @fontsource).
// Файлы шрифтов грузятся браузером, только когда их текст появляется на экране.
import '@fontsource/audiowide/latin-400.css'
import '@fontsource/chakra-petch/latin-400.css'
import '@fontsource/chakra-petch/latin-600.css'
import '@fontsource/chakra-petch/latin-700.css'
import './index.css'
import { startViewportTracking } from './ui/viewport'

// Видимая высота (--app-h) — до первого рендера: экраны сразу встают в видимую область.
startViewportTracking()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
