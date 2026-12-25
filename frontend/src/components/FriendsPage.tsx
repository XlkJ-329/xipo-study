import { useCallback, useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Check,
  ChevronDown,
  Copy,
  Inbox,
  Loader2,
  MoreHorizontal,
  Pencil,
  Search,
  Sparkles,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { api } from '../lib/api'
import type {
  FriendRequest,
  FriendSearchResult,
  FriendsPayload,
  FriendUser,
  User,
} from '../types'
import { Modal, useToast } from './ui'

type Tab = 'feed' | 'friends'

function Avatar({ name, avatar, size = 'md' }: { name: string; avatar?: string; size?: 'md' | 'lg' }) {
  const cls = size === 'lg' ? 'h-11 w-11 text-[16px]' : 'h-10 w-10 text-[15px]'
  if (avatar) {
    return <img src={avatar} alt="" className={`${cls} shrink-0 rounded-full object-cover`} />
  }
  return (
    <span
      className={`flex ${cls} shrink-0 items-center justify-center rounded-full border border-gold/25 bg-gold/[0.08] font-display text-gold`}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  )
}

function RequestRow({
  request,
  incoming,
  busy,
  onAccept,
  onReject,
}: {
  request: FriendRequest
  incoming: boolean
  busy: boolean
  onAccept?: () => void
  onReject?: () => void
}) {
  const outgoingStatus =
    request.status === 'accepted'
      ? {
          text: '对方已同意',
          className: 'border-correct-text/30 bg-correct-bg/30 text-correct-text',
        }
      : request.status === 'rejected'
        ? {
            text: '对方已拒绝',
            className: 'border-wrong-border/40 bg-wrong-bg/30 text-wrong-text',
          }
        : {
            text: '等待对方同意',
            className: 'border-white/10 bg-white/[0.03] text-white/45',
          }
  const displayName = request.user.alias || request.user.username
  return (
    <div className="glass-dense flex items-center gap-3 px-3.5 py-3">
      <Avatar name={displayName} avatar={request.user.avatar} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] text-ink-100">{displayName}</p>
        <p className="mt-0.5 truncate text-[10px] tabular-nums text-white/55">
          {request.user.alias ? request.user.username + ' · ' : ''}ID {request.user.public_id}
        </p>
      </div>
      {incoming ? (
        <div className="flex shrink-0 gap-1.5">
          <button
            type="button"
            onClick={onAccept}
            disabled={busy}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-correct-text/30 bg-correct-bg/40 text-correct-text transition-colors hover:bg-correct-bg/60 disabled:opacity-50"
            aria-label="同意"
            title="同意"
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Check size={15} />}
          </button>
          <button
            type="button"
            onClick={onReject}
            disabled={busy}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-white/50 transition-colors hover:text-wrong-text disabled:opacity-50"
            aria-label="拒绝"
            title="拒绝"
          >
            <X size={15} />
          </button>
        </div>
      ) : (
        <span
          className={'shrink-0 rounded-full border px-2 py-0.5 text-[9.5px] ' + outgoingStatus.className}
        >
          {outgoingStatus.text}
        </span>
      )}
    </div>
  )
}

