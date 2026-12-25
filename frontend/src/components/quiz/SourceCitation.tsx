import { BookOpenText } from 'lucide-react'
import type { SourceRef } from '../../types'
import { parseSourceRef } from '../upload/helpers'

export function SourceCitation({
  sourceRef,
  compact = false,
}: {
  sourceRef?: SourceRef | string | null
  compact?: boolean
}) {
  const parsed = parseSourceRef(sourceRef)
  if (!parsed) return null

  return (
    <div
      className={`rounded-xl border border-white/10 bg-white/[0.03] ${
        compact ? 'px-3 py-2 text-[11px]' : 'px-3.5 py-2.5 text-[12px]'
      }`}
    >
      <p className="flex items-center gap-1.5 text-[10.5px] text-gold/85">
        <BookOpenText size={12} className="shrink-0" />
        <span>原文出处</span>
        {parsed.pages.length > 0 ? (
          <span className="tabular-nums text-white/60">（第 {parsed.pages.join('、')} 页）</span>
        ) : null}
      </p>
      {parsed.excerpt ? (
        <p className="mt-1 whitespace-pre-wrap leading-5 text-white/70">“{parsed.excerpt}”</p>
      ) : null}
    </div>
  )
}
