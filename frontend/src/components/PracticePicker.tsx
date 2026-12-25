import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  Check,
  Layers,
  RotateCcw,
  Shuffle,
} from 'lucide-react'
import type { Book, QuestionType, QuizMode } from '../types'
import { MODE_META } from '../types'
import { Modal } from './ui'

const MODE_TYPES: QuizMode[] = ['term', 'choice', 'blank', 'judge', 'essay']

function safeSeen(book: Book, mode: QuestionType): number {
  return Math.max(0, Number(book.seen_by_type?.[mode] ?? 0))
}

/** 首页点单题型后的两步：先选全随机/按章节，再按章节开刷；进度和重置都在这里。 */
export function PracticePicker({
  open,
  book,
  mode,
  lastChapterId,
  busy = false,
  submitting = false,
  onClose,
  onRandom,
  onChapter,
  onReset,
}: {
  open: boolean
  book: Book | null
  mode: QuizMode
  lastChapterId: number | null
  busy?: boolean
  submitting?: boolean
  onClose: () => void
  onRandom: () => void
  onChapter: (chapterId: number) => void
  onReset: () => Promise<void> | void
}) {
  const [screen, setScreen] = useState<'modes' | 'chapters'>('modes')
  const [confirmReset, setConfirmReset] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [resetError, setResetError] = useState('')

  useEffect(() => {
    if (!open) return
    setScreen('modes')
    setConfirmReset(false)
    setResetError('')
  }, [open])

  if (!book || mode === 'mock' || !MODE_TYPES.includes(mode)) return null
  const qtype = mode as QuestionType
  const meta = MODE_META[qtype]
  const total = Math.max(0, Number(book.counts_by_type[qtype] ?? 0))
  const seen = Math.min(total, safeSeen(book, qtype))
  const remaining = Math.max(0, total - seen)
  const percent = total ? Math.round((seen * 100) / total) : 0
  const hasChapters = book.chapters.length > 0

  async function doReset() {
    if (resetting) return
    setResetting(true)
    setResetError('')
    try {
      await onReset()
      setConfirmReset(false)
      setScreen('modes')
    } catch (error) {
      setResetError(error instanceof Error && error.message ? error.message : '重置失败，请稍后重试')
    } finally {
      setResetting(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={`${meta.label} · 学习进度`} width="max-w-md">
      <div className="rounded-2xl border border-gold/20 bg-gold/[0.045] p-3">
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-[12px] text-ink-300">
            已做 <span className="font-display text-[22px] leading-none text-gold-soft">{seen}</span>
            <span className="ml-0.5 text-[11px] text-ink-500">/ {total} 题</span>
          </p>
          <span className={`text-[10.5px] ${remaining === 0 && total > 0 ? 'text-correct-text' : 'text-ink-400'}`}>
            {total === 0 ? '暂无题目' : remaining === 0 ? '已全部做完' : `剩余 ${remaining} 题`}
          </span>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-black/35">
          <div
            className="h-full rounded-full bg-gradient-to-r from-gold/70 to-gold-soft transition-[width] duration-300"
            style={{ width: `${percent}%` }}
          />
        </div>
        <div className="mt-1 text-[9px] tabular-nums text-ink-500">
          <span>{percent}%</span>
        </div>
      </div>

      {screen === 'modes' ? (
        <>
          <div className="mt-3 space-y-2">
            <button
              type="button"
              disabled={busy || total === 0 || remaining === 0}
              onClick={onRandom}
              className="flex min-h-[58px] w-full items-center gap-3 rounded-2xl border border-gold/30 bg-black/20 px-3 py-2.5 text-left transition-colors hover:border-gold/50 hover:bg-gold/[0.05] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-gold/25 bg-gold/[0.08] text-gold">
                <Shuffle size={17} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] text-ink-100">全随机</span>
                <span className="mt-0.5 block truncate text-[10px] text-ink-500">
                  从全书没做过的题里随机抽一组
                </span>
              </span>
              <span className="shrink-0 text-[10px] tabular-nums text-gold/80">{remaining} 题</span>
            </button>

            <button
              type="button"
              disabled={busy || !hasChapters || total === 0 || remaining === 0}
              onClick={() => setScreen('chapters')}
              className="flex min-h-[58px] w-full items-center gap-3 rounded-2xl border border-white/12 bg-black/20 px-3 py-2.5 text-left transition-colors hover:border-white/25 hover:bg-white/[0.04] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-ink-200">
                <Layers size={17} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] text-ink-100">按章节做</span>
                <span className="mt-0.5 block truncate text-[10px] text-ink-500">
                  {remaining === 0 && total > 0
                    ? '本项目已全部做完'
                    : hasChapters
                      ? '按章清题，可接着上次的章节'
                      : '这本资料暂无章节'}
                </span>
              </span>
              <span className="shrink-0 text-[10px] text-ink-500">{book.chapters.length} 章</span>
            </button>
          </div>

          {total > 0 && remaining === 0 ? (
            <p className="mt-2 rounded-xl border border-correct-border/25 bg-correct-bg/40 px-3 py-2 text-[10.5px] leading-5 text-correct-text">
              本项目已经全部做完。重置进度后，做过的题会重新出现。
            </p>
          ) : null}
        </>
      ) : (
        <>
          <div className="mt-3 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setScreen('modes')}
              className="flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] text-ink-400 transition-colors hover:text-ink-100"
            >
              <ArrowLeft size={13} /> 返回模式
            </button>
            <span className="text-[10px] tabular-nums text-ink-500">
              整本已做 {seen}/{total}
            </span>
          </div>

          <div className="-mx-1 mt-1 max-h-[54vh] space-y-1 overflow-y-auto px-1 pb-1">
            {book.chapters.map((chapter) => {
              const cTotal = Math.max(0, Number(chapter.counts_by_type?.[qtype] ?? 0))
              const cSeen = Math.min(cTotal, Math.max(0, Number(chapter.seen_by_type?.[qtype] ?? 0)))
              const cRemaining = Math.max(0, cTotal - cSeen)
              const isDone = cTotal > 0 && cRemaining === 0
              const isLast = chapter.id === lastChapterId
              return (
                <button
                  key={chapter.id}
                  type="button"
                  disabled={busy || submitting || cTotal === 0 || isDone}
                  onClick={() => onChapter(chapter.id)}
                  className="flex min-h-[46px] w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-ink-300 transition-colors hover:bg-white/[0.06] hover:text-ink-100 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="min-w-0 flex-1 truncate text-[12.5px]">{chapter.title}</span>
                      {isLast ? (
                        <span className="shrink-0 rounded-md border border-gold/25 bg-gold/[0.06] px-1 py-0.5 text-[9px] text-gold">
                          上次
                        </span>
                      ) : null}
                    </span>
                    <span className="mt-1 flex items-center gap-1.5">
                      <span className="h-1 flex-1 overflow-hidden rounded-full bg-white/[0.08]">
                        <span
                          className={`block h-full rounded-full ${isDone ? 'bg-correct-border' : 'bg-gold/70'}`}
                          style={{ width: `${cTotal ? Math.round((cSeen / cTotal) * 100) : 0}%` }}
                        />
                      </span>
                      <span className="shrink-0 text-[9px] tabular-nums text-ink-500">
                        {cTotal === 0 ? '无此题' : isDone ? '已完成' : `${cSeen}/${cTotal}`}
                      </span>
                    </span>
                  </span>
                  {isDone ? (
                    <span className="shrink-0 text-correct-text" aria-label="已完成" title="已完成">
                      <Check size={13} strokeWidth={3} />
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>
        </>
      )}

      <div className="mt-3 border-t border-white/[0.08] pt-2.5">
        {confirmReset ? (
          <div className="rounded-xl border border-wrong-border/30 bg-wrong-bg/30 p-2.5">
            <p className="text-[10.5px] leading-5 text-wrong-text">
              重置「{meta.short}」进度后，已做记录清零，这些题会重新出现；收藏和笔记保留。
            </p>
            <div className="mt-2 flex justify-end gap-2">
              <button
                type="button"
                disabled={resetting}
                onClick={() => setConfirmReset(false)}
                className="btn-ghost !px-2.5 !py-1.5 text-[11px]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={resetting}
                onClick={() => void doReset()}
                className="inline-flex items-center gap-1 rounded-lg border border-wrong-border/50 bg-wrong-bg px-2.5 py-1.5 text-[11px] text-wrong-text disabled:opacity-50"
              >
                {resetting ? '重置中…' : '确认重置'}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={busy || resetting}
            onClick={() => setConfirmReset(true)}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-[10.5px] text-ink-500 transition-colors hover:text-wrong-text disabled:opacity-40"
          >
            <RotateCcw size={12} /> 重置本项目进度
          </button>
        )}
        {resetError ? <p className="mt-1 text-[10px] text-wrong-text">{resetError}</p> : null}
      </div>
    </Modal>
  )
}