import { useMemo, useState } from 'react'
import { Check, Loader2, Search } from 'lucide-react'
import type { FriendUser } from '../types'

function Initial({ name }: { name: string }) {
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-gold/25 bg-gold/[0.08] font-display text-[12px] text-gold">
      {name.slice(0, 1).toUpperCase()}
    </span>
  )
}

export function FriendPickerList({
  friends,
  selected,
  onToggle,
  loading = false,
  heightClass = 'h-[340px]',
  showCount = true,
}: {
  friends: FriendUser[]
  selected: number[]
  onToggle: (friendId: number) => void
  loading?: boolean
  heightClass?: string
  showCount?: boolean
}) {
  const [query, setQuery] = useState('')
  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return friends
    return friends.filter(
      (friend) =>
        friend.username.toLowerCase().includes(keyword) ||
        (friend.alias || '').toLowerCase().includes(keyword) ||
        friend.public_id.includes(keyword),
    )
  }, [friends, query])

  return (
    <div>
      <div className="relative">
        <Search
          size={13}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500"
        />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="input-dark !py-2 !pl-8 text-[12.5px]"
          placeholder="搜索好友昵称 / 备注 / ID"
          aria-label="搜索好友"
        />
      </div>

      <div
        className={`mt-2 ${heightClass} space-y-1 overflow-y-auto rounded-xl border border-white/10 bg-black/15 p-1.5`}
      >
        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 text-[11px] text-white/50">
            <Loader2 size={13} className="animate-spin" /> 正在加载好友
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center">
            <p className="text-[12px] text-white/55">
              {friends.length === 0 ? '还没有好友' : '没有匹配的好友'}
            </p>
            {friends.length === 0 ? (
              <p className="text-[10px] leading-4 text-white/35">
                先去底部「好友」页，用 8 位专属 ID 添加。
              </p>
            ) : null}
          </div>
        ) : (
          filtered.map((friend) => {
            const checked = selected.includes(friend.id)
            return (
              <button
                key={friend.id}
                type="button"
                onClick={() => onToggle(friend.id)}
                className={`flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors ${
                  checked ? 'bg-gold/[0.08]' : 'hover:bg-white/[0.04]'
                }`}
              >
                <Initial name={friend.alias || friend.username} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] leading-4 text-ink-100">
                    {friend.alias || friend.username}
                  </span>
                  <span className="block truncate text-[9.5px] leading-4 tabular-nums text-white/40">
                    {friend.alias ? friend.username + ' · ' : ''}ID {friend.public_id}
                  </span>
                </span>
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                    checked
                      ? 'border-gold bg-gold text-[#17140A]'
                      : 'border-white/25 bg-transparent'
                  }`}
                >
                  {checked ? <Check size={12} strokeWidth={3} /> : null}
                </span>
              </button>
            )
          })
        )}
      </div>
      {showCount ? (
        <p className="mt-1.5 text-right text-[10px] tabular-nums text-white/45">
          已选 {selected.length} 位好友
        </p>
      ) : null}
    </div>
  )
}
