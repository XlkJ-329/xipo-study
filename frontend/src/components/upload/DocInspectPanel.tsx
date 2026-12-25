import { AlertTriangle, BookOpenText, CheckCircle2, FileSearch, Loader2 } from 'lucide-react'
import type { UploadInspectResult } from '../../types'
import { parsePageRange } from './helpers'

export function DocInspectPanel({
  inspect,
  loading,
  error,
  pageRange,
  maxPagesLimit,
  onChangePageRange,
  onSelectChapter,
}: {
  inspect: UploadInspectResult | null
  loading: boolean
  error: string | null
  pageRange: string
  maxPagesLimit: number
  onChangePageRange: (next: string) => void
  onSelectChapter?: (title: string, range: string) => void
}) {
  if (loading) {
    return (
      <div className="mt-3 flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-3 text-[11.5px] text-white/70">
        <Loader2 size={14} className="animate-spin text-gold" />
        正在预检文档页数、文字层与目录结构…
      </div>
    )
  }

  if (error) {
    return (
      <div className="mt-3 flex items-start gap-2 rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-[11px] text-white/60">
        <FileSearch size={14} className="mt-0.5 shrink-0 text-gold/75" />
        <span>预检不可用（{error}），仍可直接提交，支持手动填写页码范围分批处理。</span>
      </div>
    )
  }

  if (!inspect) return null

  const primaryDoc = inspect.files.find((f) => f.kind === 'pdf' || f.total_pages > 1) ?? inspect.files[0]
  const totalPages = inspect.total_units || primaryDoc?.total_pages || 0
  const effectiveLimit = inspect.max_pages_per_task || maxPagesLimit
  const parsed = parsePageRange(pageRange, totalPages)
  const overLimit = parsed.valid && parsed.count > effectiveLimit
  const toc = primaryDoc?.toc ?? []

  return (
    <div className="mt-3 space-y-2.5 rounded-2xl border border-white/12 bg-black/30 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11.5px] text-ink-100">
          <FileSearch size={14} className="text-gold" />
          <span>文档预检</span>
          <span className="rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[10px] tabular-nums text-white/75">
            共 {totalPages} 页/项
          </span>
          {primaryDoc?.kind === 'pdf' ? (
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] ${
                primaryDoc.is_scanned_likely
                  ? 'border-amber-400/35 bg-amber-500/10 text-amber-200'
                  : 'border-correct-border/40 bg-correct-bg/30 text-correct-text'
              }`}
            >
              {primaryDoc.is_scanned_likely
                ? '扫描版 PDF · 需逐页识图'
                : `含文字层 ${Math.round((primaryDoc.sampled_text_ratio ?? 0) * 100)}% · 提取极快`}
            </span>
          ) : null}
        </div>
        <span className="text-[10px] tabular-nums text-white/50">单次上限 {effectiveLimit} 页</span>
      </div>

      {inspect.exceeds_single_task_limit || overLimit ? (
        <div className="flex items-start gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-[11px] leading-5 text-amber-100">
          <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-300" />
          <div>
            <p>
              当前待处理 <strong className="tabular-nums">{parsed.valid ? parsed.count : totalPages}</strong> 页，超过单次上限（{effectiveLimit} 页）。
              请通过下方章节目录或页码范围分批上传，避免单次耗时过长。
            </p>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-1.5 text-[11px] text-correct-text">
          <CheckCircle2 size={13} />
          <span>
            当前选中 <strong className="tabular-nums">{parsed.count}</strong> 页，在单次安全处理范围内。
          </span>
        </div>
      )}

      {inspect.warnings.length > 0 ? (
        <ul className="space-y-1 text-[10.5px] leading-4 text-white/60">
          {inspect.warnings.map((warning, idx) => (
            <li key={idx}>• {warning}</li>
          ))}
        </ul>
      ) : null}

      {totalPages > 1 ? (
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label htmlFor="upload-page-range" className="text-[11px] text-white/70">
              页码范围（选填，留空表示整份）
            </label>
            {pageRange.trim() ? (
              <button
                type="button"
                onClick={() => onChangePageRange('')}
                className="text-[10px] text-white/50 hover:text-gold"
              >
                清除范围
              </button>
            ) : null}
          </div>
          <input
            id="upload-page-range"
            value={pageRange}
            onChange={(event) => onChangePageRange(event.target.value)}
            placeholder={`如 1-${Math.min(effectiveLimit, totalPages)} 或 1-20,25-35`}
            className="input-dark !py-2 text-[12.5px]"
            aria-invalid={!parsed.valid || overLimit}
          />
          {!parsed.valid && parsed.error ? (
            <p className="mt-1 text-[10.5px] text-wrong-text">{parsed.error}</p>
          ) : null}

          {inspect.suggested_ranges.length > 0 ? (
            <div className="no-scrollbar mt-2 flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <span className="shrink-0 text-[10px] text-white/45">推荐分段：</span>
              {inspect.suggested_ranges.slice(0, 8).map((range) => {
                const active = pageRange.trim() === range
                return (
                  <button
                    key={range}
                    type="button"
                    onClick={() => onChangePageRange(range)}
                    className={`shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] tabular-nums transition-colors ${
                      active
                        ? 'border-gold/60 bg-gold/15 text-gold'
                        : 'border-white/10 bg-white/[0.04] text-white/70 hover:border-white/25'
                    }`}
                  >
                    第 {range} 页
                  </button>
                )
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      {toc.length > 0 ? (
        <div className="border-t border-white/[0.07] pt-2.5">
          <p className="mb-1.5 flex items-center gap-1.5 text-[10.5px] text-white/60">
            <BookOpenText size={12} className="text-gold/80" />
            检测到 PDF 目录（点击章节自动填入页码与章节名）
          </p>
          <div className="no-scrollbar max-h-36 space-y-1 overflow-y-auto pr-1">
            {toc.map((entry, idx) => {
              const range = `${entry.start_page}-${entry.end_page}`
              const span = Math.max(1, entry.end_page - entry.start_page + 1)
              const active = pageRange.trim() === range
              return (
                <button
                  key={`${entry.title}-${idx}`}
                  type="button"
                  onClick={() => {
                    onChangePageRange(range)
                    onSelectChapter?.(entry.title, range)
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-left text-[11px] transition-colors ${
                    active
                      ? 'border-gold/55 bg-gold/10 text-gold-soft'
                      : 'border-white/[0.07] bg-white/[0.02] text-white/75 hover:border-white/20 hover:bg-white/[0.05]'
                  }`}
                >
                  <span className="truncate">{entry.title}</span>
                  <span className="shrink-0 text-[10px] tabular-nums text-white/50">
                    P{range} · {span}页
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      ) : null}
    </div>
  )
}