export function FriendsPage({
  user,
  onIncomingCountChange,
}: {
  user: User
  onIncomingCountChange?: (count: number) => void
}) {
  const { notify } = useToast()
  const [tab, setTab] = useState<Tab>('feed')
  const [data, setData] = useState<FriendsPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [panel, setPanel] = useState<'add' | 'requests' | null>(null)
  const [menu, setMenu] = useState<{
    friend: FriendUser
    anchor: { top: number; bottom: number; right: number }
  } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [showHandled, setShowHandled] = useState(false)
  const [aliasFriend, setAliasFriend] = useState<FriendUser | null>(null)
  const [aliasValue, setAliasValue] = useState('')
  const [aliasSaving, setAliasSaving] = useState(false)

  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [result, setResult] = useState<FriendSearchResult | null>(null)
  const [searchError, setSearchError] = useState('')

  const myId = user.public_id || '—'
  const friends = data?.friends ?? []
  const incoming = data?.incoming ?? []
  const outgoing = data?.outgoing ?? []
  const incomingCount = incoming.length
  const outgoingPending = outgoing.filter((request) => request.status === 'pending')
  const outgoingHandled = outgoing.filter((request) => request.status !== 'pending')

  const refresh = useCallback(
    async (silent = true) => {
      try {
        const payload = await api.friends()
        setData(payload)
        onIncomingCountChange?.(payload.incoming.length)
      } catch (err) {
        if (!silent) notify(err instanceof Error ? err.message : '好友列表加载失败', 'error')
      } finally {
        setLoading(false)
      }
    },
    [notify, onIncomingCountChange],
  )

  useEffect(() => {
    void refresh(false)
  }, [refresh])

  // 页面开着时静默轮询，新申请会自动在右上角冒红点。
  useEffect(() => {
    const timer = window.setInterval(() => {
      void refresh(true)
    }, 30000)
    return () => window.clearInterval(timer)
  }, [refresh])

  const copyId = async () => {
    if (!user.public_id) return
    try {
      await navigator.clipboard.writeText(user.public_id)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      notify('复制失败，请长按 ID 手动复制', 'error')
    }
  }

  const doSearch = async () => {
    const pid = query.trim()
    if (!/^\d{8}$/.test(pid)) {
      setSearchError('请输入 8 位数字 ID')
      setResult(null)
      return
    }
    setSearching(true)
    setSearchError('')
    try {
      setResult(await api.searchFriend(pid))
    } catch (err) {
      setResult(null)
      setSearchError(err instanceof Error ? err.message : '搜索失败')
    } finally {
      setSearching(false)
    }
  }

  const addFriend = async () => {
    if (!result) return
    setBusyKey(`add-${result.user.id}`)
    try {
      const response = await api.addFriend(result.user.public_id)
      notify(response.status === 'friend' ? '你们已经是好友了' : '好友申请已发出', 'success')
      await refresh(true)
      setResult(await api.searchFriend(result.user.public_id))
    } catch (err) {
      notify(err instanceof Error ? err.message : '加好友失败', 'error')
    } finally {
      setBusyKey(null)
    }
  }

  const actOnRequest = async (request: FriendRequest, accept: boolean) => {
    setBusyKey(`req-${request.id}`)
    try {
      if (accept) {
        await api.acceptFriend(request.id)
        notify('已添加为好友', 'success')
      } else {
        await api.rejectFriend(request.id)
        notify('已忽略这条申请', 'success')
      }
      await refresh(true)
    } catch (err) {
      notify(err instanceof Error ? err.message : '操作失败', 'error')
    } finally {
      setBusyKey(null)
    }
  }

  const removeFriend = async (friend: FriendUser) => {
    setBusyKey(`rm-${friend.id}`)
    try {
      await api.removeFriend(friend.id)
      notify('已删除好友', 'success')
      setMenu(null)
      setConfirmDelete(false)
      await refresh(true)
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除失败', 'error')
    } finally {
      setBusyKey(null)
    }
  }

  const openAlias = (friend: FriendUser) => {
    setMenu(null)
    setConfirmDelete(false)
    setAliasFriend(friend)
    setAliasValue(friend.alias ?? '')
  }

  const saveAlias = async () => {
    if (!aliasFriend || aliasSaving) return
    setAliasSaving(true)
    try {
      const alias = aliasValue.trim()
      await api.setFriendAlias(aliasFriend.id, alias)
      setAliasFriend(null)
      await refresh(true)
      notify(alias ? '备注已更新' : '备注已清除', 'success')
    } catch (err) {
      notify(err instanceof Error ? err.message : '备注保存失败', 'error')
    } finally {
      setAliasSaving(false)
    }
  }

  const openMenu = (friend: FriendUser, rect: DOMRect) => {
    setConfirmDelete(false)
    setMenu({
      friend,
      anchor: { top: rect.top, bottom: rect.bottom, right: rect.right },
    })
  }

  const closeMenu = () => {
    if (busyKey?.startsWith('rm-')) return
    setMenu(null)
    setConfirmDelete(false)
  }

  return (
    <div className="mx-auto flex h-[100dvh] w-full max-w-3xl flex-col overflow-hidden px-4 pb-[calc(76px+env(safe-area-inset-bottom))] pt-7 sm:px-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-[28px] tracking-wide text-ink-100">好友</h1>
        </div>
        <div className="flex shrink-0 gap-1.5">
          <button
            type="button"
            onClick={() => {
              setShowHandled(false)
              setPanel('requests')
              void refresh(true)
            }}
            aria-label="好友申请"
            title="好友申请"
            className="relative flex h-9 w-9 items-center justify-center rounded-full border border-white/12 bg-black/20 text-ink-300 transition-colors hover:text-gold"
          >
            <Inbox size={17} />
            {incomingCount > 0 ? (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#E4574C] px-1 text-[9px] font-medium leading-none text-white">
                {incomingCount > 9 ? '9+' : incomingCount}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            onClick={() => {
              setPanel('add')
              void refresh(true)
            }}
            aria-label="添加好友"
            title="添加好友"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/12 bg-black/20 text-ink-300 transition-colors hover:text-gold"
          >
            <UserPlus size={17} />
          </button>
        </div>
      </div>

      <div className="mt-4 flex-1 overflow-y-auto pb-2">
        <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-white/10 bg-black/20 p-1">
          {(
            [
              ['feed', '动态'],
              ['friends', `好友 ${friends.length}`],
            ] as [Tab, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`rounded-xl px-2 py-2 text-[12px] transition-colors ${
                tab === key ? 'bg-gold/[0.12] text-gold' : 'text-white/55 hover:text-white/80'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-[12px] text-white/50">
            <Loader2 size={14} className="animate-spin" /> 正在加载
          </div>
        ) : tab === 'feed' ? (
          <div className="mt-3 flex min-h-[46dvh] flex-col items-center justify-center rounded-3xl border border-dashed border-white/12 bg-black/10 px-6 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-full border border-gold/25 bg-gold/[0.06] text-gold/80">
              <Sparkles size={18} />
            </span>
            <p className="mt-3 text-[13px] text-white/70">好友动态</p>
            <p className="mt-1.5 max-w-[260px] text-[10.5px] leading-5 text-white/40">
              先留个位置。之后好友的打卡、进度和错题动态会出现在这里。
            </p>
            <span className="mt-3 rounded-full border border-white/10 px-2.5 py-0.5 text-[9px] text-white/35">
              还在想怎么做
            </span>
          </div>
        ) : (
          <div className="mt-3 space-y-2">
            {friends.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/12 px-4 py-8 text-center">
                <Users size={20} className="mx-auto text-gold/60" />
                <p className="mt-2 text-[12px] text-white/60">还没有好友</p>
                <button
                  type="button"
                  onClick={() => setPanel('add')}
                  className="mt-2 text-[11px] text-gold/80 hover:text-gold"
                >
                  点右上角 + 用专属 ID 添加
                </button>
              </div>
            ) : (
              friends.map((friend) => (
                <div key={friend.id} className="glass-dense flex items-center gap-3 px-3.5 py-3">
                  <Avatar name={friend.alias || friend.username} avatar={friend.avatar} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] text-ink-100">
                      {friend.alias || friend.username}
                    </p>
                    <p className="mt-0.5 truncate text-[10px] tabular-nums text-white/55">
                      {friend.alias ? friend.username + ' · ' : ''}ID {friend.public_id}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={(event) =>
                      openMenu(friend, event.currentTarget.getBoundingClientRect())
                    }
                    aria-label={`更多 ${friend.alias || friend.username}`}
                    title="更多"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.02] text-white/45 transition-colors hover:text-gold"
                  >
                    <MoreHorizontal size={16} />
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      <Modal
        open={panel === 'requests'}
        onClose={() => setPanel(null)}
        title="好友申请"
        width="max-w-md"
        align="top"
        panelClassName="!h-[min(70dvh,520px)] !max-h-[88dvh] !overflow-hidden flex flex-col"
      >
        <div className="min-h-0 flex-1 overflow-y-auto">
          {incoming.length === 0 && outgoing.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center rounded-2xl border border-dashed border-white/12 px-4 text-center">
              <p className="text-[12px] text-white/55">还没有收到或发出好友申请</p>
              <p className="mt-1 text-[10px] text-white/30">新申请和处理结果都会显示在这里</p>
            </div>
          ) : (
            <div className="space-y-2">
              {incoming.length > 0 || outgoingPending.length > 0 ? (
                <>
                  {incoming.length > 0 ? (
                    <p className="px-1 text-[10px] uppercase tracking-[0.16em] text-white/35">
                      收到的申请
                    </p>
                  ) : null}
                  {incoming.map((request) => (
                    <RequestRow
                      key={request.id}
                      request={request}
                      incoming
                      busy={busyKey === `req-${request.id}`}
                      onAccept={() => void actOnRequest(request, true)}
                      onReject={() => void actOnRequest(request, false)}
                    />
                  ))}
                  {outgoingPending.length > 0 ? (
                    <p className="px-1 pt-2 text-[10px] uppercase tracking-[0.16em] text-white/35">
                      我发出的 · {outgoingPending.length}
                    </p>
                  ) : null}
                  {outgoingPending.map((request) => (
                    <RequestRow key={request.id} request={request} incoming={false} busy={false} />
                  ))}
                </>
              ) : (
                <p className="px-1 py-2 text-[10.5px] text-white/35">没有待处理的申请</p>
              )}

              {outgoingHandled.length > 0 ? (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setShowHandled((current) => !current)}
                    className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2 text-[10px] text-white/45 transition-colors hover:bg-white/[0.04] hover:text-white/70"
                  >
                    <span>已处理 · {outgoingHandled.length}</span>
                    <ChevronDown
                      size={12}
                      className={'transition-transform ' + (showHandled ? 'rotate-180' : '')}
                    />
                  </button>
                  <AnimatePresence initial={false}>
                    {showHandled ? (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.18 }}
                        className="overflow-hidden"
                      >
                        <div className="space-y-2 pt-2">
                          {outgoingHandled.map((request) => (
                            <RequestRow key={request.id} request={request} incoming={false} busy={false} />
                          ))}
                        </div>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={aliasFriend !== null}
        onClose={() => {
          if (!aliasSaving) setAliasFriend(null)
        }}
        title="改备注"
        width="max-w-sm"
        align="center"
      >
        <label className="block text-[10px] uppercase tracking-[0.16em] text-white/40" htmlFor="friend-alias">
          备注名
        </label>
        <input
          id="friend-alias"
          autoFocus
          value={aliasValue}
          onChange={(event) => setAliasValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void saveAlias()
          }}
          maxLength={20}
          className="input-dark mt-2 text-[13px]"
          placeholder={aliasFriend?.username ?? '输入备注名'}
        />
        <p className="mt-1.5 text-[10px] leading-4 text-white/35">
          只改你这边看到的称呼，留空即恢复对方昵称。
        </p>
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={() => setAliasFriend(null)}
            disabled={aliasSaving}
            className="btn-ghost flex-1 !py-2.5 text-[12px] disabled:opacity-50"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void saveAlias()}
            disabled={aliasSaving}
            className="btn-gold flex-1 !py-2.5 text-[12px] disabled:opacity-50"
          >
            {aliasSaving ? <Loader2 size={13} className="animate-spin" /> : null}
            保存
          </button>
        </div>
      </Modal>

      <Modal
        open={panel === 'add'}
        onClose={() => setPanel(null)}
        title="添加好友"
        width="max-w-md"
        align="top"
        panelClassName="!h-[min(70dvh,520px)] !max-h-[88dvh] !overflow-hidden flex flex-col"
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-black/15 p-3">
          <div className="min-w-0 flex-1">
            <p className="text-[9.5px] uppercase tracking-[0.16em] text-white/40">我的专属 ID</p>
            <p className="mt-0.5 font-display text-[21px] leading-none tracking-[0.1em] text-gold tabular-nums">
              {myId}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void copyId()}
            disabled={!user.public_id}
            className="btn-ghost shrink-0 !px-3 !py-2 text-[11px]"
          >
            {copied ? <Check size={13} className="text-correct-text" /> : <Copy size={13} />}
            {copied ? '已复制' : '复制'}
          </button>
        </div>

        <div className="mt-3 flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              size={13}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500"
            />
            <input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value.replace(/\D/g, '').slice(0, 8))
                setSearchError('')
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void doSearch()
              }}
              inputMode="numeric"
              className="input-dark !py-2.5 !pl-8 text-[13px] tabular-nums tracking-[0.14em]"
              placeholder="输入对方 8 位 ID"
              aria-label="按专属 ID 搜索用户"
            />
          </div>
          <button
            type="button"
            onClick={() => void doSearch()}
            disabled={searching}
            className="btn-gold shrink-0 !px-4 !py-2.5 text-[12px]"
          >
            {searching ? <Loader2 size={13} className="animate-spin" /> : null}
            搜索
          </button>
        </div>
        {searchError ? <p className="mt-2 text-[11px] text-wrong-text">{searchError}</p> : null}

        {result ? (
          <div className="glass-dense mt-3 p-3.5">
            <div className="flex items-center gap-3">
              <Avatar name={result.user.username} avatar={result.user.avatar} size="lg" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] text-ink-100">{result.user.username}</p>
                <p className="mt-0.5 text-[10px] tabular-nums text-white/55">
                  ID {result.user.public_id}
                </p>
              </div>
              {result.relation === 'self' ? (
                <span className="text-[11px] text-white/45">这是你自己</span>
              ) : result.relation === 'friend' ? (
                <span className="text-[11px] text-correct-text">已是好友</span>
              ) : result.relation === 'outgoing' ? (
                <span className="text-[11px] text-white/45">申请已发出</span>
              ) : result.relation === 'incoming' ? (
                <button
                  type="button"
                  onClick={() => setPanel('requests')}
                  className="text-[11px] text-gold"
                >
                  去同意
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void addFriend()}
                  disabled={busyKey === `add-${result.user.id}`}
                  className="btn-gold shrink-0 !px-3 !py-2 text-[11px]"
                >
                  {busyKey === `add-${result.user.id}` ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <UserPlus size={12} />
                  )}
                  加好友
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
            <Search size={18} className="text-white/20" />
            <p className="mt-2 text-[11px] text-white/30">输入 8 位 ID，找到对方后加好友</p>
          </div>
        )}
        </div>
      </Modal>

      <AnimatePresence>
        {menu ? (
          (() => {
            const width = confirmDelete ? 196 : 148
            const estimatedHeight = confirmDelete ? 150 : 98
            const left = Math.min(
              Math.max(10, menu.anchor.right - width),
              Math.max(10, window.innerWidth - width - 10),
            )
            const canOpenDown =
              menu.anchor.bottom + 8 + estimatedHeight <= window.innerHeight - 10
            const top = canOpenDown
              ? menu.anchor.bottom + 8
              : Math.max(10, menu.anchor.top - estimatedHeight - 8)
            return (
              <motion.div
                key="friend-menu"
                className="fixed inset-0 z-50"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
                onClick={closeMenu}
              >
                <motion.div
                  className="absolute max-h-[70dvh] overflow-y-auto rounded-xl border border-white/10 bg-[#121316]/95 shadow-2xl backdrop-blur-xl"
                  style={{ top, left, width }}
                  initial={{ opacity: 0, y: -10, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -8, scale: 0.97 }}
                  transition={{ duration: 0.18, ease: 'easeOut' }}
                  onClick={(event) => event.stopPropagation()}
                >
                  <div className="p-1">
                    {confirmDelete ? (
                      <div className="p-1.5">
                        <p className="text-[9.5px] leading-4 text-white/55">
                          删除后，共享给 TA 的团体资料会收回
                        </p>
                        <div className="mt-1.5 flex flex-col gap-1">
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(false)}
                            className="w-full rounded-lg border border-white/15 py-1.5 text-[10.5px] text-ink-100"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            onClick={() => void removeFriend(menu.friend)}
                            disabled={busyKey === 'rm-' + menu.friend.id}
                            className="flex w-full items-center justify-center gap-1 rounded-lg border border-wrong-border/50 bg-wrong-bg/40 py-1.5 text-[10.5px] text-wrong-text disabled:opacity-60"
                          >
                            {busyKey === 'rm-' + menu.friend.id ? (
                              <Loader2 size={11} className="animate-spin" />
                            ) : null}
                            确认删除
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => openAlias(menu.friend)}
                          className="flex w-full items-center gap-1.5 rounded-lg px-2 py-2 text-[11px] text-white/70 transition-colors hover:bg-white/[0.06] hover:text-white"
                        >
                          <Pencil size={13} />
                          改备注
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(true)}
                          className="flex w-full items-center gap-1.5 rounded-lg px-2 py-2 text-[11px] text-wrong-text transition-colors hover:bg-wrong-bg/30"
                        >
                          <UserMinus size={13} />
                          删除好友
                        </button>
                      </div>
                    )}
                  </div>
                </motion.div>
              </motion.div>
            )
          })()
        ) : null}
      </AnimatePresence>

    </div>
  )
}
