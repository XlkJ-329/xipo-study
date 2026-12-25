import { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { BookOpen, ChevronDown, FileText, LayoutGrid, PenLine, Scale, Timer } from 'lucide-react'
import { api, ApiError } from '../lib/api'
import type { Book, QuizConfig, QuizMode, QuizScope, User } from '../types'
import { MODE_META } from '../types'
import { useSiteConfig } from '../context/SiteConfigContext'
import { BrandTitle } from './BrandTitle'
import { BookPicker } from './BookPicker'
import { AccountPanel } from './AccountPanel'
import { PracticePicker } from './PracticePicker'
import { useToast } from './ui'

const CARD_ORDER: QuizMode[] = ['term', 'choice', 'blank', 'judge', 'essay', 'mock']

// 首页卡片专用短标签：MODE_META 里的长文案留给题目页/报告页。
const CARD_LABEL: Partial<Record<QuizMode, string>> = {
  essay: '简答与分析',
}

const CARD_META: Record<QuizMode, { icon: typeof BookOpen; accent: string }> = {
  term: { icon: BookOpen, accent: 'text-gold' },
  choice: { icon: LayoutGrid, accent: 'text-[#9CC7FF]' },
  blank: { icon: PenLine, accent: 'text-[#B8A6FF]' },
  judge: { icon: Scale, accent: 'text-[#7ED9B4]' },
  essay: { icon: FileText, accent: 'text-[#F2B880]' },
  mock: { icon: Timer, accent: 'text-[#F08C9A]' },
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error && error.message) return error.message
  return '操作失败，请稍后重试'
}

