import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  BookMarked,
  CalendarDays,
  ChevronRight,
  ExternalLink,
  Info,
  Library,
  ListFilter,
  Shield,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { api } from '../lib/api'
import { useSiteConfig } from '../context/SiteConfigContext'
import { useToast } from './ui'
import { UploadRulesPage } from './UploadRulesPage'
import type { Book, Overview } from '../types'

const ROW =
  'flex w-full items-center gap-3 rounded-2xl border border-white/15 bg-[#121316]/60 px-4 py-3.5 text-left backdrop-blur-md transition-colors hover:bg-[#121316]/70'

export function MorePage({
  onRefresh,
  books,
  overview,
  onWrongBook,
  onStats,
  onLibrary,
  onSettings,
  onOpenAdmin,
}: {
  onRefresh: () => Promise<void>
  books: Book[]
  overview: Overview
  onWrongBook: () => void
  onStats: () => void
  onLibrary: () => void
  onSettings: () => void
  onOpenAdmin?: () => void
}) {
  const { config } = useSiteConfig()
  const [view, setView] = useState<'main' | 'about' | 'rules' | 'removed'>('main')

  if (view === 'removed') return <RemovedQuestions onBack={() => setView('main')} onRefresh={onRefresh} />

  if (view === 'rules') {
    return <UploadRulesPage onBack={() => setView('main')} />
  }

  if (view === 'about') {
    return (
      <div className="mx-auto flex h-[100dvh] w-full max-w-3xl flex-col overflow-hidden px-4 pb-[calc(76px+env(safe-area-inset-bottom))] pt-7 sm:px-6">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setView('main')}
            aria-label="返回"
            className="rounded-full border border-white/15 bg-black/20 p-2 text-ink-300 transition-colors hover:text-gold"
          >
            <ArrowLeft size={16} />
          </button>
          <h1 className="font-display text-[26px] tracking-wide text-ink-100">关于</h1>
        </div>
        <div className="mt-5 flex-1 overflow-y-auto pb-2">
          <div className="rounded-2xl border border-white/12 bg-[#121316]/55 p-4 backdrop-blur-md">
            <p className="text-[13px] font-medium text-ink-100">
              {config.site_name}
              <span className="ml-2 rounded-full border border-gold/30 bg-gold/10 px-2 py-0.5 text-[10px] text-gold">
                v{config.version}
              </span>
            </p>
            <p className="mt-2 text-[12px] leading-6 text-white/70">
              开源自托管的多模态 AI 刷题与题库构建平台：支持上传试卷/习题集提取或教材/讲义智能出题，支持分段处理大文档、AI 独立复核、五种题型交互练习与主观题采分点批改。
            </p>
          </div>

          {config.site_home_url ? (
            <div className="mt-2.5 space-y-1.5 rounded-2xl border border-white/12 bg-[#121316]/55 p-2 backdrop-blur-md">
              <a
                href={config.site_home_url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 rounded-xl px-3 py-3 text-[12px] text-ink-300 transition-colors hover:bg-white/[0.05] hover:text-gold"
              >
                <ExternalLink size={14} className="shrink-0 text-gold/70" />
                {config.site_home_label || config.site_home_url}
              </a>
            </div>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto flex h-[100dvh] w-full max-w-3xl flex-col overflow-hidden px-4 pb-[calc(76px+env(safe-area-inset-bottom))] pt-7 sm:px-6">
      <h1 className="font-display text-[28px] tracking-wide text-ink-100">更多</h1>

      <div className="mt-5 flex-1 overflow-y-auto pb-2">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <button type="button" onClick={onWrongBook} className={ROW}>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-black/15 text-gold">
              <BookMarked size={17} />
            </span>
            <span className="min-w-0 flex-1 text-[13.5px] text-ink-100">我的错题本</span>
            <span className="text-[10.5px] tabular-nums text-white/70">{overview.total_wrong} 题</span>
            <ChevronRight size={14} className="shrink-0 text-ink-500" />
          </button>

          <button type="button" onClick={() => setView('removed')} className={ROW}>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-black/15 text-gold">
              <Trash2 size={17} />
            </span>
            <span className="min-w-0 flex-1 text-[13.5px] text-ink-100">已删除的题目</span>
            <ChevronRight size={14} className="shrink-0 text-ink-500" />
          </button>

          <button type="button" onClick={onStats} className={ROW}>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-black/15 text-[#7ED9B4]">
              <CalendarDays size={17} />
            </span>
            <span className="min-w-0 flex-1 text-[13.5px] text-ink-100">学习统计与打卡日历</span>
            <span className="text-[10.5px] tabular-nums text-white/70">{overview.streak_days} 天</span>
            <ChevronRight size={14} className="shrink-0 text-ink-500" />
          </button>

          <button type="button" onClick={onLibrary} className={ROW}>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-black/15 text-[#9CC7FF]">
              <Library size={17} />
            </span>
            <span className="min-w-0 flex-1 text-[13.5px] text-ink-100">资料库管理</span>
            <span className="text-[10.5px] tabular-nums text-white/70">
              {books.filter((book) => book.is_mine).length} 本
            </span>
            <ChevronRight size={14} className="shrink-0 text-ink-500" />
          </button>

          <button type="button" onClick={() => setView('rules')} className={ROW}>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-black/15 text-[#E3A9FF]">
              <ListFilter size={17} />
            </span>
            <span className="min-w-0 flex-1 text-[13.5px] text-ink-100">上传规则</span>
            <ChevronRight size={14} className="shrink-0 text-ink-500" />
          </button>

          <button type="button" onClick={onSettings} className={ROW}>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-black/15 text-[#F2B880]">
              <SlidersHorizontal size={17} />
            </span>
            <span className="min-w-0 flex-1 text-[13.5px] text-ink-100">学习偏好设置</span>
            <ChevronRight size={14} className="shrink-0 text-ink-500" />
          </button>

          {config.admin_enabled && onOpenAdmin ? (
            <button type="button" onClick={onOpenAdmin} className={ROW}>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-black/15 text-gold">
                <Shield size={17} />
              </span>
              <span className="min-w-0 flex-1 text-[13.5px] text-ink-100">管理后台</span>
              <span className="text-[10px] text-white/45">/admin</span>
              <ChevronRight size={14} className="shrink-0 text-ink-500" />
            </button>
          ) : null}

          <button type="button" onClick={() => setView('about')} className={ROW}>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-black/15 text-[#C9B6FF]">
              <Info size={17} />
            </span>
            <span className="min-w-0 flex-1 text-[13.5px] text-ink-100">关于</span>
            <ChevronRight size={14} className="shrink-0 text-ink-500" />
          </button>
        </div>
      </div>
    </div>
  )
}

function RemovedQuestions({ onBack, onRefresh }: { onBack: () => void; onRefresh: () => Promise<void> }) {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof api.removedQuestions>> | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useState('')
  const { notify } = useToast()
  useEffect(() => {
    if (failed) return
    let alive = true
    api
      .removedQuestions()
      .then((data) => {
        if (alive) setRows(data)
      })
      .catch(() => {
        if (alive) setFailed(true)
      })
    return () => {
      alive = false
    }
  }, [failed])

  async function restore(id: number) {
    setBusy(id)
    try {
      await api.setRemoved(id, false)
      setRows((old) => old?.filter((row) => row.id !== id) ?? [])
      notify('已恢复到我的题库', 'success')
      void onRefresh().catch(() => notify('题数更新失败，请刷新页面', 'error'))
    } catch {
      notify('恢复失败，请重试', 'error')
    } finally {
      setBusy(null)
    }
  }

  const matches = rows?.filter((row) =>
    [row.book, row.chapter, row.text].some((t) => t.includes(query.trim())),
  )
  return (
    <div className="mx-auto flex h-[100dvh] w-full max-w-3xl flex-col px-4 pb-[calc(76px+env(safe-area-inset-bottom))] pt-7 sm:px-6">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="返回"
          className="rounded-full border border-white/15 bg-black/20 p-2 text-ink-300"
        >
          <ArrowLeft size={16} />
        </button>
        <h1 className="font-display text-2xl text-ink-100">已删除的题目</h1>
      </div>
      {!!rows?.length && (
        <input
          type="search"
          className="mt-4 rounded-xl border border-white/15 bg-black/30 px-4 py-3 text-sm text-ink-100"
          placeholder="搜索资料书、章节或题目"
          aria-label="搜索已删除的题目"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      <div className="mt-4 flex-1 space-y-3 overflow-y-auto text-sm text-ink-200">
        {failed ? (
          <button type="button" onClick={() => setFailed(false)}>
            加载失败，点击重试
          </button>
        ) : !rows ? (
          '加载中…'
        ) : !rows.length ? (
          '暂无已删除的题目'
        ) : !matches?.length ? (
          '没有匹配的题目'
        ) : null}
        {matches?.map((row) => (
          <div key={row.id} className={ROW}>
            <div className="min-w-0 flex-1 break-words">
              <p className="mb-1 text-xs text-gold">
                {row.book} · {row.chapter}
              </p>
              <p className="whitespace-pre-wrap leading-6">{row.text}</p>
            </div>
            <button
              type="button"
              className="btn-ghost shrink-0 !px-3 !py-2"
              disabled={busy !== null}
              onClick={() => void restore(row.id)}
            >
              {busy === row.id ? '恢复中…' : '恢复'}
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
