import { useState, type FormEvent } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertCircle,
  ArrowRight,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LockKeyhole,
  Shield,
  UserRound,
} from 'lucide-react'
import { ApiError } from '../lib/api'
import { useAuth } from '../context/AuthContext'
import { useSiteConfig } from '../context/SiteConfigContext'
import { BrandTitle } from '../components/BrandTitle'
import { SliderCaptcha } from '../components/SliderCaptcha'

type AuthMode = 'login' | 'register'

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error && error.message) return error.message
  return '操作失败，请稍后重试'
}

export function LoginPage({ onOpenAdmin }: { onOpenAdmin?: () => void }) {
  const { login, register } = useAuth()
  const { config } = useSiteConfig()
  const [mode, setMode] = useState<AuthMode>('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [captchaToken, setCaptchaToken] = useState('')
  const [captchaVersion, setCaptchaVersion] = useState(0)

  const captchaEnabled = config.captcha_enabled
  const inviteRequired = config.invite_required

  function switchMode(next: AuthMode) {
    if (loading || next === mode) return
    setMode(next)
    setError(null)
    setPassword('')
    setConfirmPassword('')
    setCaptchaToken('')
    setCaptchaVersion((version) => version + 1)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (loading) return
    setError(null)
    const cleanUsername = username.trim()
    if (cleanUsername.length < 3 || cleanUsername.length > 20) {
      setError('用户名长度需为 3~20 个字符')
      return
    }
    if (password.length < 6) {
      setError('密码至少 6 个字符')
      return
    }
    if (mode === 'register' && password !== confirmPassword) {
      setError('两次输入的密码不一致')
      return
    }
    if (mode === 'register' && inviteRequired && !inviteCode.trim()) {
      setError('请输入注册邀请码')
      return
    }
    if (captchaEnabled && !captchaToken) {
      setError('请先完成人机验证')
      return
    }
    setLoading(true)
    try {
      if (mode === 'login') {
        await login(cleanUsername, password, captchaToken)
      } else {
        await register(cleanUsername, password, captchaToken, inviteCode.trim() || undefined)
      }
    } catch (caught) {
      setError(errorMessage(caught))
      setCaptchaToken('')
      setCaptchaVersion((version) => version + 1)
      setLoading(false)
    }
  }

  return (
    <div className="login-page relative h-[100dvh] overflow-hidden bg-transparent px-4 py-5 sm:px-6 sm:py-7">
      <main className="relative z-10 mx-auto flex h-full w-full max-w-6xl items-center justify-center">
        <motion.div
          initial={{ opacity: 0, y: 16, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          className="login-box w-full max-w-[430px]"
        >
          <div className="login-brand mb-5 text-center">
            <BrandTitle className="font-display text-[26px] tracking-[0.18em] text-ink-100" />
            {config.site_subtitle ? (
              <p className="mt-1.5 text-[11px] tracking-[0.16em] text-[#D4AF37]/75">
                {config.site_subtitle}
              </p>
            ) : null}
          </div>

          <div className="login-card rounded-[26px] border border-white/15 border-t-white/20 bg-black/25 p-5 shadow-card backdrop-blur-md transition-colors hover:bg-black/35 sm:p-6">
            <div className="relative grid grid-cols-2 rounded-full border border-white/10 bg-black/25 p-1">
              {(['login', 'register'] as AuthMode[]).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => switchMode(tab)}
                  disabled={loading}
                  aria-pressed={mode === tab}
                  className="relative z-10 rounded-full py-2.5 text-[13px] transition-colors disabled:cursor-not-allowed"
                >
                  {mode === tab ? (
                    <motion.span
                      layoutId="login-tab-pill"
                      className="absolute inset-0 -z-10 rounded-full bg-gold shadow-gold-soft"
                      transition={{ type: 'spring', stiffness: 360, damping: 30 }}
                    />
                  ) : null}
                  <span className={mode === tab ? 'font-medium text-[#17140A]' : 'text-ink-400'}>
                    {tab === 'login' ? '登录' : '注册'}
                  </span>
                </button>
              ))}
            </div>

            <AnimatePresence mode="wait" initial={false}>
              <motion.form
                key={mode}
                noValidate
                onSubmit={(event) => void submit(event)}
                initial={{ opacity: 0, y: 7 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -5 }}
                transition={{ duration: 0.18 }}
                className="mt-5"
              >
                <div className="space-y-3">
                  <div className="relative">
                    <UserRound size={15} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink-500" />
                    <input
                      name="username"
                      aria-label="用户名"
                      value={username}
                      onChange={(event) => {
                        setUsername(event.target.value)
                        if (error) setError(null)
                      }}
                      maxLength={20}
                      autoComplete="username"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      enterKeyHint="next"
                      placeholder="用户名（3~20位）"
                      className="w-full rounded-2xl border border-white/10 bg-black/40 py-3 pl-11 pr-4 text-[14px] text-ink-100 outline-none transition-colors placeholder:text-ink-400 focus-within:border-[#D4AF37]/60 focus:bg-black/50"
                    />
                  </div>

                  <div className="relative">
                    <LockKeyhole size={15} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink-500" />
                    <input
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(event) => {
                        setPassword(event.target.value)
                        if (error) setError(null)
                      }}
                      maxLength={72}
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      enterKeyHint={mode === 'login' ? 'done' : 'next'}
                      aria-label="密码"
                      placeholder="密码（≥6位）"
                      className="w-full rounded-2xl border border-white/10 bg-black/40 py-3 pl-11 pr-11 text-[14px] text-ink-100 outline-none transition-colors placeholder:text-ink-400 focus-within:border-[#D4AF37]/60 focus:bg-black/50"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((visible) => !visible)}
                      aria-pressed={showPassword}
                      aria-label={showPassword ? '隐藏密码' : '显示密码'}
                      className="absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-ink-500 transition-colors hover:bg-white/[0.06] hover:text-gold"
                    >
                      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>

                  {mode === 'register' ? (
                    <>
                      <div className="relative">
                        <LockKeyhole size={15} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink-500" />
                        <input
                          name="confirm_password"
                          type={showPassword ? 'text' : 'password'}
                          value={confirmPassword}
                          onChange={(event) => {
                            setConfirmPassword(event.target.value)
                            if (error) setError(null)
                          }}
                          maxLength={72}
                          autoComplete="new-password"
                          enterKeyHint={inviteRequired ? 'next' : 'done'}
                          aria-label="确认密码"
                          placeholder="确认密码"
                          className="w-full rounded-2xl border border-white/10 bg-black/40 py-3 pl-11 pr-4 text-[14px] text-ink-100 outline-none transition-colors placeholder:text-ink-400 focus-within:border-[#D4AF37]/60 focus:bg-black/50"
                        />
                      </div>

                      {inviteRequired ? (
                        <div className="relative">
                          <KeyRound size={15} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink-500" />
                          <input
                            name="invite_code"
                            value={inviteCode}
                            onChange={(event) => {
                              setInviteCode(event.target.value)
                              if (error) setError(null)
                            }}
                            maxLength={64}
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            enterKeyHint="done"
                            aria-label="邀请码"
                            placeholder="注册邀请码"
                            className="w-full rounded-2xl border border-white/10 bg-black/40 py-3 pl-11 pr-4 text-[14px] text-ink-100 outline-none transition-colors placeholder:text-ink-400 focus-within:border-[#D4AF37]/60 focus:bg-black/50"
                          />
                        </div>
                      ) : null}
                    </>
                  ) : null}
                </div>

                {captchaEnabled ? (
                  <SliderCaptcha key={`${mode}-${captchaVersion}`} onVerified={setCaptchaToken} />
                ) : null}

                <AnimatePresence initial={false}>
                  {error ? (
                    <motion.div
                      role="alert"
                      aria-live="assertive"
                      initial={{ opacity: 0, height: 0, marginTop: 0 }}
                      animate={{ opacity: 1, height: 'auto', marginTop: 12 }}
                      exit={{ opacity: 0, height: 0, marginTop: 0 }}
                      className="overflow-hidden"
                    >
                      <p className="flex items-start gap-2 rounded-xl border border-wrong-border/45 bg-wrong-bg/25 px-3 py-2.5 text-[11.5px] leading-5 text-wrong-text">
                        <AlertCircle size={13} className="mt-0.5 shrink-0" />
                        {error}
                      </p>
                    </motion.div>
                  ) : null}
                </AnimatePresence>

                <button
                  type="submit"
                  disabled={loading}
                  className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-gold px-4 py-3.5 text-[13.5px] font-medium text-[#17140A] shadow-gold-soft transition-all hover:bg-gold-soft active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {loading ? (
                    <>
                      <Loader2 size={16} className="animate-spin" /> 请稍候…
                    </>
                  ) : (
                    <>
                      {mode === 'login' ? '立即登录' : '注册并进入'}
                      <ArrowRight size={16} />
                    </>
                  )}
                </button>
              </motion.form>
            </AnimatePresence>

            {config.site_home_url || (config.admin_enabled && onOpenAdmin) ? (
              <div className="login-link mt-4 flex items-center justify-center gap-4 text-[11px] text-ink-500">
                {config.site_home_url ? (
                  <a
                    href={config.site_home_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 tracking-[0.08em] underline decoration-white/10 underline-offset-4 transition-colors hover:text-gold/80 hover:decoration-gold/30"
                  >
                    <ExternalLink size={11} />
                    {config.site_home_label || config.site_home_url.replace(/^https?:\/\//, '')}
                  </a>
                ) : null}
                {config.admin_enabled && onOpenAdmin ? (
                  <button
                    type="button"
                    onClick={onOpenAdmin}
                    className="inline-flex items-center gap-1 transition-colors hover:text-gold/80"
                  >
                    <Shield size={11} />
                    管理后台
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </motion.div>
      </main>
    </div>
  )
}