export function HomePage({
  user,
  books,
  activeBookId,
  onUserUpdated,
  onStart,
  onSelectBook,
  onBooksChanged,
  onLogout,
}: {
  user: User
  books: Book[]
  activeBookId: number | null
  onUserUpdated: (user: User) => void
  onStart: (config: QuizConfig) => void
  onSelectBook: (bookId: number) => void
  onBooksChanged?: () => Promise<void> | void
  onLogout: () => void
}) {
  const { notify } = useToast()
  const { config } = useSiteConfig()
  const [practiceMode, setPracticeMode] = useState<QuizMode | null>(null)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [saving, setSaving] = useState(false)

  const activeBook = useMemo(
    () =>
      books.find((book) => book.id === activeBookId) ??
      books.find((book) => book.id === user.last_selections.default_book_id) ??
      books[0] ??
      null,
    [activeBookId, books, user.last_selections.default_book_id],
  )

  const initial = user.username.trim().slice(0, 1).toUpperCase() || '?'
  function countFor(mode: QuizMode): number {
    if (!activeBook) return 0
    if (mode === 'mock') {
      // 单章节的资料书本身是一套卷：全真模拟就是整卷；多章节书先沿用 44 题随机卷
      if (activeBook.chapters.length <= 1) return activeBook.counts_by_type.total
      return Math.min(44, activeBook.counts_by_type.total)
    }
    return activeBook.counts_by_type[mode]
  }

  function configFor(
    book: Book,
    mode: QuizMode,
    chapterIds: number[],
    extra?: { scope: QuizScope; yearTag?: string; limit?: number },
  ): QuizConfig {
    return {
      mode,
      bookId: book.id,
      bookTitle: book.title,
      chapterIds,
      wrongOnly: false,
      shuffle: user.preferences.shuffle,
      limit: extra?.limit,
      scope: extra?.scope ?? 'chapter',
      yearTag: mode === 'mock' ? extra?.yearTag || undefined : undefined,
      exitTo: 'home',
    }
  }

  const lastChapterId = useMemo(() => {
    if (!activeBook) return null
    const saved = practiceMode ? user.last_selections.by_mode[practiceMode] : undefined
    if (saved?.book_id === activeBook.id && saved.chapter_ids.length > 0) return saved.chapter_ids[0]
    let latestId: number | null = null
    let latestAt = -1
    for (const chapter of activeBook.chapters) {
      if (!chapter.last_studied_at) continue
      const at = Date.parse(chapter.last_studied_at)
      if (Number.isFinite(at) && at > latestAt) {
        latestAt = at
        latestId = chapter.id
      }
    }
    return latestId
  }, [activeBook, practiceMode, user.last_selections.by_mode])

  function handleCard(mode: QuizMode) {
    if (!activeBook) {
      setLibraryOpen(true)
      return
    }
    if (countFor(mode) === 0) return
    // 全套模拟是整书随机卷，不选章节；五个单题型先选章节。
    if (mode === 'mock') {
      onStart(configFor(activeBook, mode, []))
      return
    }
    if (!activeBook.chapters.length) {
      void saveAndStart(activeBook, mode, [])
      return
    }
    setPracticeMode(mode)
  }

  async function saveAndStart(
    book: Book,
    mode: QuizMode,
    chapterIds: number[],
    extra?: { scope: QuizScope; yearTag?: string; limit?: number },
  ) {
    if (saving) return
    setSaving(true)
    try {
      const result = await api.updateLastSelection(mode, book.id, chapterIds)
      onUserUpdated({ ...user, last_selections: result.last_selections })
      setPracticeMode(null)
      onStart(configFor(book, mode, chapterIds, extra))
    } catch (error) {
      notify(errorMessage(error), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function handleRandomStart() {
    if (!activeBook || !practiceMode) return
    await saveAndStart(activeBook, practiceMode, [], {
      scope: 'all_random',
      limit: user.preferences.groupSize,
    })
  }

  async function handleChapterSelect(chapterId: number) {
    if (!activeBook || !practiceMode) return
    await saveAndStart(activeBook, practiceMode, [chapterId], { scope: 'chapter' })
  }

  async function handleResetProgress() {
    if (!activeBook || !practiceMode || practiceMode === 'mock') return
    await api.resetProgress(activeBook.id, practiceMode)
    const selection = await api.updateLastSelection(practiceMode, activeBook.id, [])
    onUserUpdated({ ...user, last_selections: selection.last_selections })
    await onBooksChanged?.()
    notify(`已重置「${MODE_META[practiceMode].short}」的项目进度`, 'success')
  }

  async function handleLibraryConfirm(book: Book) {
    if (saving) return
    if (book.id === activeBook?.id) {
      onSelectBook(book.id)
      setLibraryOpen(false)
      return
    }
    setSaving(true)
    try {
      // 首页右上角只换书：清掉旧书的章节范围，下一步点题型时再选章节。
      let result = await api.updateLastSelection(CARD_ORDER[0], book.id, [])
      for (const mode of CARD_ORDER.slice(1)) {
        result = await api.updateLastSelection(mode, book.id, [])
      }
      onUserUpdated({ ...user, last_selections: result.last_selections })
      onSelectBook(book.id)
      setLibraryOpen(false)
    } catch (error) {
      notify(errorMessage(error), 'error')
    } finally {
      setSaving(false)
    }
  }

  function compactBookTitle(book: Book | null) {
    if (!book) return '选择资料'
    const subject = book.subject?.trim()
    if (subject && subject !== '综合' && subject.length <= 8) return subject
    const main = book.title.split('·')[0].trim()
    return main.length > 6 ? `${main.slice(0, 6)}…` : main
  }

  return (
    <div className="mx-auto flex h-[100dvh] w-full max-w-6xl flex-col overflow-hidden px-4 pb-[calc(76px+env(safe-area-inset-bottom))] pt-4 sm:px-6 sm:pt-5 lg:px-8">
      <header className="flex items-center justify-between gap-3">
        <div className="relative">
          <button
            type="button"
            onClick={() => setAccountOpen(true)}
            aria-expanded={accountOpen}
            aria-label="打开账号面板"
            className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/15 bg-black/35 font-display text-[15px] text-gold transition-colors hover:bg-black/45"
          >
            {user.avatar ? (
              <img src={user.avatar} alt="" className="h-full w-full object-cover" />
            ) : (
              initial
            )}
          </button>

          <AccountPanel
            open={accountOpen}
            user={user}
            onClose={() => setAccountOpen(false)}
            onUserUpdated={onUserUpdated}
            onLogout={() => {
              setAccountOpen(false)
              onLogout()
            }}
          />
        </div>

        <button
          type="button"
          onClick={() => setLibraryOpen(true)}
          aria-label="选择资料"
          title={activeBook?.title ?? '选择资料'}
          className="flex min-w-0 max-w-[34vw] items-center gap-2 rounded-full border border-white/15 bg-black/20 px-3 py-2.5 text-[11.5px] text-ink-200 backdrop-blur-md transition-colors hover:bg-black/30 sm:max-w-[320px]"
        >
          <span className="truncate">{compactBookTitle(activeBook)}</span>
          <span className="shrink-0 text-[9px] leading-none text-gold/75">切换</span>
          <ChevronDown size={14} className="shrink-0 text-gold" />
        </button>
      </header>

      <section className="flex min-h-[28vh] flex-1 flex-col items-center justify-center py-8">
        <BrandTitle className="font-display text-[38px] leading-none tracking-[0.14em] text-ink-100 sm:text-[48px]" />
        {config.site_subtitle ? (
          <p className="mt-3 text-[11px] tracking-[0.2em] text-[#D4AF37]/70">{config.site_subtitle}</p>
        ) : null}
      </section>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {CARD_ORDER.map((mode, index) => {
          const meta = CARD_META[mode]
          const Icon = meta.icon
          const total = countFor(mode)
          const done = mode === 'mock' ? 0 : Math.max(0, Math.min(total, Number(activeBook?.seen_by_type?.[mode] ?? 0)))
          const rawPercent = total > 0 ? (done * 100) / total : 0
          const percent = done > 0 ? Math.max(2, Math.min(100, Math.round(rawPercent))) : 0
          const empty = Boolean(activeBook) && total === 0
          const cardLabel = CARD_LABEL[mode] ?? MODE_META[mode].label
          return (
            <motion.button
              key={mode}
              type="button"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, delay: 0.05 + index * 0.03 }}
              onClick={() => handleCard(mode)}
              disabled={empty}
              aria-disabled={empty}
              aria-label={
                empty
                  ? `${cardLabel}，本资料暂无此题型`
                  : mode === 'mock'
                    ? cardLabel
                    : `${cardLabel}，已做 ${done}/${total} 题`
              }
              className={`group flex min-h-[64px] items-center gap-2.5 rounded-2xl border border-white/15 bg-black/20 px-3 py-2.5 text-left backdrop-blur-md transition-colors ${empty ? 'cursor-not-allowed opacity-50' : 'hover:bg-black/30'}`}
            >
              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-black/15 ${meta.accent}`}>
                <Icon size={17} strokeWidth={1.7} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col justify-center">
                <span className="truncate whitespace-nowrap text-[12px] leading-4 text-ink-100">{cardLabel}</span>
                {empty ? (
                  <span className="mt-1 text-[8.5px] leading-none text-ink-500">暂无题目</span>
                ) : mode === 'mock' ? null : (
                  <span className="mt-1 flex items-center gap-1.5">
                    <span className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-white/[0.10]">
                      <span
                        className={`block h-full rounded-full ${percent >= 100 ? 'bg-correct-border' : 'bg-gold/70'}`}
                        style={{ width: `${percent}%` }}
                      />
                    </span>
                    <span className="shrink-0 text-[8.5px] leading-none tabular-nums text-ink-500">
                      {done}/{total}
                    </span>
                  </span>
                )}
              </span>
            </motion.button>
          )
        })}
      </section>

      <PracticePicker
        open={practiceMode !== null}
        book={activeBook}
        mode={practiceMode ?? 'choice'}
        lastChapterId={lastChapterId}
        busy={saving}
        submitting={saving}
        onClose={() => setPracticeMode(null)}
        onRandom={() => void handleRandomStart()}
        onChapter={(chapterId) => void handleChapterSelect(chapterId)}
        onReset={handleResetProgress}
      />

      <BookPicker
        open={libraryOpen}
        mode="choice"
        books={books}
        initialBookId={activeBook?.id ?? null}
        allowWrongOnly={false}
        title="选择资料书"
        confirmLabel="设为当前资料"
        bookOnly
        hideScope
        hideIntro
        onClose={() => setLibraryOpen(false)}
        onConfirm={(book) => {
          if (!saving) void handleLibraryConfirm(book)
        }}
      />

    </div>
  )
}
