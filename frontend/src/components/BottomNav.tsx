import { CloudUpload, House, MoreHorizontal, Users } from 'lucide-react'

export type NavView = 'home' | 'upload' | 'friends' | 'more'

const items: { key: NavView; label: string; icon: typeof House }[] = [
  { key: 'home', label: '首页', icon: House },
  { key: 'upload', label: '上传资料', icon: CloudUpload },
  { key: 'friends', label: '好友', icon: Users },
  { key: 'more', label: '更多', icon: MoreHorizontal },
]

export function BottomNav({
  active,
  onNavigate,
  friendRequestCount = 0,
}: {
  active: NavView
  onNavigate: (view: NavView) => void
  friendRequestCount?: number
}) {
  return (
    <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-black/35 backdrop-blur-lg">
      <div className="mx-auto flex max-w-2xl items-stretch justify-around px-3 pt-1.5">
        {items.map((item) => {
          const Icon = item.icon
          const isActive = active === item.key
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onNavigate(item.key)}
              aria-current={isActive ? 'page' : undefined}
              className={`group relative flex min-h-[54px] flex-1 flex-col items-center justify-center gap-1 rounded-2xl px-2 py-1 transition-colors duration-200 ${
                isActive ? 'text-gold' : 'text-ink-400 hover:text-ink-200'
              }`}
            >
              <span className="relative">
                <Icon size={20} strokeWidth={isActive ? 2.1 : 1.6} />
                {item.key === 'friends' && friendRequestCount > 0 ? (
                  <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#E4574C] px-1 text-[9px] font-medium leading-none text-white">
                    {friendRequestCount > 9 ? '9+' : friendRequestCount}
                  </span>
                ) : null}
              </span>
              <span className="text-[11px] tracking-wide">{item.label}</span>
              {isActive ? <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-gold" /> : null}
            </button>
          )
        })}
      </div>
    </nav>
  )
}
