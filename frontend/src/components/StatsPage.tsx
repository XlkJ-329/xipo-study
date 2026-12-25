import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  BookPlus,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Check,
  Globe2,
  Loader2,
  Lock,
  Pencil,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { ApiError, api } from '../lib/api'
import { MODE_META, QUESTION_TYPES } from '../types'
import type { Book, BookKind, FriendUser, Overview, QuestionType, Visibility } from '../types'
import { FriendPickerList } from './FriendPickerList'
import { VISIBILITY_TONES } from '../lib/visibilityTone'
import { BackButton, ErrorBlock, LoadingBlock, Modal, useToast } from './ui'

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const

interface CalendarCell {
  key: string
  day: number
  checked: boolean
  today: boolean
}

interface CalendarModel {
  start: Date
  today: Date
  leading: number
  cells: CalendarCell[]
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error && error.message) return error.message
  return '操作失败，请稍后重试'
}

function buildLast30Days(trackedDays: string[]): CalendarModel {
  const checked = new Set(trackedDays)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29)
  const leading = (start.getDay() + 6) % 7
  const cells = Array.from({ length: 30 }, (_, index): CalendarCell => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index)
    const key = dateKey(date)
    return {
      key,
      day: date.getDate(),
      checked: checked.has(key),
      today: key === dateKey(today),
    }
  })
  return { start, today, leading, cells }
}


interface MonthCell {
  key: string
  day: number
  checked: boolean
  today: boolean
  outside: boolean
}

function buildMonthCells(year: number, month: number, tracked: Set<string>, todayKey: string): MonthCell[] {
  const first = new Date(year, month, 1)
  const leading = (first.getDay() + 6) % 7
  const cells: MonthCell[] = []
  for (let index = 0; index < 42; index += 1) {
    const date = new Date(year, month, 1 - leading + index)
    const key = dateKey(date)
    const outside = date.getMonth() !== month
    cells.push({
      key,
      day: date.getDate(),
      checked: tracked.has(key),
      today: key === todayKey,
      outside,
    })
  }
  return cells
}

function monthTitle(date: Date): string {
  return `${date.getFullYear()}年${date.getMonth() + 1}月`
}

