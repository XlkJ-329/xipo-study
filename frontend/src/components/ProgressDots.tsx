import { CheckCircle2, Loader2, NotebookPen, Save, AlertCircle } from 'lucide-react'

export function ProgressDots({
  total,
  current,
  grades,
  maxReached,
  onJump,
}: {
  total: number
  current: number
  grades: Record<number, 'correct' | 'wrong'>
  maxReached: number
  onJump: (index: number) => void
}) {
  if (total <= 0) return null
  const shown = Math.min(total, 40)
  return (
    <div className="hidden flex-col items-center gap-2 lg:flex">
      {Array.from({ length: shown }).map((_, index) => {
        const grade = grades[index]
        const isCurrent = index === current
        const reachable = index <= maxReached
        return (
          <button
            key={index}
            type="button"
            aria-label={`第 ${index + 1} 题`}
            disabled={!reachable}
            onClick={() => reachable && onJump(index)}
            className={`h-2.5 w-2.5 rounded-full border transition-all duration-200 ${
              isCurrent
                ? 'scale-125 border-gold bg-gold'
                : grade === 'correct'
                  ? 'border-correct-border bg-correct-border/80'
                  : grade === 'wrong'
                    ? 'border-wrong-border bg-wrong-border/80'
                    : reachable
                      ? 'border-white/20 bg-white/10 hover:border-gold/50'
                      : 'border-white/[0.06] bg-white/[0.02]'
            }`}
          />
        )
      })}
      {total > 40 ? <span className="mt-1 text-[9px] tabular-nums text-ink-500">{current + 1}</span> : null}
    </div>
  )
}

export function NoteStatus({ status }: { status: 'idle' | 'saving' | 'saved' | 'error' }) {
  if (status === 'saving') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-ink-400">
        <Loader2 size={11} className="animate-spin" /> 保存中
      </span>
    )
  }
  if (status === 'saved') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-correct-text">
        <CheckCircle2 size={11} /> 已保存
      </span>
    )
  }
  if (status === 'error') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-wrong-text">
        <AlertCircle size={11} /> 保存失败
      </span>
    )
  }
  return <span className="text-[11px] text-ink-500">未保存</span>
}

export function NoteIcon() {
  return <NotebookPen size={18} />
}

export function SaveIcon() {
  return <Save size={15} />
}
