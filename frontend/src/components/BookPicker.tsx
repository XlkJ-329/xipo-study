import { useEffect, useMemo, useState } from 'react'
import { ArrowUpDown, BookOpen, Check, Globe2, Lock, Search, Sparkles, Users, X } from 'lucide-react'
import { api } from '../lib/api'
import type { Book, BookKind, BookVoteResult, QuizMode, QuizScope, YearPaper } from '../types'
import { MODE_META, QUESTION_TYPES } from '../types'
import { Modal, Switch, useToast } from './ui'
import { VISIBILITY_TONES } from '../lib/visibilityTone'

const KIND_OPTIONS: BookKind[] = ['真题', '模拟题', '练习题']

/** 共享书、非本人、票数够且好评率低于 50% 视为低好评。 */
function bookKind(book: Book): '真题' | '模拟题' | '练习题' {
  const text = `${book.title} ${book.description}`.toLowerCase()
  if (/模拟/.test(text)) return '模拟题'
  if (/真题|历年|汇编/.test(text)) return '真题'
  return '练习题'
}

function isLowApproval(book: Book): boolean {
  if (book.is_mine || book.visibility !== 'shared') return false
  if (book.likes_count + book.dislikes_count < 3) return false
  return book.approval_rate !== null && book.approval_rate < 50
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return '操作失败，请稍后重试'
}

function paperBreakdown(paper: YearPaper): string {
  return QUESTION_TYPES.map((type) => {
    const count = paper.breakdown?.[type] ?? 0
    return count > 0 ? `${MODE_META[type].short} ${count}` : ''
  })
    .filter(Boolean)
    .join(' · ')
}

const MOCK_RANDOM_LIMIT = 44

type BookSort = 'default' | 'total' | 'rating' | 'newest'
const BOOK_SORTS: Array<{ value: BookSort; label: string }> = [
  { value: 'default', label: '默认' },
  { value: 'total', label: '题量最多' },
  { value: 'rating', label: '好评优先' },
  { value: 'newest', label: '最新添加' },
]

