import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import { api, clearToken, getToken, setToken } from '../lib/api'
import type { User } from '../types'

interface AuthContextValue {
  user: User | null
  booting: boolean
  login: (username: string, password: string, captchaToken: string) => Promise<User>
  register: (
    username: string,
    password: string,
    captchaToken: string,
    inviteCode?: string,
  ) => Promise<User>
  logout: () => void
  updateUser: (user: User) => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

function replacePath(path: string): void {
  if (window.location.pathname === '/admin') return
  if (window.location.pathname !== path) {
    window.history.replaceState(null, '', path)
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [booting, setBooting] = useState(true)

  useEffect(() => {
    let alive = true
    if (!getToken()) {
      setBooting(false)
      return () => {
        alive = false
      }
    }
    api
      .me()
      .then((me) => {
        if (alive) setUser(me)
      })
      .catch(() => {
        if (!alive) return
        clearToken()
        setUser(null)
        replacePath('/login')
      })
      .finally(() => {
        if (alive) setBooting(false)
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    const handleUnauth = () => {
      setUser(null)
      setBooting(false)
      replacePath('/login')
    }
    window.addEventListener('bioquiz:unauth', handleUnauth)
    return () => window.removeEventListener('bioquiz:unauth', handleUnauth)
  }, [])

  const login = useCallback(async (username: string, password: string, captchaToken: string) => {
    const result = await api.login(username, password, captchaToken)
    setToken(result.token)
    setUser(result.user)
    replacePath('/')
    return result.user
  }, [])

  const register = useCallback(
    async (username: string, password: string, captchaToken: string, inviteCode?: string) => {
      const result = await api.register(username, password, captchaToken, inviteCode)
      setToken(result.token)
      setUser(result.user)
      replacePath('/')
      return result.user
    },
    [],
  )

  const logout = useCallback(() => {
    clearToken()
    setUser(null)
    replacePath('/login')
  }, [])

  const updateUser = useCallback((nextUser: User) => {
    setUser(nextUser)
  }, [])

  return (
    <AuthContext.Provider value={{ user, booting, login, register, logout, updateUser }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used inside AuthProvider')
  }
  return context
}
