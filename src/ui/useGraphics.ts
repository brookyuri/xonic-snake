import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { followGraphics, type GraphicsStatus } from './graphicsGuard'
import type { Steerable } from './matchHooks'

/**
 * Поле и партия (Duel и Solo): партия начинается, когда поле готово (WAITING → отсчёт). Пока поле не рисуется, игра на паузе и не продолжается ни
 * кнопкой RESUME, ни клавишей. После сбоя — панель «Graphics stopped» и RESTART GRAPHICS.
 */
export function useGraphics(controller: Steerable & { start(): void; resume(): void }) {
  const [status, setStatus] = useState<GraphicsStatus>('loading')
  const [restarts, setRestarts] = useState(0)
  const current = useRef<GraphicsStatus>('loading')

  const onGraphics = useCallback(
    (next: GraphicsStatus) => {
      const prev = current.current
      current.current = next
      setStatus(next)
      followGraphics(controller, prev, next, document.hidden)
    },
    [controller]
  )
  // Поле загрузилось, пока вкладка была скрыта: партия начинается с отсчёта после возврата.
  useEffect(() => {
    const onVisibility = () => {
      if (!document.hidden && current.current === 'ok') controller.start()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [controller])
  const restart = useCallback(() => {
    onGraphics('restarting')
    setRestarts((n) => n + 1)
  }, [onGraphics])

  /** Управление с клавиатуры и кнопка RESUME: без поля игра не продолжается. */
  const controls = useMemo(
    () => ({
      steer: controller.steer.bind(controller),
      pause: controller.pause.bind(controller),
      frame: controller.frame.bind(controller),
      togglePause: () => (current.current === 'ok' ? controller.togglePause() : controller.pause()),
      resume: () => {
        if (current.current === 'ok') controller.resume()
      },
    }),
    [controller]
  )

  return { stopped: status === 'failed' || status === 'restarting', restarting: status === 'restarting', restarts, onGraphics, restart, controls }
}