export function BookPicker({
  open,
  mode,
  books,
  initialBookId,
  initialChapterIds = [],
  initialWrongOnly = false,
  allowWrongOnly = true,
  hideIntro = false,
  title,
  confirmLabel = '开始刷题',
  selectOnly = false,
  hideScope = false,
  bookOnly = false,
  initialScope = 'chapter',
  initialYearTag = '',
  onClose,
  onConfirm,
}: {
  open: boolean
  mode: QuizMode
  books: Book[]
  initialBookId: number | null
  initialChapterIds?: number[]
  initialWrongOnly?: boolean
  allowWrongOnly?: boolean
  hideIntro?: boolean
  title?: string
  confirmLabel?: string
  selectOnly?: boolean
  hideScope?: boolean
  bookOnly?: boolean
  initialScope?: QuizScope
  initialYearTag?: string
  onClose: () => void
  onConfirm: (
    book: Book,
    chapterIds: number[],
    wrongOnly: boolean,
    extra?: { scope: QuizScope; yearTag: string },
  ) => void
}) {
  const { notify } = useToast()
  const firstBookId = useMemo(() => {
    if (initialBookId && books.some((book) => book.id === initialBookId)) return initialBookId
    return books[0]?.id ?? null
  }, [books, initialBookId])
  const [selectedId, setSelectedId] = useState<number | null>(firstBookId)
  const [chapterIds, setChapterIds] = useState<number[]>(initialChapterIds)
  const [wrongOnly, setWrongOnly] = useState(initialWrongOnly)
  const [searchTerm, setSearchTerm] = useState('')
  const [sortBy, setSortBy] = useState<BookSort>('default')
  const [schoolFilter, setSchoolFilter] = useState<string>('all')
  const [subjectFilter, setSubjectFilter] = useState<string>('all')
  const [kindFilter, setKindFilter] = useState<BookKind | 'all'>('all')
  const [hideLowApproval, setHideLowApproval] = useState(true)
  const [onlyMine, setOnlyMine] = useState(false)
  const [scope, setScope] = useState<QuizScope>(initialScope)
  const [yearTag, setYearTag] = useState(initialYearTag)
  const [voteOverrides, setVoteOverrides] = useState<Record<number, BookVoteResult>>({})
  const [years, setYears] = useState<YearPaper[] | null>(null)
  const [yearsLoading, setYearsLoading] = useState(false)
  const [yearsError, setYearsError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setSelectedId(firstBookId)
    setChapterIds(initialChapterIds)
    setWrongOnly(initialWrongOnly)
    setSearchTerm('')
    setSortBy('default')
    setSchoolFilter('all')
    setSubjectFilter('all')
    setKindFilter('all')
    setHideLowApproval(true)
    setOnlyMine(false)
    setScope(initialScope)
    setYearTag(initialYearTag)
    setYears(null)
    setYearsError(null)
    // 只在打开时恢复一次，后续由用户操作驱动
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, firstBookId])

  const mergedBooks = useMemo(
    () =>
      books.map((book) => {
        const override = voteOverrides[book.id]
        return override ? { ...book, ...override } : book
      }),
    [books, voteOverrides],
  )

  // 第一层院校、第二层类型，再叠加搜索与低好评隐藏。
  const schoolOptions = useMemo(() => {
    const values = new Set<string>()
    for (const book of mergedBooks) {
      const school = (book.school ?? '').trim()
      if (school) values.add(school)
    }
    return Array.from(values)
  }, [mergedBooks])

  const subjectOptions = useMemo(() => {
    const values = new Set<string>()
    for (const book of mergedBooks) {
      const subject = (book.subject ?? '').trim()
      if (subject) values.add(subject)
    }
    return Array.from(values)
  }, [mergedBooks])

  const filteredBooks = useMemo(() => {
    const keyword = searchTerm.trim().toLowerCase()
    return mergedBooks.filter((book) => {
      if (onlyMine && !book.is_mine) return false
      if (books.length > 3 && hideLowApproval && isLowApproval(book)) return false
      if (schoolFilter !== 'all' && (book.school ?? '通用') !== schoolFilter) return false
      if (subjectFilter !== 'all' && (book.subject ?? '').trim() !== subjectFilter) return false
      if (kindFilter !== 'all' && (book.kind ?? '真题') !== kindFilter) return false
      if (!keyword) return true
      return (
        book.title.toLowerCase().includes(keyword) ||
        (book.subject ?? '').toLowerCase().includes(keyword)
      )
    })
  }, [mergedBooks, hideLowApproval, onlyMine, searchTerm, schoolFilter, subjectFilter, kindFilter])

  const sortedBooks = useMemo(() => {
    const list = [...filteredBooks]
    if (sortBy === 'total') {
      list.sort((a, b) => b.counts_by_type.total - a.counts_by_type.total || b.id - a.id)
    } else if (sortBy === 'rating') {
      list.sort(
        (a, b) =>
          (b.approval_rate ?? -1) - (a.approval_rate ?? -1) ||
          b.counts_by_type.total - a.counts_by_type.total ||
          b.id - a.id,
      )
    } else if (sortBy === 'newest') {
      list.sort((a, b) => b.id - a.id)
    }
    return list
  }, [filteredBooks, sortBy])

  const selectedBook = mergedBooks.find((book) => book.id === selectedId) ?? null
  const selectedVisible = filteredBooks.some((book) => book.id === selectedBook?.id)
  const modeMeta = MODE_META[mode]

  const typeTotal = selectedBook && mode !== 'mock' ? selectedBook.counts_by_type[mode] : 0
  const selectedChapterTotal = selectedBook
    ? selectedBook.chapters
        .filter((chapter) => chapterIds.includes(chapter.id))
        .reduce((sum, chapter) => sum + chapter.question_count, 0)
    : 0
  const mockRandomTotal = selectedBook ? Math.min(MOCK_RANDOM_LIMIT, selectedBook.counts_by_type.total) : 0
  const selectedYearPaper = years?.find((paper) => paper.year_tag === yearTag) ?? null
  const hasChapters = Boolean(selectedBook?.chapters.length)
  // 「按章节」里不再藏「整本」入口：没选章节时，首页切换器按整本计数，刷题页的章节选择器要求先选章节。
  const needsChapterPick = !selectOnly && !hideScope && !bookOnly && mode !== 'mock' && scope === 'chapter' && hasChapters
  const totalSelected = !selectedBook
    ? 0
    : bookOnly
      ? selectedBook.counts_by_type.total
      : mode === 'mock'
      ? selectedYearPaper
        ? selectedYearPaper.total
        : mockRandomTotal
      : scope === 'all_random' && !hideScope
        ? typeTotal
        : chapterIds.length
          ? selectedChapterTotal
          : hideScope || !hasChapters
            ? selectedBook.counts_by_type.total
            : 0
  const canConfirm = Boolean(selectedBook) && (!needsChapterPick || chapterIds.length > 0)

  const yearsBookId = mode === 'mock' ? selectedBook?.id ?? null : null

  useEffect(() => {
    if (!open || yearsBookId === null) return
    let cancelled = false
    setYears(null)
    setYearsError(null)
    setYearsLoading(true)
    api
      .bookYears(yearsBookId)
      .then((list) => {
        if (cancelled) return
        setYears(list)
        setYearTag((previous) =>
          previous && list.some((paper) => paper.year_tag === previous) ? previous : '',
        )
      })
      .catch((error) => {
        if (cancelled) return
        setYears([])
        setYearTag('')
        setYearsError(errorText(error))
      })
      .finally(() => {
        if (!cancelled) setYearsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, yearsBookId])

  function pickBook(book: Book) {
    if (book.id === selectedId) return
    setSelectedId(book.id)
    setChapterIds([])
    setWrongOnly(false)
    if (mode === 'mock') setYearTag('')
  }

  function toggleOnlyMine(next: boolean) {
    setOnlyMine(next)
    if (!next) return
    const owned = mergedBooks.filter((book) => book.is_mine)
    if (owned.length === 0 || owned.some((book) => book.id === selectedId)) return
    setSelectedId(owned[0].id)
    setChapterIds([])
    setWrongOnly(false)
    if (mode === 'mock') setYearTag('')
  }

  function toggleChapter(chapterId: number) {
    setChapterIds((previous) =>
      previous.includes(chapterId) ? previous.filter((id) => id !== chapterId) : [...previous, chapterId],
    )
  }

  async function castVote(book: Book, vote: 1 | -1) {
    const same = book.user_vote === vote
    const snapshot = voteOverrides[book.id]
    const before: BookVoteResult = {
      book_id: book.id,
      likes_count: book.likes_count,
      dislikes_count: book.dislikes_count,
      approval_rate: book.approval_rate,
      user_vote: book.user_vote,
    }
    const likes = Math.max(
      0,
      before.likes_count - (before.user_vote === 1 ? 1 : 0) + (!same && vote === 1 ? 1 : 0),
    )
    const dislikes = Math.max(
      0,
      before.dislikes_count - (before.user_vote === -1 ? 1 : 0) + (!same && vote === -1 ? 1 : 0),
    )
    const voteTotal = likes + dislikes
    setVoteOverrides((previous) => ({
      ...previous,
      [book.id]: {
        book_id: book.id,
        likes_count: likes,
        dislikes_count: dislikes,
        approval_rate: voteTotal > 0 ? Math.round((likes * 100) / voteTotal) : null,
        user_vote: same ? 0 : vote,
      },
    }))
    try {
      const result = await api.voteBook(book.id, vote)
      setVoteOverrides((previous) => ({ ...previous, [book.id]: result }))
    } catch (error) {
      setVoteOverrides((previous) => {
        const next = { ...previous }
        if (snapshot) next[book.id] = snapshot
        else delete next[book.id]
        return next
      })
      notify(errorText(error), 'error')
    }
  }

  function confirm() {
    if (!selectedBook || !canConfirm) return
    if (bookOnly || mode === 'mock') {
      onConfirm(selectedBook, [], false, {
        scope: 'chapter',
        yearTag: mode === 'mock' ? selectedYearPaper?.year_tag ?? '' : '',
      })
      return
    }
    onConfirm(selectedBook, scope === 'all_random' ? [] : chapterIds, wrongOnly, {
      scope,
      yearTag: '',
    })
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title ?? `选择资料 · ${modeMeta.label}`}
      width="max-w-2xl"
      panelClassName="book-picker-panel flex h-[82vh] flex-col !overflow-hidden"
    >
      <div className="flex min-h-0 flex-1 flex-col">
      {!hideIntro ? (
        <p className="-mt-2 mb-4 text-[12px] leading-relaxed text-ink-400">
          <span className={VISIBILITY_TONES.shared.text}>共享</span> 全站可见；<span className={VISIBILITY_TONES.group.text}>团体</span> 仅你和选中的好友；<span className={VISIBILITY_TONES.private.text}>私有</span> 仅你自己。
          {mode === 'mock' ? ' 模拟卷可按年份真题卷或随机组卷。' : ''}
        </p>
      ) : null}

      {books.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/15 px-5 py-10 text-center">
          <BookOpen className="mx-auto text-ink-500" size={26} />
          <p className="mt-3 text-sm text-ink-300">还没有可用的资料书</p>
          <p className="mt-1 text-[12px] text-ink-500">先到「上传资料」新建一本吧。</p>
        </div>
      ) : (
        <>
          {/* 搜索框常驻；书少时只省掉「隐藏低好评」，不省搜索 */}
          <div className="mb-2.5 flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search
                size={13}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500"
              />
              <input
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
                className="input-dark !py-2 !pl-8 !pr-8 text-[12.5px]"
                placeholder="搜索书名 / 学科"
                aria-label="搜索资料书"
              />
              {searchTerm ? (
                <button
                  type="button"
                  aria-label="清空搜索"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-ink-500 transition-colors hover:text-ink-200"
                  onClick={() => setSearchTerm('')}
                >
                  <X size={12} />
                </button>
              ) : null}
            </div>
            <div className="flex shrink-0 flex-col items-end gap-2">
              {books.length > 3 ? (
                <div className="flex items-center gap-1.5">
                  <span className="text-[10.5px] text-ink-400">隐藏低好评</span>
                  <Switch checked={hideLowApproval} onChange={setHideLowApproval} label="隐藏低好评" />
                </div>
              ) : null}
              <div className="flex items-center gap-1.5">
                <span className="text-[10.5px] text-ink-400">只看我的</span>
                <Switch checked={onlyMine} onChange={toggleOnlyMine} label="只看我的" />
              </div>
            </div>
          </div>

          <div className="mb-2.5 space-y-1.5">
            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
              {(['all', ...schoolOptions] as string[]).map((school) => {
                const active = schoolFilter === school
                return (
                  <button
                    key={school}
                    type="button"
                    onClick={() => setSchoolFilter(school)}
                    className={`shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] transition-colors ${
                      active
                        ? 'border-gold/60 bg-gold/[0.1] text-gold-soft'
                        : 'border-white/10 bg-white/[0.03] text-white/55 hover:border-white/20'
                    }`}
                  >
                    {school === 'all' ? '全部院校' : school}
                  </button>
                )
              })}
            </div>
            {subjectOptions.length > 1 ? (
              <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
                {(['all', ...subjectOptions] as string[]).map((subject) => {
                  const active = subjectFilter === subject
                  return (
                    <button
                      key={subject}
                      type="button"
                      onClick={() => setSubjectFilter(subject)}
                      className={`shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] transition-colors ${
                        active
                          ? 'border-gold/60 bg-gold/[0.1] text-gold-soft'
                          : 'border-white/10 bg-white/[0.03] text-white/55 hover:border-white/20'
                      }`}
                    >
                      {subject === 'all' ? '全部学科' : subject}
                    </button>
                  )
                })}
              </div>
            ) : null}
            <div className="flex items-center gap-1.5">
              {(['all', ...KIND_OPTIONS] as (BookKind | 'all')[]).map((kind) => {
                const active = kindFilter === kind
                return (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => setKindFilter(kind)}
                    className={`shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] transition-colors ${
                      active
                        ? 'border-gold/60 bg-gold/[0.1] text-gold-soft'
                        : 'border-white/10 bg-white/[0.03] text-white/55 hover:border-white/20'
                    }`}
                  >
                    {kind === 'all' ? '全部类型' : kind}
                  </button>
                )
              })}
            </div>
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-[10px] tabular-nums text-ink-500">共 {sortedBooks.length} 本</span>
              <label className="flex items-center gap-1.5 text-[10.5px] text-ink-500">
                <ArrowUpDown size={11} className="text-gold/75" />
                排序
                <select
                  value={sortBy}
                  onChange={(event) => setSortBy(event.target.value as BookSort)}
                  className="rounded-lg border border-white/10 bg-[#121316] px-2 py-1 text-[10.5px] text-ink-200 outline-none focus:border-gold/50"
                  aria-label="资料书排序"
                >
                  {BOOK_SORTS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
            {sortedBooks.map((book) => {
              const selected = book.id === selectedId
              const statusTone = VISIBILITY_TONES[book.visibility]
              const likeActive = book.user_vote === 1
              const dislikeActive = book.user_vote === -1
              return (
                <div
                  key={book.id}
                  role="button"
                  tabIndex={0}
                  aria-pressed={selected}
                  onClick={() => pickBook(book)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      pickBook(book)
                    }
                  }}
                  className={`w-full cursor-pointer rounded-xl border px-3 py-2.5 text-left transition-all duration-200 focus:outline-none focus-visible:border-gold/60 ${
                    selected
                      ? 'border-gold/60 bg-gold/[0.07] shadow-gold'
                      : 'border-white/10 bg-white/[0.025] hover:border-white/25 hover:bg-white/[0.04]'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <span
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                        selected ? 'border-gold/40 bg-gold/10 text-gold' : 'border-white/10 text-ink-400'
                      }`}
                    >
                      {selected ? <Check size={15} /> : <BookOpen size={15} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start gap-1.5">
                        <span className="line-clamp-2 min-w-0 flex-1 text-[12.5px] font-medium leading-[18px] text-ink-100">
                          {book.title}
                        </span>
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[9.5px] ${statusTone.border} ${statusTone.bg} ${statusTone.text}`}
                        >
                          {book.visibility === 'shared' ? (
                            <Globe2 size={10} />
                          ) : book.visibility === 'group' ? (
                            <Users size={10} />
                          ) : (
                            <Lock size={10} />
                          )}
                          {book.visibility === 'shared'
                            ? '共享'
                            : book.visibility === 'group'
                              ? '团体'
                              : '私有'}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5">
                        {book.is_mine ? (
                          <span className="shrink-0 rounded-md bg-white/[0.06] px-1 py-0.5 text-[9px] text-ink-400">我的</span>
                        ) : null}
                        <p className="min-w-0 flex-1 truncate text-[9.5px] leading-4 text-ink-500">
                          {book.kind ?? bookKind(book)}·{book.chapters.length}章·{book.counts_by_type.total}题·评分{book.approval_rate === null ? '—' : `${Math.round(book.approval_rate)}%`}
                        </p>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            aria-label={`点赞，当前 ${book.likes_count}`}
                            aria-pressed={likeActive}
                            onClick={(event) => {
                              event.stopPropagation()
                              void castVote(book, 1)
                            }}
                            className={`inline-flex items-center gap-0.5 rounded-full border px-0.5 py-0.5 text-[9px] tabular-nums transition-colors ${
                              likeActive
                                ? 'border-correct-border/50 bg-correct-bg text-correct-text'
                                : 'border-white/10 bg-white/[0.03] text-ink-400 hover:border-white/20 hover:text-ink-200'
                            }`}
                          >
                            <span aria-hidden>👍</span>
                            {book.likes_count}
                          </button>
                          <button
                            type="button"
                            aria-label={`点踩，当前 ${book.dislikes_count}`}
                            aria-pressed={dislikeActive}
                            onClick={(event) => {
                              event.stopPropagation()
                              void castVote(book, -1)
                            }}
                            className={`inline-flex items-center gap-0.5 rounded-full border px-1 py-0.5 text-[9.5px] tabular-nums transition-colors ${
                              dislikeActive
                                ? 'border-wrong-border/50 bg-wrong-bg text-wrong-text'
                                : 'border-white/10 bg-white/[0.03] text-ink-400 hover:border-white/20 hover:text-ink-200'
                            }`}
                          >
                            <span aria-hidden>👎</span>
                            {book.dislikes_count}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="mt-2 grid grid-cols-5 gap-1.5 border-t border-white/[0.06] pt-2">
                    {QUESTION_TYPES.map((type) => {
                      const total = Number(book.counts_by_type[type] ?? 0)
                      const done = Math.max(0, Math.min(total, Number(book.seen_by_type?.[type] ?? 0)))
                      const percent = total > 0 ? Math.round((done * 100) / total) : 0
                      return (
                        <div
                          key={type}
                          className="min-w-0"
                          title={`${MODE_META[type].short} 已做 ${done}/${total} 题`}
                        >
                          <div className="flex items-baseline justify-between gap-0.5 text-[8.5px] leading-none">
                            <span className="truncate text-ink-500">{MODE_META[type].short}</span>
                            <span className="shrink-0 tabular-nums text-ink-400">{done}/{total}</span>
                          </div>
                          <div className="mt-1 h-[3px] overflow-hidden rounded-full bg-white/[0.08]">
                            <div
                              className={`h-full rounded-full ${percent >= 100 ? 'bg-correct-border' : 'bg-gold/65'}`}
                              style={{ width: `${percent}%` }}
                            />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>

          {filteredBooks.length === 0 ? (
            <p className="rounded-xl border border-dashed border-white/10 px-3 py-3 text-[11px] leading-5 text-ink-400">
              {onlyMine && !mergedBooks.some((book) => book.is_mine)
                ? '你还没有上传过资料书，关闭「只看我的」或先去「上传资料」新建一本。'
                : searchTerm.trim() || schoolFilter !== 'all' || subjectFilter !== 'all' || kindFilter !== 'all' || onlyMine
                  ? '没有匹配的资料书，换个筛选条件试试。'
                  : '当前都按低好评隐藏了，关闭「隐藏低好评」可查看。'}
            </p>
          ) : null}

          {selectedBook && !selectedVisible ? (
            <p className="mt-2 text-[10.5px] leading-4 text-ink-500">
              当前《{selectedBook.title}》不在筛选结果中，仍保持选中，可直接开始。
            </p>
          ) : null}

          {selectedBook && !selectOnly && !bookOnly ? (
            <div className="mt-3 space-y-3 rounded-2xl border border-white/10 bg-white/[0.025] p-3.5">
              {mode !== 'mock' ? (
                <>
                  {!hideScope ? (
                    <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-black/20 p-1">
                      <button
                        type="button"
                        aria-pressed={scope === 'chapter'}
                        onClick={() => setScope('chapter')}
                        className={`rounded-lg px-2 py-1.5 text-[11.5px] transition-colors ${
                          scope === 'chapter'
                            ? 'bg-white/[0.08] text-gold-soft shadow-sm'
                            : 'text-ink-400 hover:text-ink-200'
                        }`}
                      >
                        按章节练习
                      </button>
                      <button
                        type="button"
                        aria-pressed={scope === 'all_random'}
                        onClick={() => setScope('all_random')}
                        className={`rounded-lg px-2 py-1.5 text-[11.5px] transition-colors ${
                          scope === 'all_random'
                            ? 'bg-white/[0.08] text-gold-soft shadow-sm'
                            : 'text-ink-400 hover:text-ink-200'
                        }`}
                      >
                        全部随机 · 专项训练
                      </button>
                    </div>
                  ) : null}

                  {!hideScope && scope === 'all_random' ? (
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
                      <p className="text-[11px] leading-5 text-ink-400">
                        打通全书所有章节，随机混合训练该题型
                      </p>
                      <span className="shrink-0 text-[11px] tabular-nums text-ink-300">约 {typeTotal} 题</span>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="text-[12px] text-ink-200">章节范围</p>
                          <p className="mt-0.5 text-[11px] text-ink-500">
                            {hasChapters
                              ? chapterIds.length
                                ? `已选 ${chapterIds.length} 章 · 约 ${totalSelected} 题`
                                : hideScope
                                  ? `整本 · 约 ${totalSelected} 题`
                                  : '请选择章节'
                              : `整本 · 约 ${selectedBook.counts_by_type.total} 题`}
                          </p>
                        </div>
                      </div>
                      {selectedBook.chapters.length ? (
                        <div className="max-h-[18vh] space-y-1.5 overflow-y-auto">
                          {selectedBook.chapters.map((chapter) => {
                            const checked = chapterIds.includes(chapter.id)
                            return (
                              <button
                                key={chapter.id}
                                type="button"
                                onClick={() => toggleChapter(chapter.id)}
                                className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition-colors ${
                                  checked
                                    ? 'border-gold/40 bg-gold/[0.06] text-ink-100'
                                    : 'border-transparent bg-white/[0.02] text-ink-400 hover:bg-white/[0.04]'
                                }`}
                              >
                                <span className="flex items-center gap-2">
                                  <span
                                    className={`flex h-4 w-4 items-center justify-center rounded border ${
                                      checked ? 'border-gold bg-gold text-[#121316]' : 'border-white/20'
                                    }`}
                                  >
                                    {checked ? <Check size={11} strokeWidth={3} /> : null}
                                  </span>
                                  <span className="text-[13px]">{chapter.title}</span>
                                </span>
                                <span className="text-[11px] tabular-nums text-ink-500">{chapter.question_count}</span>
                              </button>
                            )
                          })}
                        </div>
                      ) : (
                        <p className="text-[11px] text-ink-500">该资料暂无章节，默认整本。</p>
                      )}
                    </>
                  )}

                  {allowWrongOnly ? (
                    <div className="flex items-center justify-between gap-4 border-t border-white/[0.06] pt-3">
                      <div>
                        <p className="text-[12px] text-ink-200">仅刷错题</p>
                        <p className="mt-0.5 text-[11px] text-ink-500">只抽错题本中尚未掌握的题</p>
                      </div>
                      <Switch checked={wrongOnly} onChange={setWrongOnly} label="仅刷错题" />
                    </div>
                  ) : null}
                </>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[12px] text-ink-200">选择真题年份卷</p>
                    <span className="text-[11px] tabular-nums text-ink-500">约 {totalSelected} 题</span>
                  </div>

                  {yearsLoading ? (
                    <p className="rounded-xl border border-dashed border-white/10 px-3 py-2.5 text-[11px] text-ink-500">
                      正在读取年份卷…
                    </p>
                  ) : null}

                  {!yearsLoading && years && years.length > 0 ? (
                    <div className="max-h-[22vh] space-y-1.5 overflow-y-auto pr-0.5">
                      {years.map((paper) => {
                        const active = yearTag === paper.year_tag
                        return (
                          <button
                            key={paper.year_tag}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setYearTag(paper.year_tag)}
                            className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition-colors ${
                              active
                                ? 'border-gold/40 bg-gold/[0.06] text-ink-100'
                                : 'border-transparent bg-white/[0.02] text-ink-400 hover:bg-white/[0.04]'
                            }`}
                          >
                            <span className="min-w-0">
                              <span className="block truncate text-[12.5px]">
                                {paper.year_tag}真题卷 · 共 {paper.total} 题
                              </span>
                              {paperBreakdown(paper) ? (
                                <span className="mt-0.5 block truncate text-[10px] text-ink-500">
                                  {paperBreakdown(paper)}
                                </span>
                              ) : null}
                            </span>
                            <span
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                                active ? 'border-gold bg-gold text-[#121316]' : 'border-white/20'
                              }`}
                            >
                              {active ? <Check size={10} strokeWidth={3} /> : null}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  ) : null}

                  {!yearsLoading && years && years.length === 0 ? (
                    <p className="text-[11px] leading-5 text-ink-500">
                      {yearsError
                        ? `年份卷读取失败（${yearsError}），可先随机组卷。`
                        : '该书还没有年份标签，可先随机组卷。'}
                    </p>
                  ) : null}

                  <button
                    type="button"
                    aria-pressed={!yearTag}
                    onClick={() => setYearTag('')}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition-colors ${
                      !yearTag
                        ? 'border-gold/40 bg-gold/[0.06] text-ink-100'
                        : 'border-white/[0.08] bg-white/[0.02] text-ink-400 hover:bg-white/[0.04]'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[12.5px]">随机抽题模拟</span>
                      <span className="mt-0.5 block truncate text-[10px] text-ink-500">
                        跨年份随机 · 约 {mockRandomTotal} 题
                      </span>
                    </span>
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                        !yearTag ? 'border-gold bg-gold text-[#121316]' : 'border-white/20'
                      }`}
                    >
                      {!yearTag ? <Check size={10} strokeWidth={3} /> : null}
                    </span>
                  </button>
                </div>
              )}
            </div>
          ) : null}

          <div className="mt-5 flex items-center justify-between gap-3">
            <div className="hidden items-center gap-1.5 text-[11px] text-ink-500 sm:flex">
              <Sparkles size={12} className="text-gold" />
              {selectOnly
                ? '选中后仅切换当前资料，不会开始刷题'
                : selectedBook
                  ? `当前：${selectedBook.title}${mode === 'mock' && selectedYearPaper ? ` · ${selectedYearPaper.year_tag}` : ''}`
                  : modeMeta.hint}
            </div>
            <div className="flex flex-1 justify-end gap-2 sm:flex-none">
              <button type="button" className="btn-ghost !px-3.5 !py-2.5 text-[13px]" onClick={onClose}>
                取消
              </button>
              <button
                type="button"
                className="btn-primary !px-5 !py-2.5 text-[13px]"
                disabled={!canConfirm}
                onClick={confirm}
              >
                {selectOnly ? '设为当前资料' : confirmLabel}
              </button>
            </div>
          </div>
        </>
      )}
      </div>
    </Modal>
  )
}