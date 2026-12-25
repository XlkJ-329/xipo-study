import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { motion } from 'framer-motion'
import { Loader2 } from 'lucide-react'
import { api } from './lib/api'
import type { Book, Overview, QuizConfig, User } from './types'
import { AuthProvider, useAuth } from './context/AuthContext'
import { SiteConfigProvider } from './context/SiteConfigContext'
import { ToastProvider, useToast } from './components/ui'
import { LoginPage } from './pages/Login'
import { AdminPage } from './pages/AdminPage'
import { HomePage } from './components/HomePage'
import { QuizPage } from './components/QuizPage'
import { UploadPage } from './components/UploadPage'
import { StatsPage } from './components/StatsPage'
import { SettingsPage } from './components/SettingsPage'
import { MorePage } from './components/MorePage'
import { FriendsPage } from './components/FriendsPage'
import { GlobalBackground } from './components/GlobalBackground'
import { BrandTitle } from './components/BrandTitle'
import { BottomNav, type NavView } from './components/BottomNav'
import { QuotaNotice } from './components/QuotaNotice'

type View = 'home' | 'quiz' | 'upload' | 'stats' | 'settings' | 'more' | 'friends'

const EMPTY_OVERVIEW: Overview = {
  today_count: 0,
  total_mastered: 0,
  total_wrong: 0,
  streak_days: 0,
  calendar_days: [],
}

function replacePath(path: string): void {
  if (window.location.pathname !== path) {
    window.history.replaceState(null, '', path)
  }
}

function Shell({ children }: { children: ReactNode }) {
  return <div className="relative min-h-[100dvh] overflow-x-hidden">{children}</div>
}

