import { useEffect } from 'react'
import { preloadPixi } from '../render/createRenderer'
import { diagram, duelHeads, soloDiagram } from './diagram'
import type { Mode } from './settings'
import { HowTo2026, type HowToStep } from '../ui26/HowTo2026'

const duel = (rows: string[], directions: Parameters<typeof diagram>[1]) => {
  const state = diagram(rows, directions)
  return { board: state.board, heads: duelHeads(state) }
}

const DUEL_STEPS: HowToStep[] = [
  {
    text: 'Leave home. Moving outside your territory draws a trail behind you.',
    ...duel(['.....', '..1..', '..b..', '.BBB.', '.BBB.'], { P1: 'UP', P2: 'DOWN' }),
  },
  {
    text: 'Come back home to close the loop — the trail and everything inside become yours.',
    ...duel(['.bbb.', '.b.b.', '.b.1.', '.BBB.', '.BBB.'], { P1: 'DOWN', P2: 'DOWN' }),
  },
  {
    text: "Step on RED's trail to win instantly.",
    ...duel(['.....', 'rrr2.', '.1...', '.b...', '.B...'], { P1: 'UP', P2: 'RIGHT' }),
  },
  {
    text: 'Never cross your own trail — you lose.',
    ...duel(['.....', '.bbb.', '.b1b.', '.b...', '.B...'], { P1: 'LEFT', P2: 'DOWN' }),
  },
  {
    text: 'Your snake moves by itself — just steer.',
    ...duel(['.....', '.bb1.', '.b...', '.B...', '.B...'], { P1: 'RIGHT', P2: 'DOWN' }),
  },
]

const SOLO_STEPS: HowToStep[] = [
  {
    text: 'Leave the frame. Outside your land you draw a trail.',
    ...soloDiagram(['#####', '#...#', '#.1.#', '#.t.#', '#####'], 'UP', 'trail'),
  },
  {
    text: 'Get back to your land to close the loop — every area without a ball becomes yours.',
    ...soloDiagram(['#####', '#.o.#', '#tt1#', '#...#', '#####'], 'RIGHT', 'trail'),
  },
  {
    text: 'Balls bounce off your land. If one touches your trail, you lose a life.',
    ...soloDiagram(['#####', '#...#', '#.1.#', '#ot.#', '#####'], 'UP', 'trail'),
  },
  {
    text: 'Capture 75% of the field to reach the next level — with one more ball.',
    ...soloDiagram(['#####', '##o.#', '#####', '#####', '##1##'], 'RIGHT', 'land'),
  },
]

const FOOTER: Record<Mode, string> = {
  duel: 'You are BLUE. Most territory after 2 minutes wins.',
  solo: '3 lives, no time limit. Easy: fewer, slower balls. Your snake moves by itself — just steer.',
}

export function HowToScreen({ mode, onDone, doneLabel }: { mode: Mode; onDone: () => void; doneLabel: string }) {
  // Новый игрок идёт отсюда сразу в партию: поле грузим заранее. Ошибка здесь не важна —
  // игра попробует снова.
  useEffect(() => {
    preloadPixi().catch(() => {})
  }, [])
  const steps = mode === 'solo' ? SOLO_STEPS : DUEL_STEPS
  return <HowTo2026 mode={mode} steps={steps} footer={FOOTER[mode]} onDone={onDone} doneLabel={doneLabel} />
}