function monthDayLabel(date: Date): string {
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

export function StatsPage({
  books,
  onBack,
  onStartReview,
  onRefresh,
  initialTab = 'overview',
}: {
  books: Book[]
  onBack: () => void
  onStartReview: (bookId: number, bookTitle: string, mode: QuestionType) => void
  onRefresh: () => Promise<void> | void
  initialTab?: 'overview' | 'calendar' | 'library'
}) {
  const { notify } = useToast()
  const tab = initialTab
  const [overview, setOverview] = useState<Overview | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busyBookId, setBusyBookId] = useState<number | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null)
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [libraryQuery, setLibraryQuery] = useState('')
  const [libraryFilter, setLibraryFilter] = useState<'all' | BookKind>('all')
  const [filterAnchor, setFilterAnchor] = useState<{
    top: number
    bottom: number
    right: number
  } | null>(null)
  const [visibilityBook, setVisibilityBook] = useState<Book | null>(null)
  const [renameBook, setRenameBook] = useState<Book | null>(null)
  const [renameTitle, setRenameTitle] = useState('')
  const [renaming, setRenaming] = useState(false)
  const [pendingVisibility, setPendingVisibility] = useState<Visibility>('private')
  const [friends, setFriends] = useState<FriendUser[]>([])
  const [shareIds, setShareIds] = useState<number[]>([])
  const [visibilitySaving, setVisibilitySaving] = useState(false)
  const personalBooks = useMemo(() => books.filter((book) => book.is_mine), [books])
  const sharedBooks = useMemo(
    () => books.filter((book) => !book.is_mine && book.visibility !== 'private'),
    [books],
  )

  const libraryBooks = useMemo(() => {
    const keyword = libraryQuery.trim().toLowerCase()
    return personalBooks.filter((book) => {
      if (libraryFilter !== 'all' && book.kind !== libraryFilter) return false
      if (!keyword) return true
      return book.title.toLowerCase().includes(keyword) || (book.subject ?? '').toLowerCase().includes(keyword)
    })
  }, [personalBooks, libraryQuery, libraryFilter])

  const wrongBooks = useMemo(
    () => books.filter((book) => book.wrong_count > 0).sort((a, b) => b.wrong_count - a.wrong_count),
    [books],
  )

  useEffect(() => {
    let alive = true
    const load = async () => {
      setLoading(true)
      setError(null)
      try {
        const next = await api.overview()
        if (alive) setOverview(next)
      } catch (err) {
        if (alive) setError(messageOf(err))
      } finally {
        if (alive) setLoading(false)
      }
    }
    void load()
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    let alive = true
    void api
      .friends()
      .then((payload) => {
        if (alive) setFriends(payload.friends)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  const trackedDays = overview?.calendar_days ?? []
  const trackedSet = useMemo(() => new Set(trackedDays), [trackedDays])
  const todayKey = useMemo(() => dateKey(new Date()), [])
  const [activeMonthDate, setActiveMonthDate] = useState(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), 1)
  })
  const activeMonthKey = `${activeMonthDate.getFullYear()}-${pad(activeMonthDate.getMonth() + 1)}`
  const activeMonthCount = trackedDays.filter((day) => day.startsWith(activeMonthKey)).length
  const calendarCells = useMemo(
    () => buildMonthCells(activeMonthDate.getFullYear(), activeMonthDate.getMonth(), trackedSet, todayKey),
    [activeMonthDate, trackedSet, todayKey],
  )

  function shiftMonth(delta: number) {
    setActiveMonthDate((current) => new Date(current.getFullYear(), current.getMonth() + delta, 1))
  }
  const last7 = (overview?.daily ?? []).slice(-7)
  const maxDailyCount = Math.max(1, ...last7.map((day) => day.count))
  const activeDays = last7.filter((day) => day.count > 0 || day.answered > 0)
  const latestDay = last7[last7.length - 1]


  async function refreshAll() {
    if (refreshing) return
    setRefreshing(true)
    let failed = false
    try {
      const next = await api.overview()
      setOverview(next)
      setError(null)
    } catch (err) {
      failed = true
      notify(messageOf(err), 'error')
    }
    try {
      await onRefresh()
    } catch (err) {
      failed = true
      notify(messageOf(err), 'error')
    }
    if (!failed) notify('统计与资料库已刷新', 'success')
    setRefreshing(false)
  }

  async function retryLoad() {
    setLoading(true)
    setError(null)
    try {
      setOverview(await api.overview())
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setLoading(false)
    }
  }

  async function openVisibility(book: Book) {
    if (!book.is_mine || busyBookId !== null) return
    setVisibilityBook(book)
    setPendingVisibility(book.visibility)
    setShareIds(book.shared_user_ids ?? [])
    if (friends.length === 0) {
      try {
        const payload = await api.friends()
        setFriends(payload.friends)
      } catch {
        /* 好友列表拉取失败时仍可切私有/全站共享 */
      }
    }
  }

  function openRename(book: Book) {
    if (!book.is_mine) return
    setRenameBook(book)
    setRenameTitle(book.title)
  }

  async function saveRename() {
    if (!renameBook || renaming) return
    const title = renameTitle.trim()
    if (!title) {
      notify('书名不能为空', 'error')
      return
    }
    if (title.length > 120) {
      notify('书名最多 120 个字符', 'error')
      return
    }
    setRenaming(true)
    try {
      await api.renameBook(renameBook.id, title)
      setRenameBook(null)
      await onRefresh()
      notify('书名已修改', 'success')
    } catch (err) {
      notify(messageOf(err), 'error')
    } finally {
      setRenaming(false)
    }
  }

  async function saveVisibility(next: Visibility) {
    if (!visibilityBook || visibilitySaving) return
    if (next === 'group' && shareIds.length === 0) {
      notify('团体共享至少要选一位好友', 'error')
      return
    }
    setVisibilitySaving(true)
    try {
      await api.updateBookVisibility(
        visibilityBook.id,
        next,
        next === 'group' ? shareIds : null,
      )
      setVisibilityBook(null)
      await onRefresh()
      notify(
        next === 'group' ? '已设为团体共享' : next === 'shared' ? '已设为全站共享' : '已设为私有',
        'success',
      )
    } catch (err) {
      notify(messageOf(err), 'error')
    } finally {
      setVisibilitySaving(false)
    }
  }

  async function deleteBook(book: Book) {
    if (!book.is_mine || deletingId !== null) return
    setDeletingId(book.id)
    try {
      await api.deleteBook(book.id)
      setConfirmDeleteId(null)
      try {
        await onRefresh()
      } catch {
        notify('已删除，但列表刷新失败，请下拉重试', 'error')
        return
      }
      notify(`已删除《${book.title}》`, 'success')
    } catch (err) {
      notify(messageOf(err), 'error')
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div className="mx-auto flex h-[100dvh] max-w-4xl flex-col overflow-hidden px-4 pb-[calc(74px+env(safe-area-inset-bottom))] pt-3 compact:!pt-2 sm:px-6">
      <div className="flex shrink-0 items-center justify-between gap-3">
        <BackButton onClick={onBack} label="更多" />
        <button
          type="button"
          onClick={() => void refreshAll()}
          disabled={refreshing || loading}
          aria-label="刷新统计与资料库"
          className="btn-ghost !h-10 !w-10 shrink-0 !rounded-full !p-0"
        >
          {refreshing || loading ? <Loader2 size={16} className="animate-spin text-gold" /> : <RefreshCw size={16} />}
        </button>
      </div>

      <header className="mt-2 shrink-0 compact:!mt-1">
        <h1 className="font-display text-[26px] leading-tight tracking-wide text-ink-100 compact:!text-[22px] sm:text-[32px]">
          {tab === 'overview' ? '我的错题本' : tab === 'calendar' ? '学习统计与打卡日历' : '资料库管理'}
        </h1>
      </header>

      {loading && !overview ? (
        <div className="glass-dense mt-4">
          <LoadingBlock hint="正在汇总学习数据…" />
        </div>
      ) : error && !overview ? (
        <ErrorBlock message={error} onRetry={() => void retryLoad()} />
      ) : overview ? (
        <div className="mt-3 flex-1 overflow-y-auto no-scrollbar compact:!mt-2">
        <>
          {tab === 'overview' ? (
          <div className="space-y-2.5 compact:!space-y-2">
          <section className="glass-dense p-3 compact:!p-2.5 sm:p-5">
            <div className="mb-2 flex items-end justify-between gap-3">
              <h2 className="section-title">错题分布</h2>
              <span className="shrink-0 text-[11px] tabular-nums text-white/70">共 {overview.total_wrong} 题 · {wrongBooks.length} 本</span>
            </div>
            {wrongBooks.length ? (
              <div className="space-y-2">
                {wrongBooks.map((book) => (
                  <div key={book.id} className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="min-w-0 truncate text-[13px] text-ink-100" title={book.title}>{book.title}</p>
                      <span className="shrink-0 text-[10px] tabular-nums text-white/60">共 {book.wrong_count} 题</span>
                    </div>
                    <p className="mt-0.5 truncate text-[10px] text-white/60">
                      {book.subject}
                    </p>
                    <div className="mt-2 grid grid-cols-5 gap-1">
                      {QUESTION_TYPES.map((type) => {
                        const count = Number(book.wrong_by_type?.[type] ?? 0)
                        return (
                          <button
                            key={type}
                            type="button"
                            disabled={count === 0}
                            title={count > 0 ? `复习${MODE_META[type].label}错题` : `暂无${MODE_META[type].label}错题`}
                            onClick={() => onStartReview(book.id, book.title, type)}
                            className={`flex flex-col items-center gap-0.5 rounded-lg border px-1 py-1 transition-colors ${
                              count > 0
                                ? 'border-wrong-border/30 bg-wrong-bg/50 text-wrong-text hover:border-wrong-border/60'
                                : 'cursor-default border-white/[0.06] bg-white/[0.02] text-white/25'
                            }`}
                          >
                            <span className="text-[9px] leading-none">{MODE_META[type].short}</span>
                            <span className="font-display text-[15px] leading-none tabular-nums">{count}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-white/10 px-3 py-5 text-center text-[11.5px] text-white/70">
                还没有错题，继续刷题就会自动沉淀到这里。
              </p>
            )}
          </section>
          </div>
          ) : null}

          {tab === 'calendar' ? (
          <section className="glass-dense p-3 compact:!p-2.5 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-gold/25 bg-gold/[0.08] text-gold">
                  <CalendarDays size={15} />
                </span>
                <div>
                  <h2 className="font-display text-[17px] leading-5 tracking-wide text-ink-100 compact:!text-[16px] sm:text-[20px]">打卡日历</h2>
                  <div className="mt-0.5 flex items-center gap-1">
                    <p className="text-[9.5px] tabular-nums text-white/70">{monthTitle(activeMonthDate)}</p>
                    <button
                      type="button"
                      onClick={() => shiftMonth(-1)}
                      aria-label="上个月"
                      className="flex h-5 w-5 items-center justify-center rounded-md text-ink-500 transition-colors hover:bg-white/[0.06] hover:text-ink-200"
                    >
                      <ChevronLeft size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => shiftMonth(1)}
                      aria-label="下个月"
                      className="flex h-5 w-5 items-center justify-center rounded-md text-ink-500 transition-colors hover:bg-white/[0.06] hover:text-ink-200"
                    >
                      <ChevronRight size={12} />
                    </button>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <span className="rounded-full border border-gold/25 bg-gold/[0.07] px-2 py-0.5 text-[9.5px] text-gold">
                  当月 · {activeMonthCount} 天
                </span>
                <span className="rounded-full border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[9.5px] text-white/70">
                  连续 {overview.streak_days} 天
                </span>
              </div>
            </div>

            <div className="mx-auto mt-2 w-full max-w-xl compact:!mt-1.5">
              <div className="grid grid-cols-7 gap-1 text-center text-[9px] text-white/70">
                {WEEKDAY_LABELS.map((label) => (
                  <span key={label} className="py-0.5">
                    {label}
                  </span>
                ))}
              </div>
              <div className="mt-1 grid grid-cols-7 gap-1">
                {calendarCells.map((cell) => (
                  <div
                    key={cell.key}
                    title={`${cell.key}${cell.checked ? ' · 已学习' : ' · 无记录'}${cell.today ? ' · 今天' : ''}`}
                    aria-label={`${cell.key}${cell.checked ? ' 已打卡' : ' 未打卡'}${cell.today ? '，今天' : ''}`}
                    className={`flex h-8 flex-col items-center justify-center rounded-lg border transition-colors ${
                      cell.outside
                        ? 'border-white/[0.05] bg-transparent text-white/20'
                        : cell.checked
                          ? 'border-gold/40 bg-gold/[0.13] text-gold-soft'
                          : 'border-white/15 bg-black/25 text-white/70'
                    } ${cell.today && !cell.outside ? 'ring-1 ring-inset ring-gold/60' : ''}`}
                  >
                    <span className="text-[9.5px] leading-none tabular-nums">{cell.day}</span>
                    <span
                      className={`mt-1 h-1 w-1 rounded-full ${
                        cell.checked && !cell.outside
                          ? 'bg-gold shadow-[0_0_6px_rgba(212,175,55,0.6)]'
                          : 'bg-transparent'
                      }`}
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-2 border-t border-white/10 pt-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] text-white/70">近 7 天做题量</p>
                <p className="text-[9px] text-white/45">柱：题量</p>
              </div>
              {activeDays.length >= 2 ? (
                <div className="mt-1.5">
                  <div className="relative h-[76px]">
                    <div className="absolute inset-x-0 bottom-0 flex h-full items-end gap-1">
                      {last7.map((day) => (
                        <span
                          key={day.date}
                          title={`${day.date} · ${day.count} 题${day.accuracy === null ? '' : ` · 正确率 ${day.accuracy}%`}`}
                          className={`flex-1 rounded-t-[3px] ${day.count > 0 ? 'bg-gold/35 hover:bg-gold/60' : 'bg-white/[0.06]'}`}
                          style={{ height: day.count > 0 ? `${Math.max(6, (day.count / maxDailyCount) * 68)}px` : '2px' }}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="mt-1 grid grid-cols-7 gap-1 text-center text-[8px] tabular-nums text-white/45">
                    {last7.map((day) => (
                      <span key={day.date}>
                        {Number(day.date.slice(5, 7))}/{Number(day.date.slice(8, 10))}
                      </span>
                    ))}
                  </div>
                </div>
              ) : activeDays.length === 1 ? (
                <p className="mt-1.5 text-[10px] text-white/55">
                  {latestDay?.date.slice(5, 7)}/{latestDay?.date.slice(8, 10)} · {latestDay?.count ?? 0} 题
                  {latestDay?.accuracy === null ? '' : ` · 正确率 ${latestDay.accuracy}%`}
                </p>
              ) : (
                <p className="mt-1.5 text-[10px] text-white/50">还没有做题记录，答几题后这里会出现趋势。</p>
              )}
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2 text-[9px] text-white/70">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-gold" />
                有学习记录
                <span className="ml-2 h-2 w-2 rounded-[2px] border border-gold/50" />
                今天
              </span>
            </div>
          </section>
          ) : null}

          {tab === 'library' ? (
          <section>
            <p className="mb-2 text-[11px] text-white/70">
              我的资料 {libraryBooks.length} 本
              {libraryBooks.length !== personalBooks.length
                ? ` · 共 ${personalBooks.length} 本`
                : ''}
            </p>

            {personalBooks.length === 0 ? (
              <div className="glass-dense flex items-center gap-2.5 px-4 py-5">
                <BookPlus size={17} className="shrink-0 text-gold/70" />
                <p className="text-[12px] text-white/60">还没有资料</p>
              </div>
            ) : (
              <>
                <div className="mb-2 flex items-center gap-1.5">
                  <div className="relative min-w-0 flex-1">
                    <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
                    <input
                      value={libraryQuery}
                      onChange={(event) => setLibraryQuery(event.target.value)}
                      className="input-dark !py-2 !pl-8 text-[12.5px]"
                      placeholder="搜索我的资料"
                      aria-label="搜索个人资料书"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={(event) => {
                      if (filterAnchor) {
                        setFilterAnchor(null)
                        return
                      }
                      const rect = event.currentTarget.getBoundingClientRect()
                      setFilterAnchor({ top: rect.top, bottom: rect.bottom, right: rect.right })
                    }}
                    aria-label="筛选资料"
                    aria-expanded={filterAnchor !== null}
                    title="筛选资料"
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-colors ${
                      libraryFilter !== 'all'
                        ? 'border-gold/50 bg-gold/[0.08] text-gold'
                        : 'border-white/10 bg-white/[0.03] text-white/55 hover:text-gold'
                    }`}
                  >
                    <SlidersHorizontal size={15} />
                  </button>
                </div>
                {libraryBooks.length === 0 ? (
                  <p className="rounded-2xl border border-dashed border-white/10 px-4 py-6 text-center text-[11.5px] leading-5 text-white/70">
                    没有符合筛选的资料，换一个类型或关键词试试。
                  </p>
                ) : (
                  <div className="space-y-2">
                    {libraryBooks.map((book, index) => (
                      <BookRow
                        key={book.id}
                        book={book}
                        index={index}
                        sharedNames={(book.shared_user_ids ?? [])
                          .map((id) => {
                            const friend = friends.find((item) => item.id === id)
                            return friend?.alias || friend?.username || ''
                          })
                          .filter(Boolean)}
                        busy={busyBookId === book.id}
                        onOpenVisibility={() => void openVisibility(book)}
                        onOpenRename={() => openRename(book)}
                        confirmingDelete={confirmDeleteId === book.id}
                        deleting={deletingId === book.id}
                        onRequestDelete={() =>
                          setConfirmDeleteId((current) => (current === book.id ? null : book.id))
                        }
                        onCancelDelete={() => setConfirmDeleteId(null)}
                        onDelete={() => void deleteBook(book)}
                      />
                    ))}
                  </div>
                )}
              </>
            )}

            {sharedBooks.length > 0 && libraryFilter === 'all' ? (
              <div className="mt-4">
                <p className="mb-2 text-[11px] text-white/70">共享资料 {sharedBooks.length} 本</p>
                <div className="space-y-2">
                  {sharedBooks.map((book, index) => (
                    <BookRow key={book.id} book={book} index={index} busy={false} />
                  ))}
                </div>
              </div>
            ) : null}
          </section>
          ) : null}
        </>
        </div>
      ) : null}

      <AnimatePresence>
        {filterAnchor
          ? (() => {
              const width = 190
              const left = Math.max(
                12,
                Math.min(filterAnchor.right - width, window.innerWidth - width - 12),
              )
              return (
                <motion.div
                  key="library-filter"
                  className="fixed inset-0 z-50"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.12 }}
                  onClick={() => setFilterAnchor(null)}
                >
                  <motion.div
                    className="absolute origin-top-right overflow-hidden rounded-2xl border border-white/12 bg-[#121316]/95 p-2 shadow-2xl backdrop-blur-xl"
                    style={{ top: filterAnchor.bottom + 8, left, width }}
                    initial={{ opacity: 0, y: -8, scale: 0.95 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.97 }}
                    transition={{ duration: 0.16, ease: 'easeOut' }}
                    onClick={(event) => event.stopPropagation()}
                  >
                    <p className="px-1 pb-1.5 text-[9.5px] uppercase tracking-[0.16em] text-white/35">
                      按类型筛选
                    </p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          ['all', '全部'],
                          ['真题', '真题'],
                          ['模拟题', '模拟题'],
                          ['练习题', '练习题'],
                        ] as ['all' | BookKind, string][]
                      ).map(([key, label]) => {
                        const active = libraryFilter === key
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => {
                              setLibraryFilter(key)
                              setFilterAnchor(null)
                            }}
                            className={`rounded-xl border px-2 py-2 text-[11px] transition-colors ${
                              active
                                ? key === 'all'
                                  ? 'border-white/25 bg-white/[0.08] text-ink-100'
                                  : 'border-gold/50 bg-gold/[0.10] text-gold'
                                : 'border-white/10 bg-white/[0.02] text-white/55 hover:bg-white/[0.05] hover:text-white/80'
                            }`}
                          >
                            {label}
                          </button>
                        )
                      })}
                    </div>
                    {libraryFilter !== 'all' ? (
                      <button
                        type="button"
                        onClick={() => {
                          setLibraryFilter('all')
                          setFilterAnchor(null)
                        }}
                        className="mt-1.5 w-full rounded-lg px-2 py-1.5 text-[10px] text-white/40 transition-colors hover:bg-white/[0.05] hover:text-white/70"
                      >
                        清除筛选
                      </button>
                    ) : null}
                  </motion.div>
                </motion.div>
              )
            })()
          : null}
      </AnimatePresence>

      <Modal
        open={renameBook !== null}
        onClose={() => {
          if (!renaming) setRenameBook(null)
        }}
        title="修改书名"
        width="max-w-sm"
        align="center"
      >
        <label className="block text-[10px] uppercase tracking-[0.16em] text-white/40" htmlFor="book-title">
          书名
        </label>
        <input
          id="book-title"
          autoFocus
          value={renameTitle}
          onChange={(event) => setRenameTitle(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void saveRename()
          }}
          maxLength={120}
          className="input-dark mt-2 text-[13px]"
          placeholder="输入新的书名"
        />
        <p className="mt-1.5 text-[10px] text-white/35">1~120 个字符，保存后立即生效。</p>
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={() => setRenameBook(null)}
            disabled={renaming}
            className="btn-ghost flex-1 !py-2.5 text-[12px] disabled:opacity-50"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void saveRename()}
            disabled={renaming || !renameTitle.trim()}
            className="btn-gold flex-1 !py-2.5 text-[12px] disabled:opacity-50"
          >
            {renaming ? <Loader2 size={13} className="animate-spin" /> : null}
            保存
          </button>
        </div>
      </Modal>

      {visibilityBook ? (
        <VisibilitySheet
          book={visibilityBook}
          value={pendingVisibility}
          friends={friends}
          shareIds={shareIds}
          saving={visibilitySaving}
          onChange={setPendingVisibility}
          onToggleFriend={(friendId) =>
            setShareIds((current) =>
              current.includes(friendId)
                ? current.filter((id) => id !== friendId)
                : [...current, friendId],
            )
          }
          onClose={() => setVisibilityBook(null)}
          onSave={(next) => void saveVisibility(next)}
        />
      ) : null}
    </div>
  )
}

function BookRow({
  book,
  index,
  busy,
  sharedNames = [],
  onOpenVisibility,
  onOpenRename,
  confirmingDelete = false,
  deleting = false,
  onRequestDelete,
  onCancelDelete,
  onDelete,
}: {
  book: Book
  index: number
  busy: boolean
  sharedNames?: string[]
  onOpenVisibility?: () => void
  onOpenRename?: () => void
  confirmingDelete?: boolean
  deleting?: boolean
  onRequestDelete?: () => void
  onCancelDelete?: () => void
  onDelete?: () => void
}) {
  const total = book.counts_by_type.total
  const percent = total > 0 ? Math.min(100, Math.round((book.mastered_count / total) * 100)) : 0
  const shared = book.visibility === 'shared'
  const group = book.visibility === 'group'
  const visibilityLabel = shared ? '共享' : group ? '团体' : '私有'
  const VisibilityIcon = shared ? Globe2 : group ? Users : Lock
  const editable = Boolean(book.is_mine && onOpenVisibility)
  const statusTone = VISIBILITY_TONES[book.visibility]

  return (
    <motion.article
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, delay: Math.min(index, 6) * 0.03 }}
      className="glass-dense p-3 sm:p-4"
    >
      <div className="flex items-start gap-2.5">
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-display text-[15px] leading-5 text-ink-100" title={book.title}>
            {book.title}
          </h3>
          {!book.is_mine ? (
            <p className="mt-1 truncate text-[10px] text-white/50">
              来自 {book.owner_name || '其他研友'}
            </p>
          ) : null}
          {group && book.is_mine ? (
            <p className="mt-1 truncate text-[9.5px] text-[#7FB5FF]/80">
              {sharedNames.length > 0
                ? '共享给 ' + sharedNames.join('、')
                : '共享给 ' + (book.shared_count ?? 0) + ' 位好友'}
            </p>
          ) : null}
          <p className="mt-1 truncate text-[10.5px] text-white/70">
            {book.subject} · 总题 <span className="tabular-nums text-ink-200">{total}</span> · 掌握{' '}
            <span className="tabular-nums text-correct-text">{book.mastered_count}</span> · 错题{' '}
            <span className="tabular-nums text-wrong-text">{book.wrong_count}</span>
          </p>
          <div className="mt-2 flex items-center gap-2">
            <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-white/[0.07]">
              <motion.div
                className="h-full rounded-full bg-gradient-to-r from-gold-dim via-gold to-gold-soft"
                initial={false}
                animate={{ width: `${percent}%` }}
                transition={{ duration: 0.35, ease: 'easeOut' }}
              />
            </div>
            <span className="shrink-0 text-[9.5px] tabular-nums text-white/60">{percent}%</span>
          </div>
        </div>

        {editable ? (
          <div className="flex w-[62px] shrink-0 flex-col gap-1">
            <button
              type="button"
              onClick={onOpenVisibility}
              disabled={busy || deleting}
              title="修改状态与共享"
              className={`flex h-6 w-full items-center justify-center gap-1 rounded-md border text-[9.5px] transition-opacity hover:opacity-80 disabled:opacity-50 ${statusTone.border} ${statusTone.bg} ${statusTone.text}`}
            >
              {busy ? (
                <Loader2 size={10} className="animate-spin" />
              ) : (
                <VisibilityIcon size={10} />
              )}
              {visibilityLabel}
            </button>
            <button
              type="button"
              onClick={onOpenRename}
              disabled={deleting}
              title="修改书名"
              className="flex h-6 w-full items-center justify-center gap-1 rounded-md border border-white/10 bg-white/[0.03] text-[9.5px] text-white/55 transition-colors hover:text-gold disabled:opacity-50"
            >
              <Pencil size={10} />
              改名
            </button>
            <button
              type="button"
              onClick={onRequestDelete}
              disabled={deleting}
              title="删除资料书"
              className={'flex h-6 w-full items-center justify-center gap-1 rounded-md border text-[9.5px] transition-colors disabled:opacity-50 ' + (confirmingDelete ? 'border-wrong-border/50 bg-wrong-bg/40 text-wrong-text' : 'border-white/10 bg-white/[0.03] text-white/55 hover:text-wrong-text')}
            >
              {deleting ? (
                <Loader2 size={10} className="animate-spin" />
              ) : (
                <Trash2 size={10} />
              )}
              删除
            </button>
          </div>
        ) : null}
      </div>

      {confirmingDelete ? (
        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-wrong-border/40 bg-wrong-bg/25 px-3 py-2">
          <p className="min-w-0 truncate text-[10.5px] text-wrong-text">
            删除《{book.title}》{total > 0 ? `，${total} 道题一并删除` : ''}
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onCancelDelete}
              className="rounded-lg border border-white/15 px-2 py-1 text-[10.5px] text-ink-100"
            >
              取消
            </button>
            <button
              type="button"
              onClick={onDelete}
              disabled={deleting}
              className="rounded-lg bg-wrong-text/90 px-2 py-1 text-[10.5px] font-medium text-[#221010] disabled:opacity-60"
            >
              {deleting ? '删除中…' : '删除'}
            </button>
          </div>
        </div>
      ) : null}
    </motion.article>
  )
}


function VisibilitySheet({
  book,
  value,
  friends,
  shareIds,
  saving,
  onChange,
  onToggleFriend,
  onClose,
  onSave,
}: {
  book: Book
  value: Visibility
  friends: FriendUser[]
  shareIds: number[]
  saving: boolean
  onChange: (value: Visibility) => void
  onToggleFriend: (friendId: number) => void
  onClose: () => void
  onSave: (value: Visibility) => void
}) {
  const options: { key: Visibility; title: string; desc: string; icon: typeof Lock }[] = [
    { key: 'private', title: '私有', desc: '只有你自己能看', icon: Lock },
    { key: 'group', title: '团体', desc: '只共享给你选的好友', icon: Users },
    { key: 'shared', title: '共享', desc: '全站所有研友都能看', icon: Globe2 },
  ]
  const current = options.find((option) => option.key === value) ?? options[0]

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm">
      <div className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-white/12 bg-[#121316]/95 shadow-2xl">
        <div className="flex items-start justify-between gap-3 px-4 pb-3 pt-4">
          <div className="min-w-0">
            <p className="text-[9.5px] uppercase tracking-[0.18em] text-white/35">状态与共享</p>
            <h3 className="mt-1 truncate font-display text-[15px] text-ink-100" title={book.title}>
              {book.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-full border border-white/10 bg-black/20 p-1.5 text-white/55 hover:text-gold"
          >
            <X size={14} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-2">
          <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-white/10 bg-black/20 p-1">
            {options.map((option) => {
              const Icon = option.icon
              const active = value === option.key
              const tone = VISIBILITY_TONES[option.key]
              return (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => onChange(option.key)}
                  className={`flex flex-col items-center gap-1 rounded-xl border py-2 transition-colors ${
                    active
                      ? tone.borderStrong + ' ' + tone.bg + ' ' + tone.text
                      : 'border-transparent text-white/50 hover:bg-white/[0.04] hover:text-white/80'
                  }`}
                >
                  <Icon size={15} />
                  <span className="text-[11px]">{option.title}</span>
                </button>
              )
            })}
          </div>
          <p className="mt-1.5 px-1 text-[10px] leading-4 text-white/40">{current.desc}</p>

          {value === 'group' ? (
            <div className="mt-3">
              <div className="mb-1.5 flex items-center justify-between px-1">
                <p className="text-[11px] text-white/70">选择共享好友</p>
                <span className="text-[9.5px] tabular-nums text-white/40">
                  已选 {shareIds.length} 位
                </span>
              </div>
              <FriendPickerList
                friends={friends}
                selected={shareIds}
                onToggle={onToggleFriend}
                heightClass="h-[200px]"
                showCount={false}
              />
            </div>
          ) : null}
        </div>

        <div className="flex gap-2 border-t border-white/10 px-4 py-3">
          <button type="button" onClick={onClose} className="btn-ghost flex-1 !py-2.5 text-[12px]">
            取消
          </button>
          <button
            type="button"
            onClick={() => onSave(value)}
            disabled={saving || (value === 'group' && shareIds.length === 0)}
            className="btn-gold flex-1 !py-2.5 text-[12px] disabled:opacity-50"
          >
            {saving ? <Loader2 size={13} className="animate-spin" /> : null}
            保存
          </button>
        </div>
      </div>
    </div>
  )
}
