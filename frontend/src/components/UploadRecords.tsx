import { AlertTriangle, ArrowLeft, ChevronRight, Inbox, RefreshCw, StopCircle } from 'lucide-react'
import { MODE_META, type UploadRecord, type UploadTask } from '../types'
import { formatCountdown, STAGE_LABEL, STATUS_LABEL } from './upload/helpers'
import { Spinner } from './ui'

function summary(record: UploadRecord): string {
  const parts = Object.entries(record.counts)
    .map(([type, count]) => `${MODE_META[type as keyof typeof MODE_META]?.short ?? type} ${count}`)
    .join(' · ')
  return parts || `${record.total} 题`
}

function when(iso: string): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, '0')}:${String(
    date.getMinutes(),
  ).padStart(2, '0')}`
}

export function UploadRecords({
  pending,
  done,
  loading,
  task,
  progressPercent,
  remainingSeconds,
  cancelling,
  retrying,
  onBack,
  onOpen,
  onCancelTask,
  onRetryFailed,
}: {
  pending: UploadRecord[]
  done: UploadRecord[]
  loading: boolean
  task: UploadTask | null
  progressPercent: number
  remainingSeconds: number
  cancelling?: boolean
  retrying?: boolean
  onBack: () => void
  onOpen: (taskId: string) => void
  onCancelTask?: (taskId: string) => void
  onRetryFailed?: (taskId: string) => void
}) {
  const running =
    task?.status === 'queued' || task?.status === 'extracting' || task?.status === 'processing'
  const pendingRows = task ? pending.filter((record) => record.task_id !== task.task_id) : pending
  const effectivePct =
    typeof task?.progress_pct === 'number' && task.progress_pct > 0
      ? Math.min(100, Math.round(task.progress_pct))
      : progressPercent
  const stageText = task?.stage ? STAGE_LABEL[task.stage] : null
  const failedUnits = task?.failed_units ?? []
  const warnings = task?.warnings ?? []

  return (
    <div className="mx-auto flex h-[100dvh] w-full max-w-3xl flex-col overflow-hidden px-4 pb-[calc(84px+env(safe-area-inset-bottom))] pt-4 sm:px-6">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="返回上传页"
          className="flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.04] px-3 py-2 text-[11.5px] text-white/70 transition-colors hover:text-gold"
        >
          <ArrowLeft size={14} />
          上传
        </button>
        <p className="text-[13px] text-ink-100">上传记录与任务进度</p>
      </div>

      {loading ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner className="h-5 w-5" />
        </div>
      ) : (
        <div className="no-scrollbar mt-3 flex-1 space-y-3 overflow-y-auto pb-2">
          {task ? (
            <section className="rounded-2xl border border-white/12 bg-[#121316]/75 px-4 py-3.5 backdrop-blur-md">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] ${
                      task.status === 'failed'
                        ? 'border-wrong-border/50 bg-wrong-bg/40 text-wrong-text'
                        : task.status === 'cancelled'
                          ? 'border-white/15 bg-white/[0.06] text-white/60'
                          : task.status === 'review_ready' || task.status === 'completed'
                            ? 'border-[#2F7D5F] bg-[#153A2D] text-[#57D3A3]'
                            : 'border-gold/30 bg-gold/[0.08] text-gold'
                    }`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-current" />
                    {STATUS_LABEL[task.status] ?? task.status}
                  </span>
                  {task.task_mode ? (
                    <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-white/65">
                      {task.task_mode === 'generate' ? '教材出题' : '习题提取'}
                    </span>
                  ) : null}
                  {task.page_range ? (
                    <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] tabular-nums text-white/60">
                      P{task.page_range}
                    </span>
                  ) : null}
                </div>
                <span className="text-[10px] tabular-nums text-white/45">
                  任务 {task.task_id.slice(0, 6).toUpperCase()}
                </span>
              </div>

              <div className="mt-2.5 flex items-center justify-between gap-2">
                <p className="min-w-0 truncate text-[13px] text-ink-100">
                  {task.status === 'failed'
                    ? task.error_message || '处理失败'
                    : task.status === 'cancelled'
                      ? '任务已手动取消'
                      : stageText || (running ? `处理中 ${task.processed_images}/${task.total_images}` : '已完成')}
                </p>
                {running ? (
                  <span className="shrink-0 text-[11.5px] tabular-nums text-gold">{effectivePct}%</span>
                ) : null}
              </div>

              {running ? (
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-gold-dim via-gold to-gold-soft transition-[width] duration-300"
                    style={{ width: `${effectivePct}%` }}
                  />
                </div>
              ) : null}

              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-white/55">
                <span className="tabular-nums">
                  页进度 {task.processed_images}/{task.total_images}
                  {task.chunk_total && task.chunk_total > 0
                    ? ` · 分块 ${task.chunk_done ?? 0}/${task.chunk_total}`
                    : ''}
                </span>
                <span className="tabular-nums">
                  {running
                    ? `预计剩余 ${formatCountdown(remainingSeconds)}`
                    : task.token_usage
                      ? `${Math.round(
                          (task.token_usage.prompt_tokens + task.token_usage.completion_tokens) / 1000,
                        )}k tokens · ≈¥${task.token_usage.estimated_cost_cny.toFixed(2)}`
                      : ''}
                </span>
              </div>

              {failedUnits.length > 0 ? (
                <div className="mt-2.5 rounded-xl border border-amber-400/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-100">
                  <p className="flex items-center gap-1.5 font-medium">
                    <AlertTriangle size={13} className="text-amber-300" />
                    有 {failedUnits.length} 处局部失败（其余页面已保留）
                  </p>
                  <ul className="mt-1 space-y-0.5 text-[10.5px] text-amber-100/80">
                    {failedUnits.slice(0, 4).map((unit, idx) => (
                      <li key={idx}>
                        • {unit.unit}（{unit.stage}）：{unit.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {warnings.length > 0 && failedUnits.length === 0 ? (
                <div className="mt-2 space-y-0.5 text-[10.5px] text-white/60">
                  {warnings.slice(0, 2).map((w, idx) => (
                    <p key={idx}>• {w}</p>
                  ))}
                </div>
              ) : null}

              <div className="mt-3 flex flex-wrap gap-2">
                {running && onCancelTask ? (
                  <button
                    type="button"
                    disabled={cancelling}
                    onClick={() => onCancelTask(task.task_id)}
                    className="btn-ghost flex-1 !py-2 text-[11.5px] text-wrong-text hover:border-wrong-border/50"
                  >
                    <StopCircle size={13} />
                    {cancelling ? '取消中…' : '取消任务'}
                  </button>
                ) : null}

                {!running && (failedUnits.length > 0 || task.status === 'failed') && onRetryFailed ? (
                  <button
                    type="button"
                    disabled={retrying}
                    onClick={() => onRetryFailed(task.task_id)}
                    className="btn-ghost flex-1 !py-2 text-[11.5px]"
                  >
                    <RefreshCw size={13} className={retrying ? 'animate-spin' : ''} />
                    {retrying ? '重试中…' : '仅重试失败页'}
                  </button>
                ) : null}

                {task.status === 'review_ready' ? (
                  <button
                    type="button"
                    onClick={() => onOpen(task.task_id)}
                    className="btn-primary flex-1 !py-2 text-[11.5px]"
                  >
                    去校对入库
                    {task.flagged_count && task.flagged_count > 0 ? (
                      <span className="rounded-full bg-[#17140A]/20 px-1.5 py-0.5 text-[10px]">
                        {task.flagged_count} 题存疑
                      </span>
                    ) : null}
                  </button>
                ) : null}
              </div>
            </section>
          ) : null}

          {task?.status === 'review_ready' && pendingRows.length === 0 ? null : (
            <section>
              <p className="mb-1.5 flex items-center gap-1.5 text-[10.5px] tracking-[0.12em] text-white/45">
                待审核
                {pendingRows.length > 0 ? (
                  <span className="rounded-full bg-correct-bg/50 px-1.5 text-[9.5px] text-correct-text">
                    {pendingRows.length}
                  </span>
                ) : null}
              </p>
              {pendingRows.length === 0 ? (
                <p className="rounded-2xl border border-white/10 bg-white/[0.02] px-3 py-4 text-center text-[11px] text-white/40">
                  没有待审核的记录
                </p>
              ) : (
                <div className="space-y-1.5">
                  {pendingRows.map((record) => (
                    <button
                      key={record.task_id}
                      type="button"
                      onClick={() => onOpen(record.task_id)}
                      className="flex w-full items-center gap-3 rounded-2xl border border-correct-border/30 bg-correct-bg/15 px-3.5 py-3 text-left transition-colors hover:bg-correct-bg/25"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-correct-bg/40 text-correct-text">
                        <Inbox size={15} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-[12.5px] text-ink-100">
                            {record.book_title || '未命名资料书'}
                          </span>
                          {record.flagged_count && record.flagged_count > 0 ? (
                            <span className="shrink-0 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[9.5px] text-amber-200">
                              {record.flagged_count} 存疑
                            </span>
                          ) : null}
                        </span>
                        <span className="mt-0.5 block truncate text-[10px] text-white/50">
                          {summary(record)} · {when(record.created_at)}
                        </span>
                      </span>
                      <ChevronRight size={14} className="shrink-0 text-white/35" />
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}

          <section>
            <p className="mb-1.5 text-[10.5px] tracking-[0.12em] text-white/45">已入库</p>
            {done.length === 0 ? (
              <p className="rounded-2xl border border-white/10 bg-white/[0.02] px-3 py-4 text-center text-[11px] text-white/40">
                还没有入库记录
              </p>
            ) : (
              <div className="space-y-1.5">
                {done.map((record) => (
                  <div
                    key={record.task_id}
                    className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.02] px-3.5 py-3"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] text-white/75">
                        {record.book_title || '未命名资料书'}
                      </span>
                      <span className="mt-0.5 block truncate text-[10px] text-white/40">
                        {summary(record)} · {when(record.created_at)}
                      </span>
                    </span>
                    <span className="shrink-0 text-[10px] text-correct-text">已入库</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
