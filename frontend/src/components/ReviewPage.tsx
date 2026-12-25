import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BookOpenText,
  CheckCheck,
  CheckCircle2,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { api, ApiError } from '../lib/api'
import {
  MODE_META,
  QUESTION_TYPES,
  type BatchResult,
  type QaIssue,
  type QaReport,
  type QuestionType,
  type UploadItem,
} from '../types'
import { parseSourceRef } from './upload/helpers'
import { Modal, Spinner, useToast } from './ui'

type ReviewFilter = 'all' | 'flagged' | 'error' | 'ai_answer'

function splitPoints(text: string): string[] {
  const rows = text
    .split(/\n+/)
    .flatMap((line) => line.split(/[；;]/))
    .map((row) => row.trim())
    .filter(Boolean)
  return rows.length > 0 ? rows : ['']
}

function typeLabel(type: QuestionType): string {
  return MODE_META[type]?.label ?? type
}

export function ReviewPage({
  taskId,
  onBack,
  onConfirmed,
}: {
  taskId: string
  onBack: () => void
  onConfirmed: (batch: BatchResult) => void
}) {
  const { notify } = useToast()
  const [items, setItems] = useState<UploadItem[]>([])
  const [qaReport, setQaReport] = useState<QaReport | null>(null)
  const [filter, setFilter] = useState<ReviewFilter>('all')
  const [activeIndex, setActiveIndex] = useState(0)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [regenerating, setRegenerating] = useState(false)
  const [regenModalOpen, setRegenModalOpen] = useState(false)
  const [regenInstruction, setRegenInstruction] = useState('')
  const [error, setError] = useState('')
  const [forcePrompt, setForcePrompt] = useState(false)
  const [points, setPoints] = useState<string[]>([''])
  const stripRef = useRef<HTMLDivElement | null>(null)
  const buttonRefs = useRef<Record<number, HTMLButtonElement | null>>({})

  useEffect(() => {
    api
      .taskItems(taskId)
      .then((task) => {
        const parsed = Array.isArray(task.parsed_items) ? (task.parsed_items as UploadItem[]) : []
        setItems(parsed)
        setQaReport(task.qa_report ?? null)
        // 若存在 AI 复核存疑题，默认聚焦到第一道存疑题方便快速校对
        const firstFlagged = parsed.findIndex((item) => item.verify_status === 'flagged')
        if (firstFlagged >= 0) setActiveIndex(firstFlagged)
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : '题目加载失败'))
      .finally(() => setLoading(false))
  }, [taskId])

  const issuesByIndex = useMemo(() => {
    const map = new Map<number, QaIssue[]>()
    for (const issue of qaReport?.issues ?? []) {
      const list = map.get(issue.index) ?? []
      list.push(issue)
      map.set(issue.index, list)
    }
    return map
  }, [qaReport])

  const counts = useMemo(() => {
    let flagged = 0
    let errorItems = 0
    let aiAnswer = 0
    items.forEach((item, idx) => {
      if (item.verify_status === 'flagged') flagged += 1
      if ((issuesByIndex.get(idx) ?? []).some((i) => i.severity === 'error')) errorItems += 1
      if (item.answer_origin === 'ai_generated') aiAnswer += 1
    })
    return { all: items.length, flagged, error: errorItems, ai_answer: aiAnswer }
  }, [items, issuesByIndex])

  const visibleIndices = useMemo(() => {
    const list: number[] = []
    items.forEach((item, idx) => {
      if (filter === 'all') {
        list.push(idx)
      } else if (filter === 'flagged' && item.verify_status === 'flagged') {
        list.push(idx)
      } else if (
        filter === 'error' &&
        (issuesByIndex.get(idx) ?? []).some((issue) => issue.severity === 'error')
      ) {
        list.push(idx)
      } else if (filter === 'ai_answer' && item.answer_origin === 'ai_generated') {
        list.push(idx)
      }
    })
    return list
  }, [items, filter, issuesByIndex])

  useEffect(() => {
    if (!visibleIndices.length) return
    if (!visibleIndices.includes(activeIndex)) {
      setActiveIndex(visibleIndices[0])
    }
  }, [visibleIndices, activeIndex])

  useEffect(() => {
    const strip = stripRef.current
    const button = buttonRefs.current[activeIndex]
    if (!strip || !button) return
    const left = button.offsetLeft - strip.clientWidth / 2 + button.offsetWidth / 2
    strip.scrollTo({ left: Math.max(0, left), behavior: 'smooth' })
  }, [activeIndex, visibleIndices.length])

  const current = items[activeIndex]
  const currentIssues = issuesByIndex.get(activeIndex) ?? []
  const sourceRef = parseSourceRef(current?.source_ref)

  const pointsKey = current ? `${activeIndex}:${current.type}` : ''
  useEffect(() => {
    if (!current || (current.type !== 'term' && current.type !== 'essay')) {
      setPoints([''])
      return
    }
    setPoints(splitPoints(current.analysis))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pointsKey, items.length])

  function update(patch: Partial<UploadItem>) {
    setItems((list) => list.map((item, i) => (i === activeIndex ? { ...item, ...patch } : item)))
    setForcePrompt(false)
  }

  function changeType(nextType: QuestionType) {
    if (!current) return
    update({
      type: nextType,
      options:
        nextType === 'choice' && current.options.length < 2
          ? ['', '', '', '']
          : nextType === 'choice'
            ? current.options
            : [],
    })
  }

  function deleteCurrent() {
    if (!items.length) return
    const next = items.filter((_, i) => i !== activeIndex)
    setItems(next)
    setActiveIndex((prev) => Math.max(0, Math.min(prev, next.length - 1)))
    notify('已删除该废题（保存或入库后生效）', 'info')
  }

  function addOption() {
    if (!current) return
    update({ options: [...current.options, ''] })
  }

  function removeOption(optionIndex: number) {
    if (!current || current.options.length <= 2) return
    update({ options: current.options.filter((_, i) => i !== optionIndex) })
  }

  function updateOption(optionIndex: number, value: string) {
    if (!current) return
    const options = [...current.options]
    options[optionIndex] = value
    update({ options })
  }

  function setPoint(pointIndex: number, value: string) {
    const next = points.map((point, i) => (i === pointIndex ? value : point))
    setPoints(next)
    update({ analysis: next.join('\n') })
  }

  function addPoint() {
    const next = [...points, '']
    setPoints(next)
    update({ analysis: next.join('\n') })
  }

  function removePoint(pointIndex: number) {
    const next = points.filter((_, i) => i !== pointIndex)
    const safe = next.length > 0 ? next : ['']
    setPoints(safe)
    update({ analysis: safe.join('\n') })
  }

  async function saveDraft() {
    setSaving(true)
    try {
      const updated = await api.saveTaskItems(taskId, items)
      if (updated.qa_report) setQaReport(updated.qa_report)
      notify('草稿已保存', 'success')
    } catch (err) {
      notify(err instanceof ApiError ? err.message : '保存失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  async function regenerateCurrent() {
    if (!current || regenerating) return
    setRegenerating(true)
    try {
      await api.saveTaskItems(taskId, items)
      const res = await api.regenerateTaskItem(
        taskId,
        activeIndex,
        regenInstruction.trim() || undefined,
      )
      setItems((list) => list.map((item, idx) => (idx === activeIndex ? res.item : item)))
      if (res.qa_report) setQaReport(res.qa_report)
      setRegenModalOpen(false)
      setRegenInstruction('')
      notify('已重新生成并完成复核', 'success')
    } catch (err) {
      notify(err instanceof ApiError ? err.message : '重生成失败（请确认后端已支持单题重写）', 'error')
    } finally {
      setRegenerating(false)
    }
  }

  async function ingest(force = false) {
    if (!items.length) {
      setError('当前没有可入库的题目')
      return
    }
    setConfirming(true)
    setError('')
    try {
      await api.saveTaskItems(taskId, items)
      const result = await api.confirmUpload(taskId, items, null, force)
      notify(`已入库 ${result.inserted_count} 题`, 'success')
      onConfirmed(result)
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : '入库失败'
      setError(msg)
      if (!force && err instanceof ApiError && err.status === 422) {
        setForcePrompt(true)
      }
    } finally {
      setConfirming(false)
    }
  }

  const posInVisible = visibleIndices.indexOf(activeIndex)

  function stepVisible(delta: number) {
    if (!visibleIndices.length) return
    const nextPos = Math.max(0, Math.min(visibleIndices.length - 1, posInVisible + delta))
    setActiveIndex(visibleIndices[nextPos])
  }

  if (loading) {
    return (
      <div className="mx-auto flex h-[100dvh] items-center justify-center">
        <Spinner className="h-6 w-6" />
      </div>
    )
  }

  return (
    <div className="mx-auto flex h-[100dvh] w-full max-w-4xl flex-col overflow-hidden bg-[#0B0C10]/95 px-4 pb-[calc(84px+env(safe-area-inset-bottom))] pt-4 sm:px-6">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="返回上传记录"
          className="flex shrink-0 items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.04] px-3 py-2 text-[11.5px] text-white/75 transition-colors hover:text-gold"
        >
          <ArrowLeft size={14} />
          记录
        </button>
        <p className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink-100">
          高精度校对工作台 · {items.length} 题
        </p>
        <button
          type="button"
          onClick={() => void saveDraft()}
          disabled={saving}
          className="flex shrink-0 items-center gap-1 rounded-full border border-white/12 px-3 py-2 text-[11px] text-white/75 transition-colors hover:border-white/25 disabled:opacity-50"
        >
          {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
          保存草稿
        </button>
        <button
          type="button"
          onClick={() => void ingest(false)}
          disabled={confirming || items.length === 0}
          className="flex shrink-0 items-center gap-1 rounded-full bg-gold px-3.5 py-2 text-[11px] font-medium text-[#17140A] disabled:opacity-60"
        >
          {confirming ? <Loader2 size={12} className="animate-spin" /> : <CheckCheck size={12} />}
          确认入库
        </button>
      </div>

      {/* 快捷筛选条 */}
      <div className="no-scrollbar mt-2.5 flex shrink-0 items-center gap-1.5 overflow-x-auto pb-0.5">
        {(
          [
            ['all', `全部 ${counts.all}`],
            ['flagged', `AI 存疑 ${counts.flagged}`],
            ['error', `质检报错 ${counts.error}`],
            ['ai_answer', `AI 补全/生成 ${counts.ai_answer}`],
          ] as Array<[ReviewFilter, string]>
        ).map(([key, label]) => {
          const active = filter === key
          const highlightAmber = key === 'flagged' && counts.flagged > 0
          const highlightRed = key === 'error' && counts.error > 0
          return (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] transition-colors ${
                active
                  ? 'border-gold/60 bg-gold/15 text-gold-soft'
                  : highlightRed
                    ? 'border-wrong-border/50 bg-wrong-bg/25 text-wrong-text'
                    : highlightAmber
                      ? 'border-amber-400/40 bg-amber-500/10 text-amber-200'
                      : 'border-white/10 bg-white/[0.03] text-white/60 hover:border-white/20'
              }`}
            >
              {label}
            </button>
          )
        })}
      </div>

      {/* 题号快速跳转带 */}
      <div className="relative mt-2.5 shrink-0">
        <div ref={stripRef} className="no-scrollbar flex items-center gap-1 overflow-x-auto px-4 pb-1">
          {visibleIndices.map((idx, pos) => {
            const item = items[idx]
            const prevIdx = pos > 0 ? visibleIndices[pos - 1] : -1
            const breakType = prevIdx >= 0 && items[prevIdx]?.type !== item.type
            const active = idx === activeIndex
            const hasErr = (issuesByIndex.get(idx) ?? []).some((i) => i.severity === 'error')
            const isFlagged = item.verify_status === 'flagged'
            const isVerified = item.verify_status === 'verified'
            return (
              <span key={idx} className="flex shrink-0 items-center">
                {breakType ? (
                  <span className="mx-1.5 h-5 w-0 shrink-0 border-l border-dashed border-white/20" />
                ) : null}
                <button
                  ref={(node) => {
                    buttonRefs.current[idx] = node
                  }}
                  type="button"
                  onClick={() => setActiveIndex(idx)}
                  aria-label={`第 ${idx + 1} 题 ${typeLabel(item.type)}`}
                  className={`relative flex h-7 min-w-7 items-center justify-center rounded-full border px-1.5 text-[11px] tabular-nums transition-all ${
                    active
                      ? 'border-gold bg-gold font-medium text-[#17140A] shadow-[0_0_0_3px_rgba(212,175,55,0.16)]'
                      : hasErr
                        ? 'border-wrong-border/60 bg-wrong-bg/35 text-wrong-text'
                        : isFlagged
                          ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                          : isVerified
                            ? 'border-correct-border/40 bg-correct-bg/20 text-correct-text'
                            : 'border-white/10 bg-white/[0.035] text-white/55'
                  }`}
                >
                  {idx + 1}
                </button>
              </span>
            )
          })}
        </div>
        <span className="pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r from-[#0B0C10] to-transparent" />
        <span className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-[#0B0C10] to-transparent" />
      </div>

      {current ? (
        <div className="no-scrollbar mt-2.5 flex-1 space-y-3 overflow-y-auto pb-3">
          {/* 顶部元信息与快捷操作 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
              <select
                aria-label="题型"
                value={current.type}
                onChange={(e) => changeType(e.target.value as QuestionType)}
                className="rounded-full border border-white/15 bg-[#16181D] px-2.5 py-1 text-[11px] text-ink-100 outline-none focus:border-gold/50"
              >
                {QUESTION_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {typeLabel(t)}
                  </option>
                ))}
              </select>
              <span className="tabular-nums text-white/50">
                #{activeIndex + 1} / {items.length}
              </span>
              {current.answer_origin ? (
                <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-white/65">
                  {current.answer_origin === 'original' ? '原卷答案' : 'AI 补全/生成'}
                </span>
              ) : null}
              {current.verify_status === 'verified' ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-correct-border/40 bg-correct-bg/25 px-2 py-0.5 text-[10px] text-correct-text">
                  <CheckCircle2 size={11} /> AI 复核通过
                </span>
              ) : current.verify_status === 'flagged' ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/45 bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-200">
                  <AlertTriangle size={11} /> AI 复核存疑
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setRegenModalOpen(true)}
                disabled={regenerating}
                className="inline-flex items-center gap-1 rounded-full border border-gold/30 bg-gold/10 px-2.5 py-1 text-[10.5px] text-gold transition-colors hover:bg-gold/15"
              >
                <Sparkles size={11} />
                AI 重写
              </button>
              <button
                type="button"
                onClick={deleteCurrent}
                className="inline-flex items-center gap-1 rounded-full border border-wrong-border/35 bg-wrong-bg/20 px-2.5 py-1 text-[10.5px] text-wrong-text transition-colors hover:bg-wrong-bg/35"
              >
                <Trash2 size={11} />
                删废题
              </button>
            </div>
          </div>

          {/* 复核提醒 / 质检错误卡片 */}
          {current.verify_status === 'flagged' && current.verify_note ? (
            <div className="flex items-start gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2.5 text-[11.5px] leading-5 text-amber-100">
              <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-300" />
              <div>
                <p className="font-medium">AI 交叉复核提醒</p>
                <p className="mt-0.5 text-amber-100/85">{current.verify_note}</p>
              </div>
            </div>
          ) : null}

          {currentIssues.length > 0 ? (
            <div className="space-y-1 rounded-xl border border-wrong-border/40 bg-wrong-bg/25 px-3 py-2.5 text-[11px] text-wrong-text">
              {currentIssues.map((issue, idx) => (
                <p key={idx} className="flex items-center gap-1.5">
                  <AlertCircle size={12} className="shrink-0" />
                  <span>{issue.message}</span>
                </p>
              ))}
            </div>
          ) : null}

          {/* 原文依据卡片（3 秒快速核对真伪） */}
          {sourceRef ? (
            <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-[11.5px]">
              <p className="flex items-center gap-1.5 text-[10.5px] text-gold/80">
                <BookOpenText size={12} />
                原文依据
                {sourceRef.pages.length > 0 ? (
                  <span className="tabular-nums text-white/60">
                    （第 {sourceRef.pages.join('、')} 页）
                  </span>
                ) : null}
              </p>
              {sourceRef.excerpt ? (
                <p className="mt-1 leading-5 text-white/70">“{sourceRef.excerpt}”</p>
              ) : null}
            </div>
          ) : null}

          <Field label="题干">
            <textarea
              value={current.question}
              onChange={(event) => update({ question: event.target.value })}
              className="no-scrollbar h-[108px] w-full resize-none overflow-y-auto rounded-xl border border-white/10 bg-[#16181D] p-2.5 text-[12.5px] leading-5 text-ink-100 outline-none focus:border-gold/45"
            />
          </Field>

          {current.type === 'choice' ? (
            <Field label="选项">
              <div className="space-y-1.5">
                {current.options.map((option, optionIndex) => (
                  <div key={optionIndex} className="flex items-center gap-1.5">
                    <span className="w-4 shrink-0 text-center text-[11px] text-white/45">
                      {String.fromCharCode(65 + optionIndex)}
                    </span>
                    <input
                      value={option}
                      onChange={(event) => updateOption(optionIndex, event.target.value)}
                      className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#16181D] px-2.5 py-2 text-[12px] text-ink-100 outline-none focus:border-gold/45"
                    />
                    <button
                      type="button"
                      aria-label={`删除选项 ${String.fromCharCode(65 + optionIndex)}`}
                      disabled={current.options.length <= 2}
                      onClick={() => removeOption(optionIndex)}
                      className="shrink-0 rounded-lg p-1.5 text-white/35 hover:text-wrong-text disabled:opacity-20"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={addOption}
                className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-xl border border-dashed border-white/15 py-1.5 text-[10.5px] text-white/50 hover:border-white/30"
              >
                <Plus size={11} /> 添加选项
              </button>
            </Field>
          ) : null}

          <Field label={current.type === 'term' || current.type === 'essay' ? '参考答案' : '答案'}>
            <textarea
              value={current.answer}
              onChange={(event) => update({ answer: event.target.value })}
              className="no-scrollbar h-[96px] w-full resize-none overflow-y-auto rounded-xl border border-white/10 bg-[#16181D] p-2.5 text-[12.5px] leading-5 text-ink-100 outline-none focus:border-gold/45"
            />
          </Field>

          {current.type === 'term' || current.type === 'essay' ? (
            <Field label="采分点">
              <div className="space-y-1.5">
                {points.map((point, pointIndex) => (
                  <div key={pointIndex} className="flex items-start gap-1.5">
                    <span className="mt-2.5 w-4 shrink-0 text-center text-[10px] tabular-nums text-white/35">
                      {pointIndex + 1}
                    </span>
                    <textarea
                      value={point}
                      onChange={(event) => setPoint(pointIndex, event.target.value)}
                      aria-label={`采分点 ${pointIndex + 1}`}
                      className="h-[68px] min-w-0 flex-1 resize-none overflow-y-auto rounded-xl border border-white/10 bg-[#16181D] px-2.5 py-2 text-[12px] leading-5 text-ink-100 outline-none focus:border-gold/45"
                    />
                    <button
                      type="button"
                      aria-label={`删除采分点 ${pointIndex + 1}`}
                      disabled={points.length <= 1}
                      onClick={() => removePoint(pointIndex)}
                      className="mt-1 shrink-0 rounded-lg p-1.5 text-white/35 disabled:opacity-20"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={addPoint}
                className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-xl border border-dashed border-white/15 py-1.5 text-[10.5px] text-white/50 hover:border-white/30"
              >
                <Plus size={11} /> 添加采分点
              </button>
            </Field>
          ) : (
            <Field label="解析">
              <textarea
                value={current.analysis}
                onChange={(event) => update({ analysis: event.target.value })}
                className="no-scrollbar h-[96px] w-full resize-none overflow-y-auto rounded-xl border border-white/10 bg-[#16181D] p-2.5 text-[12.5px] leading-5 text-ink-100 outline-none focus:border-gold/45"
              />
            </Field>
          )}

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Field label="易错点（选填）">
              <input
                value={current.pitfall}
                onChange={(event) => update({ pitfall: event.target.value })}
                className="w-full rounded-xl border border-white/10 bg-[#16181D] px-2.5 py-2 text-[12px] text-ink-100 outline-none focus:border-gold/45"
              />
            </Field>
            <Field label="年份标签（选填）">
              <input
                value={current.year_tag}
                onChange={(event) => update({ year_tag: event.target.value })}
                placeholder="如 2024"
                className="w-full rounded-xl border border-white/10 bg-[#16181D] px-2.5 py-2 text-[12px] text-ink-100 outline-none focus:border-gold/45"
              />
            </Field>
          </div>

          {error ? (
            <div className="rounded-xl border border-wrong-border/45 bg-wrong-bg/25 p-3 text-[11.5px] text-wrong-text">
              <p>{error}</p>
              {forcePrompt ? (
                <button
                  type="button"
                  onClick={() => void ingest(true)}
                  disabled={confirming}
                  className="mt-2 rounded-full border border-wrong-border/60 bg-wrong-bg/40 px-3 py-1 text-[11px] text-wrong-text hover:bg-wrong-bg/60"
                >
                  忽略质检错误强制入库
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center text-[12.5px] text-white/50">
          {items.length === 0 ? '所有题目已清空' : '当前筛选条件下没有题目'}
        </div>
      )}

      <div className="flex shrink-0 gap-2 border-t border-white/10 bg-[#0B0C10] pt-2">
        <button
          type="button"
          onClick={() => stepVisible(-1)}
          disabled={posInVisible <= 0}
          className="flex-1 rounded-full border border-white/15 bg-white/[0.04] py-2.5 text-[12px] text-white/75 disabled:opacity-40"
        >
          上一题
        </button>
        <button
          type="button"
          onClick={() => stepVisible(1)}
          disabled={posInVisible < 0 || posInVisible >= visibleIndices.length - 1}
          className="flex-1 rounded-full border border-white/15 bg-white/[0.04] py-2.5 text-[12px] text-white/75 disabled:opacity-40"
        >
          下一题
        </button>
      </div>

      <Modal
        open={regenModalOpen}
        onClose={() => setRegenModalOpen(false)}
        title="AI 重写此题答案与解析"
        width="max-w-md"
      >
        <p className="text-[12px] leading-5 text-white/65">
          将结合原文依据重新生成当前题目的参考答案、解析并再次运行交叉复核。你也可以补充具体修改要求：
        </p>
        <textarea
          value={regenInstruction}
          onChange={(e) => setRegenInstruction(e.target.value)}
          rows={3}
          placeholder="例如：答案更精炼、补充采分点、核对选项 C 是否正确…"
          className="input-dark mt-3 text-[12.5px]"
        />
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            className="btn-ghost !py-2 text-[12px]"
            onClick={() => setRegenModalOpen(false)}
          >
            取消
          </button>
          <button
            type="button"
            disabled={regenerating}
            onClick={() => void regenerateCurrent()}
            className="btn-primary !py-2 text-[12px]"
          >
            {regenerating ? (
              <>
                <RefreshCw size={13} className="animate-spin" /> 重写中…
              </>
            ) : (
              <>
                <Sparkles size={13} /> 开始重写
              </>
            )}
          </button>
        </div>
      </Modal>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-1 text-[10.5px] text-white/50">{label}</p>
      {children}
    </div>
  )
}
