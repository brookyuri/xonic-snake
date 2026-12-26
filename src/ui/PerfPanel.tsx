import type { FrameSummary, summarizePerf } from './perf'

/** ?perf: маленькая полупрозрачная панель поверх HUD; вторая строка — кадры рендерера. */
export function PerfPanel({ summary, frames }: { summary: ReturnType<typeof summarizePerf>; frames?: FrameSummary }) {
  const gpu = window.__tsGpu?.()
  const heap = (performance as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize
  return (
    <div
      data-testid="perf-panel"
      className="pointer-events-none absolute left-2 top-1 z-10 bg-[var(--c26-bg)] px-1.5 py-0.5 font-mono text-[10px] leading-tight text-[var(--c26-text)]"
    >
      tick {summary.avgInterval}ms · late {summary.lateTicksPct}% · p95 {summary.p95Work}ms · n {summary.ticks}
      {frames && (
        <>
          <br />
          fps {frames.fps} · frame avg {frames.frameAvg}ms · max {frames.frameMax}ms
        </>
      )}
      {(gpu || heap) && (
        <>
          <br />
          {/* Живые рендереры Pixi, текстуры поля, текстуры в GPU; куча JS (Chrome). */}
          {gpu && `pixi ${gpu.renderers} · tex ${gpu.textures} · gl ${gpu.glTextures}`}
          {heap ? ` · heap ${Math.round(heap / 1048576)}MB` : ''}
        </>
      )}
    </div>
  )
}