function AppInner() {
  const { notify } = useToast()
  const { user, booting, logout, updateUser } = useAuth()
  const [adminMode, setAdminMode] = useState(() => window.location.pathname === '/admin')
  const [view, setView] = useState<View>('home')
  const [books, setBooks] = useState<Book[]>([])
  const [overview, setOverview] = useState<Overview>(EMPTY_OVERVIEW)
  const [activeBookId, setActiveBookId] = useState<number | null>(null)
  const [statsTab, setStatsTab] = useState<'overview' | 'calendar' | 'library'>('overview')
  const [quizConfig, setQuizConfig] = useState<QuizConfig | null>(null)
  const [friendRequestCount, setFriendRequestCount] = useState(0)

  const openAdmin = useCallback(() => {
    setAdminMode(true)
    replacePath('/admin')
  }, [])

  const closeAdmin = useCallback(() => {
    setAdminMode(false)
    replacePath(user ? '/' : '/login')
  }, [user])

  const refreshLibrary = useCallback(async () => {
    if (!user) return
    const [nextBooks, nextOverview] = await Promise.all([api.books(), api.overview()])
    setBooks(nextBooks)
    setOverview(nextOverview)
    setActiveBookId((previous) => {
      const preferred = user.last_selections.default_book_id
      if (preferred && nextBooks.some((book) => book.id === preferred)) return preferred
      if (previous && nextBooks.some((book) => book.id === previous)) return previous
      return nextBooks[0]?.id ?? null
    })
  }, [user])

  useEffect(() => {
    if (booting) return
    const guard = () => {
      const path = window.location.pathname
      if (path === '/admin') {
        setAdminMode(true)
        return
      }
      setAdminMode(false)
      if (!user && path !== '/login') replacePath('/login')
      if (user && path === '/login') replacePath('/')
    }
    guard()
    window.addEventListener('popstate', guard)
    return () => window.removeEventListener('popstate', guard)
  }, [user, booting])

  useEffect(() => {
    if (!user) {
      setBooks([])
      setOverview(EMPTY_OVERVIEW)
      setActiveBookId(null)
      setQuizConfig(null)
      setView('home')
      return
    }
    setView('home')
    void refreshLibrary().catch(() => notify('资料书加载失败，请稍后刷新', 'error'))
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!user || adminMode) {
      setFriendRequestCount(0)
      return
    }
    let alive = true
    const load = async () => {
      try {
        const payload = await api.friends()
        if (alive) setFriendRequestCount(payload.incoming.length)
      } catch {
        /* 角标失败不影响主流程 */
      }
    }
    void load()
    const timer = window.setInterval(() => {
      void load()
    }, 30000)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [user?.id, adminMode])

  const handleUserUpdated = (nextUser: User) => {
    updateUser(nextUser)
    const preferred = nextUser.last_selections.default_book_id
    if (preferred && books.some((book) => book.id === preferred)) {
      setActiveBookId(preferred)
    }
  }

  const handleLogout = () => {
    logout()
    setBooks([])
    setOverview(EMPTY_OVERVIEW)
    setActiveBookId(null)
    setQuizConfig(null)
    setView('home')
  }

  const startQuiz = (config: QuizConfig) => {
    setQuizConfig(config)
    setActiveBookId(config.bookId)
    setView('quiz')
  }

  const exitQuiz = async () => {
    const target = quizConfig?.exitTo ?? 'home'
    setQuizConfig(null)
    setView(target)
    try {
      await refreshLibrary()
    } catch {
      /* 页面仍可返回 */
    }
  }

  const navigate = (target: NavView) => {
    setView(target)
    if (target === 'upload' || target === 'more') {
      void refreshLibrary().catch(() => undefined)
    }
  }

  if (adminMode) {
    return (
      <Shell>
        <AdminPage onExit={closeAdmin} />
      </Shell>
    )
  }

  if (booting) {
    return (
      <Shell>
        <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-6">
          <BrandTitle className="font-display text-[34px] tracking-[0.14em] text-ink-100" />
          <p className="flex items-center gap-2 text-xs text-ink-500">
            <Loader2 size={12} className="animate-spin" /> 正在校验登录状态
          </p>
        </div>
      </Shell>
    )
  }

  if (!user) {
    return <LoginPage onOpenAdmin={openAdmin} />
  }

  let content: ReactNode = null
  if (view === 'quiz' && quizConfig) {
    content = (
      <QuizPage
        config={quizConfig}
        user={user}
        books={books}
        onExit={() => void exitQuiz()}
      />
    )
  } else if (view === 'upload') {
    content = <UploadPage books={books} onBack={() => setView('home')} onBooksChanged={refreshLibrary} />
  } else if (view === 'stats') {
    content = (
      <StatsPage
        initialTab={statsTab}
        books={books}
        onBack={() => setView('more')}
        onStartReview={(bookId, bookTitle, mode) =>
          startQuiz({
            mode,
            bookId,
            bookTitle,
            chapterIds: [],
            wrongOnly: true,
            practice: true,
            shuffle: user.preferences.shuffle,
            exitTo: 'stats',
          })
        }
        onRefresh={refreshLibrary}
      />
    )
  } else if (view === 'settings') {
    content = (
      <SettingsPage
        user={user}
        onUserUpdated={handleUserUpdated}
        onHome={() => setView('more')}
      />
    )
  } else if (view === 'friends') {
    content = <FriendsPage user={user} onIncomingCountChange={setFriendRequestCount} />
  } else if (view === 'more') {
    content = (
      <MorePage
        onRefresh={refreshLibrary}
        books={books}
        overview={overview}
        onWrongBook={() => {
          setStatsTab('overview')
          setView('stats')
        }}
        onStats={() => {
          setStatsTab('calendar')
          setView('stats')
        }}
        onLibrary={() => {
          setStatsTab('library')
          setView('stats')
        }}
        onSettings={() => setView('settings')}
        onOpenAdmin={openAdmin}
      />
    )
  } else {
    content = (
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22 }}>
        <HomePage
          user={user}
          books={books}
          activeBookId={activeBookId}
          onUserUpdated={handleUserUpdated}
          onStart={startQuiz}
          onSelectBook={setActiveBookId}
          onBooksChanged={refreshLibrary}
          onLogout={handleLogout}
        />
      </motion.div>
    )
  }

  const showBottomNav = view !== 'quiz'
  const activeNav: NavView = view === 'stats' || view === 'settings' ? 'more' : view === 'quiz' ? 'home' : view

  return (
    <Shell>
      {content}
      {showBottomNav ? (
        <BottomNav
          active={activeNav}
          onNavigate={navigate}
          friendRequestCount={friendRequestCount}
        />
      ) : null}
    </Shell>
  )
}

export default function App() {
  return (
    <>
      <GlobalBackground />
      <div className="relative z-10">
        <SiteConfigProvider>
          <ToastProvider>
            <AuthProvider>
              <AppInner />
              <QuotaNotice />
            </AuthProvider>
          </ToastProvider>
        </SiteConfigProvider>
      </div>
    </>
  )
}
