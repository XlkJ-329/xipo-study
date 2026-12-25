import { Check } from 'lucide-react'
import type { Book } from '../types'
import { Modal } from './ui'

/** 首页点题型后只选章节：不重复列书、不展示统计，点一章直接开刷。 */
export function ChapterPicker({
  open,
  book,
  lastChapterId,
  busy = false,
  onClose,
  onSelect,
}: {
  open: boolean
  book: Book | null
  lastChapterId: number | null
  busy?: boolean
  onClose: () => void
  onSelect: (chapterId: number) => void
}) {
  const chapters = book?.chapters ?? []

  return (
    <Modal open={open} onClose={onClose} title="选择章节" width="max-w-md">
      {chapters.length === 0 ? (
        <p className="py-6 text-center text-[12px] text-ink-500">这本资料没有章节，将按整本开始。</p>
      ) : (
        <div className="-mx-1 max-h-[58vh] space-y-1 overflow-y-auto px-1 pb-1">
          {chapters.map((chapter) => {
            const isLast = chapter.id === lastChapterId
            const completed = Boolean(chapter.completed)
            return (
              <button
                key={chapter.id}
                type="button"
                disabled={busy || chapter.question_count === 0}
                onClick={() => onSelect(chapter.id)}
                className="flex min-h-[44px] w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-ink-300 transition-colors hover:bg-white/[0.06] hover:text-ink-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span className="min-w-0 flex-1 truncate text-[13.5px]">{chapter.title}</span>
                {isLast ? (
                  <span className="shrink-0 rounded-md border border-gold/25 bg-gold/[0.06] px-1.5 py-0.5 text-[9.5px] text-gold">
                    上次
                  </span>
                ) : null}
                {completed ? (
                  <span className="shrink-0 text-correct-text" aria-label="已完成" title="已完成">
                    <Check size={13} strokeWidth={3} />
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>
      )}
    </Modal>
  )
}
