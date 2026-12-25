import { useEffect, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import {
  ArrowLeft,
  BarChart3,
  Check,
  ChevronDown,
  ChevronRight,
  KeyRound,
  LogOut,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserRound,
  X,
} from 'lucide-react'
import { api, ApiError } from '../lib/api'
import type { ApiConfig, ApiUsage, User } from '../types'
import { AnimatePresence, motion } from 'framer-motion'
import { Spinner, useToast } from './ui'

type View = 'root' | 'avatar' | 'password' | 'api' | 'usage'

const ROW =
  'flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-3 text-left transition-colors hover:border-white/20 hover:bg-white/[0.06]'

export function AccountPanel({
  open,
  user,
  onClose,
  onUserUpdated,
  onLogout,
}: {
  open: boolean
  user: User
  onClose: () => void
  onUserUpdated: (user: User) => void
  onLogout: () => void
}) {
  const [view, setView] = useState<View>('root')
  useEffect(() => {
    if (open) setView('root')
  }, [open])

  const titles: Record<View, string> = {
    root: '账号',
    avatar: '头像',
    password: '修改密码',
    api: '个人 API',
    usage: '使用数据',
  }

  return (
    <AnimatePresence>
      {open ? (
        <>
          <button
            type="button"
            aria-label="关闭账号面板"
            onClick={onClose}
            className="fixed inset-0 z-40 cursor-default"
          />
          <motion.div
            role="dialog"
            aria-label="账号面板"
            initial={{ opacity: 0, scale: 0.92, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -6 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            style={{ transformOrigin: 'top left' }}
            className="no-scrollbar absolute left-0 top-[calc(100%+10px)] z-50 max-h-[72vh] w-[min(310px,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-white/15 bg-[#121317] p-3.5 shadow-card"
          >
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {view !== 'root' ? (
                  <button
                    type="button"
                    onClick={() => setView('root')}
                    aria-label="返回"
                    className="rounded-full p-1 text-white/55 transition-colors hover:text-gold"
                  >
                    <ArrowLeft size={14} />
                  </button>
                ) : null}
                <p className="text-[13px] text-ink-100">{titles[view]}</p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭"
                className="flex h-6 w-6 items-center justify-center rounded-full text-ink-500 transition-colors hover:bg-white/[0.06] hover:text-ink-200"
              >
                <X size={13} />
              </button>
            </div>

            {view === 'root' ? (
              <RootView
                user={user}
                onOpen={setView}
                onLogout={onLogout}
                onModeChange={(mode) => {
                  void api.setApiMode(mode).then((result) => {
                    onUserUpdated({
                      ...user,
                      preferences: {
                        ...user.preferences,
                        api_mode: result.api_mode as 'official' | 'personal',
                      },
                    })
                  })
                }}
              />
            ) : null}
            {view === 'avatar' ? <AvatarView user={user} onUpdated={onUserUpdated} /> : null}
            {view === 'password' ? <PasswordView /> : null}
            {view === 'api' ? <ApiView /> : null}
            {view === 'usage' ? <UsageView /> : null}
          </motion.div>
        </>
      ) : null}
    </AnimatePresence>
  )
}

function RootView({
  user,
  onOpen,
  onLogout,
  onModeChange,
}: {
  user: User
  onOpen: (view: View) => void
  onLogout: () => void
  onModeChange: (mode: 'official' | 'personal') => void
}) {
  const personal = user.preferences.api_mode === 'personal'
  return (
    <div>
      <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] text-ink-100">{user.username}</p>
        </div>
        <button
          type="button"
          onClick={() => onOpen('avatar')}
          aria-label="修改头像"
          className="relative shrink-0 rounded-full transition-opacity hover:opacity-80"
        >
          <Avatar user={user} size={44} />
          <span className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full border border-white/20 bg-[#121317] text-white/70">
            <UserRound size={9} />
          </span>
        </button>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-1 rounded-2xl border border-white/10 bg-black/20 p-1">
        {([
          ['official', '平台 AI'],
          ['personal', '我的 API'],
        ] as const).map(([mode, label]) => {
          const active = mode === 'personal' ? personal : !personal
          return (
            <button
              key={mode}
              type="button"
              onClick={() => onModeChange(mode)}
              className={`rounded-xl px-2 py-1.5 text-[11.5px] transition-colors ${
                active ? 'bg-gold/[0.14] text-gold-soft' : 'text-white/55 hover:text-ink-200'
              }`}
            >
              {label}
            </button>
          )
        })}
      </div>

      <div className="mt-2 space-y-2">
        <button type="button" onClick={() => onOpen('password')} className={ROW}>
          <KeyRound size={16} className="shrink-0 text-[#9CC7FF]" />
          <span className="flex-1 text-[12.5px] text-ink-100">修改密码</span>
          <ChevronRight size={14} className="shrink-0 text-ink-500" />
        </button>
        <button type="button" onClick={() => onOpen('usage')} className={ROW}>
          <BarChart3 size={16} className="shrink-0 text-[#7ED9B4]" />
          <span className="flex-1 text-[12.5px] text-ink-100">使用数据</span>
          <ChevronRight size={14} className="shrink-0 text-ink-500" />
        </button>
        <button type="button" onClick={() => onOpen('api')} className={ROW}>
          <Sparkles size={16} className="shrink-0 text-[#C9B6FF]" />
          <span className="flex-1 text-[12.5px] text-ink-100">个人 API</span>
          <ChevronRight size={14} className="shrink-0 text-ink-500" />
        </button>
      </div>

      <button
        type="button"
        onClick={onLogout}
        className="mt-3 flex w-full items-center gap-3 rounded-2xl border border-red-400/20 bg-red-400/[0.06] px-3.5 py-3 text-left text-[12.5px] text-wrong-text transition-colors hover:bg-red-400/[0.1]"
      >
        <LogOut size={16} />
        退出登录
      </button>
    </div>
  )
}

function Avatar({ user, size }: { user: User; size: number }) {
  const initial = user.username.trim().slice(0, 1).toUpperCase() || '?'
  return (
    <span
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/15 bg-black/35 font-display text-gold"
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      {user.avatar ? (
        <img src={user.avatar} alt="头像" className="h-full w-full object-cover" />
      ) : (
        initial
      )}
    </span>
  )
}

const CROP_SIZE = 260

function AvatarView({ user, onUpdated }: { user: User; onUpdated: (user: User) => void }) {
  const { notify } = useToast()
  const [source, setSource] = useState<HTMLImageElement | null>(null)
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [busy, setBusy] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const dragRef = useRef<{ startX: number; startY: number; ox: number; oy: number } | null>(null)

  useEffect(() => {
    if (!source || !canvasRef.current) return
    const canvas = canvasRef.current
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const ratio = CROP_SIZE / canvas.width
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    const scale = Math.max(canvas.width / source.width, canvas.height / source.height) * zoom
    const w = source.width * scale
    const h = source.height * scale
    const x = canvas.width / 2 - w / 2 + offset.x * ratio
    const y = canvas.height / 2 - h / 2 + offset.y * ratio
    ctx.drawImage(source, x, y, w, h)
  }, [source, zoom, offset])

  function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      setSource(image)
      setZoom(1)
      setOffset({ x: 0, y: 0 })
      URL.revokeObjectURL(url)
    }
    image.src = url
    event.target.value = ''
  }

  async function save() {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || !source) return
    const out = document.createElement('canvas')
    out.width = 512
    out.height = 512
    const octx = out.getContext('2d')
    if (!octx) return
    const factor = out.width / canvas.width
    octx.drawImage(canvas, 0, 0, canvas.width * factor, canvas.height * factor)
    const blob = await new Promise<Blob | null>((resolve) =>
      out.toBlob((value) => resolve(value), 'image/jpeg', 0.92),
    )
    if (!blob) return
    setBusy(true)
    try {
      const result = await api.uploadAvatar(blob)
      onUpdated({ ...user, avatar: result.avatar })
      setSource(null)
      notify('头像已更新', 'success')
    } catch (error) {
      notify(error instanceof ApiError ? error.message : '头像上传失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    setBusy(true)
    try {
      await api.deleteAvatar()
      onUpdated({ ...user, avatar: '' })
      notify('已恢复默认头像', 'success')
    } catch (error) {
      notify(error instanceof ApiError ? error.message : '操作失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="text-center">
      {!source ? (
        <>
          <div className="mx-auto flex h-24 w-24 items-center justify-center overflow-hidden rounded-full border border-white/15 bg-black/30">
            <Avatar user={user} size={96} />
          </div>
          <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={pick} />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="mt-4 rounded-full bg-gold px-4 py-2 text-[12px] font-medium text-[#17140A]"
          >
            选择图片
          </button>
          {user.avatar ? (
            <button
              type="button"
              onClick={remove}
              disabled={busy}
              className="mt-2.5 block w-full text-[11px] text-white/50 transition-colors hover:text-wrong-text"
            >
              删除头像
            </button>
          ) : null}
        </>
      ) : (
        <>
          <div className="relative mx-auto" style={{ width: CROP_SIZE, height: CROP_SIZE }}>
            <canvas
              ref={canvasRef}
              width={CROP_SIZE * 2}
              height={CROP_SIZE * 2}
              className="h-full w-full cursor-grab touch-none rounded-full"
              onPointerDown={(event) => {
                ;(event.target as HTMLElement).setPointerCapture(event.pointerId)
                dragRef.current = { startX: event.clientX, startY: event.clientY, ox: offset.x, oy: offset.y }
              }}
              onPointerMove={(event) => {
                const drag = dragRef.current
                if (!drag) return
                setOffset({
                  x: drag.ox + (event.clientX - drag.startX),
                  y: drag.oy + (event.clientY - drag.startY),
                })
              }}
              onPointerUp={() => {
                dragRef.current = null
              }}
            />
            <span className="pointer-events-none absolute inset-0 rounded-full border-2 border-white/40" />
          </div>
          <input
            type="range"
            min={1}
            max={3}
            step={0.01}
            value={zoom}
            onChange={(event) => setZoom(Number(event.target.value))}
            className="mt-4 w-full accent-[#D9B36A]"
          />
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => setSource(null)}
              className="flex-1 rounded-full border border-white/15 px-3 py-2 text-[12px] text-white/70"
            >
              重选
            </button>
            <button
              type="button"
              onClick={save}
              disabled={busy}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-gold px-3 py-2 text-[12px] font-medium text-[#17140A] disabled:opacity-60"
            >
              {busy ? <Spinner /> : null} 保存头像
            </button>
          </div>
        </>
      )}
    </div>
  )
}

function PasswordView() {
  const { notify } = useToast()
  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    if (!oldPassword) return setError('请填写原密码')
    if (newPassword.length < 6) return setError('新密码至少 6 位')
    if (newPassword !== confirm) return setError('两次输入的新密码不一致')
    setBusy(true)
    setError(null)
    try {
      await api.changePassword(oldPassword, newPassword)
      setOldPassword('')
      setNewPassword('')
      setConfirm('')
      notify('密码已修改', 'success')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '修改失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <Field label="原密码">
        <input
          type="password"
          value={oldPassword}
          onChange={(event) => setOldPassword(event.target.value)}
          className="input-dark"
          placeholder="输入当前密码"
          autoComplete="current-password"
        />
      </Field>
      <Field label="新密码">
        <input
          type="password"
          value={newPassword}
          onChange={(event) => setNewPassword(event.target.value)}
          className="input-dark"
          placeholder="至少 6 位"
          autoComplete="new-password"
        />
      </Field>
      <Field label="确认新密码">
        <input
          type="password"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          className="input-dark"
          placeholder="再输入一次新密码"
          autoComplete="new-password"
        />
      </Field>
      {error ? <p className="text-[11px] text-wrong-text">{error}</p> : null}
      <button
        type="button"
        onClick={submit}
        disabled={busy}
        className="flex w-full items-center justify-center gap-1.5 rounded-full bg-gold px-4 py-2.5 text-[12.5px] font-medium text-[#17140A] disabled:opacity-60"
      >
        {busy ? <Spinner /> : null} 保存新密码
      </button>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[11px] text-white/70">{label}</span>
      {children}
    </label>
  )
}

interface PickerOption {
  value: string
  label: string
  hint?: string
}

function Picker({
  label,
  value,
  options,
  open,
  onToggle,
  onSelect,
  placeholder = '请选择',
  columns = 1,
}: {
  label: string
  value: string
  options: PickerOption[]
  open: boolean
  onToggle: () => void
  onSelect: (value: string) => void
  placeholder?: string
  columns?: 1 | 2
}) {
  const selected = options.find((option) => option.value === value)
  return (
    <div>
      <p className="mb-1.5 text-[11px] text-white/70">{label}</p>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-label={label}
        className="input-dark flex w-full items-center justify-between gap-2 text-left"
      >
        <span className={`truncate text-[13px] ${selected ? 'text-ink-100' : 'text-white/40'}`}>
          {selected?.label ?? placeholder}
        </span>
        <ChevronDown
          size={15}
          className={`shrink-0 text-white/45 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open ? (
        <div
          data-picker-panel
          className={`no-scrollbar mt-1.5 max-h-[248px] overflow-y-auto rounded-xl border border-white/10 bg-[#15171C] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.5)] ${
            columns === 2 ? 'grid grid-cols-2 gap-0.5' : 'space-y-0.5'
          }`}
        >
          {options.map((option) => {
            const current = option.value === value
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => onSelect(option.value)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors ${
                  current ? 'bg-gold/[0.12] text-gold-soft' : 'text-white/75 hover:bg-white/[0.04]'
                }`}
              >
                <span className="min-w-0">
                  <span className="block truncate text-[12px] leading-4">{option.label}</span>
                  {option.hint ? (
                    <span className="block truncate text-[9.5px] leading-3 text-white/35">{option.hint}</span>
                  ) : null}
                </span>
                {current ? <Check size={12} className="shrink-0" /> : null}
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

const PROVIDERS: Array<{
  id: string
  name: string
  base: string
  protocol: 'openai' | 'anthropic'
  models: Array<{ id: string; label: string }>
}> = [
  {
    id: 'gemini',
    name: 'Gemini',
    base: 'https://generativelanguage.googleapis.com/v1beta/openai',
    protocol: 'openai',
    models: [
      { id: 'gemini-4-neon', label: 'Neon' },
      { id: 'gemini-4-hydrogen', label: 'Hydrogen' },
      { id: 'gemini-4-carbon', label: 'Carbon' },
      { id: 'gemini-3-pro-preview', label: 'Gemini 3 Pro' },
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
    ],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    base: 'https://api.deepseek.com',
    protocol: 'openai',
    models: [
      { id: 'deepseek-chat', label: 'V3.2 Chat' },
      { id: 'deepseek-reasoner', label: 'Reasoner' },
    ],
  },
  {
    id: 'claude',
    name: 'Claude',
    base: 'https://api.anthropic.com/v1',
    protocol: 'anthropic',
    models: [
      { id: 'claude-opus-4-5', label: 'Opus 4.5' },
      { id: 'claude-sonnet-4-5', label: 'Sonnet 4.5' },
      { id: 'claude-haiku-4-5', label: 'Haiku 4.5' },
    ],
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    base: 'https://api.openai.com/v1',
    protocol: 'openai',
    models: [
      { id: 'gpt-5.1', label: 'GPT-5.1' },
      { id: 'gpt-5.1-mini', label: 'GPT-5.1 mini' },
      { id: 'gpt-5-mini', label: 'GPT-5 mini' },
      { id: 'gpt-4.1', label: 'GPT-4.1' },
      { id: 'o4-mini', label: 'o4-mini' },
    ],
  },
  {
    id: 'doubao',
    name: '豆包',
    base: 'https://ark.cn-beijing.volces.com/api/v3',
    protocol: 'openai',
    models: [
      { id: 'doubao-seed-1-6-250615', label: 'Seed 1.6' },
      { id: 'doubao-seed-1-6-flash-250615', label: 'Seed 1.6 Flash' },
      { id: 'doubao-1-5-pro-32k-250115', label: '1.5 Pro 32K' },
    ],
  },
  {
    id: 'zhipu',
    name: '智谱 GLM',
    base: 'https://open.bigmodel.cn/api/paas/v4',
    protocol: 'openai',
    models: [
      { id: 'glm-4.6', label: 'GLM-4.6' },
      { id: 'glm-4.5', label: 'GLM-4.5' },
      { id: 'glm-4.5-air', label: 'GLM-4.5 Air' },
    ],
  },
  {
    id: 'qwen',
    name: '通义千问',
    base: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    protocol: 'openai',
    models: [
      { id: 'qwen-max', label: 'Qwen Max' },
      { id: 'qwen-plus', label: 'Qwen Plus' },
      { id: 'qwen-vl-max', label: 'Qwen VL Max' },
    ],
  },
  {
    id: 'kimi',
    name: 'Kimi',
    base: 'https://api.moonshot.cn/v1',
    protocol: 'openai',
    models: [
      { id: 'kimi-k2-0905-preview', label: 'Kimi K2' },
      { id: 'moonshot-v1-32k', label: 'Moonshot 32K' },
    ],
  },
  {
    id: 'wenxin',
    name: '文心一言',
    base: 'https://qianfan.baidubce.com/v2',
    protocol: 'openai',
    models: [
      { id: 'ernie-4.5-turbo-128k', label: 'ERNIE 4.5 Turbo 128K' },
      { id: 'ernie-4.5-turbo-32k', label: 'ERNIE 4.5 Turbo 32K' },
    ],
  },
]

function guessProvider(baseUrl: string): (typeof PROVIDERS)[number] {
  return PROVIDERS.find((item) => baseUrl.startsWith(item.base)) ?? PROVIDERS[1]
}

function UsageView() {
  const [usage, setUsage] = useState<ApiUsage | null>(null)
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<string | null>(null)

  useEffect(() => {
    api
      .apiUsage()
      .then(setUsage)
      .catch(() => setUsage(null))
      .finally(() => setLoading(false))
  }, [])

  if (loading) {
    return (
      <div className="flex justify-center py-6">
        <Spinner className="h-5 w-5" />
      </div>
    )
  }

  const weekly = usage?.weekly ?? []
  const maxTokens = Math.max(1, ...weekly.map((item) => item.tokens))
  const active = weekly.find((item) => item.day === selected) ?? null
  const weekday = ['日', '一', '二', '三', '四', '五', '六']

  return (
    <div>
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
          <p className="text-[10px] tracking-[0.12em] text-white/45">调用次数</p>
          <p className="mt-1 font-display text-[22px] leading-none text-ink-100">
            {usage?.total_calls ?? 0}
            <span className="ml-1 text-[10px] text-white/45">次</span>
          </p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
          <p className="text-[10px] tracking-[0.12em] text-white/45">花费（估算）</p>
          <p className="mt-1 font-display text-[22px] leading-none text-gold-soft">
            ¥{(usage?.cost ?? 0).toFixed(2)}
          </p>
        </div>
      </div>

      <div className="mt-2.5 rounded-2xl border border-white/10 bg-white/[0.02] p-3">
        <div className="flex items-center justify-between">
          <p className="text-[10.5px] text-white/55">本周用量</p>
          <p className="text-[10px] text-white/35">点柱看 token</p>
        </div>
        <div className="mt-2.5 flex h-[86px] items-end gap-1.5">
          {weekly.map((item) => {
            const height = item.tokens > 0 ? Math.max(6, Math.round((item.tokens / maxTokens) * 74)) : 6
            const isActive = selected === item.day
            const date = new Date(item.day + 'T00:00:00')
            return (
              <button
                key={item.day}
                type="button"
                onClick={() => setSelected(isActive ? null : item.day)}
                aria-label={`${item.day} ${item.tokens} token`}
                className="flex flex-1 flex-col items-center justify-end gap-1"
              >
                <span
                  className={`w-full rounded-t-[3px] transition-colors ${
                    isActive ? 'bg-gold' : item.tokens > 0 ? 'bg-gold/50' : 'bg-white/20'
                  }`}
                  style={{ height }}
                />
                <span className={`text-[9px] ${isActive ? 'text-gold' : 'text-white/35'}`}>
                  {weekday[date.getDay()]}
                </span>
              </button>
            )
          })}
        </div>
        {active ? (
          <div className="mt-2 flex items-center justify-between rounded-xl bg-white/[0.04] px-2.5 py-2 text-[10.5px]">
            <span className="text-white/50">{active.day}</span>
            <span className="text-ink-100">{active.tokens.toLocaleString()} token</span>
            <span className="text-white/50">{active.calls} 次 · ¥{active.cost.toFixed(2)}</span>
          </div>
        ) : null}
      </div>

      {usage && usage.items.length > 0 ? (
        <div className="mt-2.5 space-y-1.5">
          {usage.items.map((item) => (
            <div key={item.id} className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-2.5 py-2">
              <p className="min-w-0 flex-1 truncate text-[11px] text-ink-100">{item.display_name || item.provider_id}</p>
              <span className="shrink-0 text-[10px] tabular-nums text-white/45">
                {item.calls} 次 · {item.tokens.toLocaleString()} token · ¥{item.cost.toFixed(2)}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-center text-[11px] text-white/45">个人 API 暂无使用记录</p>
      )}
    </div>
  )
}

function ApiView() {
  const { notify } = useToast()
  const [configs, setConfigs] = useState<ApiConfig[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<ApiConfig | null>(null)
  const [creating, setCreating] = useState(false)

  async function refresh() {
    setLoading(true)
    try {
      const list = await api.apiConfigs()
      setConfigs(list)
    } catch (error) {
      notify(error instanceof ApiError ? error.message : '加载失败', 'error')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (creating || editing) {
    return (
      <ApiForm
        initial={editing}
        onCancel={() => {
          setCreating(false)
          setEditing(null)
        }}
        onSaved={async () => {
          setCreating(false)
          setEditing(null)
          await refresh()
        }}
      />
    )
  }

  return (
    <div>
      {loading ? (
        <div className="flex justify-center py-6">
          <Spinner className="h-5 w-5" />
        </div>
      ) : configs.length === 0 ? (
        <p className="mt-4 text-center text-[11.5px] text-white/45">还没有配置个人 API</p>
      ) : (
        <div className="mt-3 space-y-2">
          {configs.map((cfg) => (
            <div key={cfg.id} className="rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-3">
              <div className="flex items-center gap-2">
                <ShieldCheck size={14} className="shrink-0 text-[#7ED9B4]" />
                <p className="min-w-0 flex-1 truncate text-[12.5px] text-ink-100">
                  {cfg.display_name || cfg.provider_id}
                  <span className="ml-1.5 text-[10px] text-white/40">{cfg.provider_id}</span>
                </p>
                <span className="text-[10px] tabular-nums text-white/45">{cfg.calls} 次</span>
              </div>
              <p className="mt-1 truncate text-[10.5px] text-white/45">
                {cfg.protocol === 'anthropic' ? 'Anthropic' : 'OpenAI'} · {cfg.base_url}
              </p>
              <p className="mt-0.5 text-[10.5px] text-white/45">
                密钥 {cfg.has_key ? cfg.api_key_masked : '未填写'} · 模型 {cfg.models.join('、') || '未设置'}
              </p>
              <div className="mt-2 flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setEditing(cfg)}
                  className="rounded-full border border-white/15 px-2.5 py-1 text-[10.5px] text-white/70"
                >
                  编辑
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await api.deleteApiConfig(cfg.id)
                      await refresh()
                      notify('已删除', 'success')
                    } catch (error) {
                      notify(error instanceof ApiError ? error.message : '删除失败', 'error')
                    }
                  }}
                  className="flex items-center gap-1 rounded-full border border-red-400/20 px-2.5 py-1 text-[10.5px] text-wrong-text"
                >
                  <Trash2 size={10} /> 删除
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={() => setCreating(true)}
        className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-full border border-white/15 px-3 py-2 text-[11.5px] text-white/70"
      >
        <Plus size={13} /> 添加 API
      </button>
    </div>
  )
}

function ApiForm({
  initial,
  onCancel,
  onSaved,
}: {
  initial: ApiConfig | null
  onCancel: () => void
  onSaved: () => void
}) {
  const { notify } = useToast()
  const initialProvider = initial ? guessProvider(initial.base_url) : PROVIDERS[1]
  const [provider, setProvider] = useState(initialProvider.id)
  const active = PROVIDERS.find((item) => item.id === provider) ?? initialProvider
  const [displayName, setDisplayName] = useState(initial?.display_name ?? '')
  const [baseUrl, setBaseUrl] = useState(initial?.base_url ?? initialProvider.base)
  const [protocol, setProtocol] = useState<'openai' | 'anthropic'>(
    initial?.protocol ?? initialProvider.protocol,
  )
  const [apiKey, setApiKey] = useState('')
  const [models, setModels] = useState<string[]>(initial?.models ?? [])
  const [draftModel, setDraftModel] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [picker, setPicker] = useState<'provider' | 'protocol' | 'model' | null>(null)

  useEffect(() => {
    if (!picker) return
    const node = document.querySelector('[data-picker-panel]')
    if (node) node.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [picker])

  function addModel(value?: string) {
    const model = (value ?? draftModel).trim()
    if (!model) return
    setModels((list) => (list.includes(model) ? list : [...list, model]))
    setDraftModel('')
  }

  async function submit() {
    if (!baseUrl.trim()) return setError('请填写 API 地址')
    if (!initial && !apiKey.trim()) return setError('请填写 API 密钥')
    setBusy(true)
    setError(null)
    try {
      if (initial) {
        await api.updateApiConfig(initial.id, {
          display_name: displayName || active.name,
          base_url: baseUrl,
          protocol,
          models,
          ...(apiKey ? { api_key: apiKey } : {}),
        })
      } else {
        await api.createApiConfig({
          provider_id: provider,
          display_name: displayName || active.name,
          base_url: baseUrl.trim(),
          protocol,
          api_key: apiKey.trim(),
          models,
        })
      }
      notify(initial ? '已保存' : '已添加', 'success')
      onSaved()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      {!initial ? (
        <Picker
          label="服务商"
          value={provider}
          options={PROVIDERS.map((item) => ({
            value: item.id,
            label: item.name,
            hint: item.base.replace(/^https?:\/\//, '').split('/')[0],
          }))}
          open={picker === 'provider'}
          columns={2}
          onToggle={() => setPicker(picker === 'provider' ? null : 'provider')}
          onSelect={(value) => {
            const next = PROVIDERS.find((item) => item.id === value)
            if (next) {
              setProvider(next.id)
              setBaseUrl(next.base)
              setProtocol(next.protocol)
              setModels([])
              setDraftModel('')
              setError(null)
            }
            setPicker(null)
          }}
        />
      ) : null}

      <Field label="显示名称">
        <input
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          className="input-dark"
          placeholder={active.name}
        />
      </Field>
      <Field label="API 地址">
        <input
          value={baseUrl}
          onChange={(event) => setBaseUrl(event.target.value)}
          className="input-dark"
          placeholder={active.base}
          autoCapitalize="none"
        />
      </Field>
      <div>
        <Picker
          label="API 协议"
          value={protocol}
          options={[
            { value: 'openai', label: 'OpenAI Chat Completions' },
            { value: 'anthropic', label: 'Anthropic Messages' },
          ]}
          open={picker === 'protocol'}
          onToggle={() => setPicker(picker === 'protocol' ? null : 'protocol')}
          onSelect={(value) => {
            setProtocol(value as 'openai' | 'anthropic')
            setPicker(null)
          }}
        />
        {protocol === 'anthropic' ? (
          <p className="mt-1 text-[10px] text-white/40">识别管线只走 OpenAI 兼容地址，Anthropic 需填中转站</p>
        ) : null}
      </div>
      <Field label={initial ? `API 密钥（留空不修改，当前 ${initial.api_key_masked || '未填写'}）` : 'API 密钥'}>
        <input
          type="password"
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
          className="input-dark"
          placeholder={initial ? '留空使用已保存密钥' : '输入你的 API Key'}
          autoComplete="off"
        />
      </Field>

      <div>
        <p className="mb-1.5 text-[11px] text-white/70">模型</p>
        {models.length > 0 ? (
          <div className="mb-1.5 flex flex-wrap gap-1.5">
            {models.map((model) => (
              <span
                key={model}
                className="flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.04] px-2 py-0.5 text-[10.5px] text-white/70"
              >
                {model}
                <button
                  type="button"
                  onClick={() => setModels((list) => list.filter((item) => item !== model))}
                  className="text-white/40 hover:text-wrong-text"
                  aria-label={`移除 ${model}`}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        ) : null}
        <div className="flex gap-1.5">
          <div className="relative min-w-0 flex-1">
            <input
              value={draftModel}
              onChange={(event) => setDraftModel(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  addModel()
                }
              }}
              className="input-dark !py-2 !pr-[76px] text-[12px]"
              placeholder="模型 ID"
              autoCapitalize="none"
            />
            <button
              type="button"
              onClick={() => setPicker(picker === 'model' ? null : 'model')}
              aria-label="选择模型"
              aria-expanded={picker === 'model'}
              className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5 rounded-lg px-1.5 py-1 text-[10px] text-white/45"
            >
              选模型
              <ChevronDown
                size={11}
                className={`transition-transform ${picker === 'model' ? 'rotate-180' : ''}`}
              />
            </button>
          </div>
          <button
            type="button"
            onClick={() => addModel()}
            aria-label="添加模型"
            className="flex shrink-0 items-center gap-1 rounded-xl border border-white/15 px-2.5 text-[11px] text-white/70"
          >
            <Plus size={12} />
          </button>
        </div>
        {picker === 'model' ? (
          <div data-picker-panel className="no-scrollbar mt-1.5 max-h-[196px] space-y-0.5 overflow-y-auto rounded-xl border border-white/10 bg-[#15171C] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.5)]">
            {active.models.map((model) => {
              const current = models.includes(model.id)
              return (
                <button
                  key={model.id}
                  type="button"
                  onClick={() => {
                    addModel(model.id)
                    setPicker(null)
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                    current ? 'bg-gold/[0.12] text-gold-soft' : 'text-white/75 hover:bg-white/[0.04]'
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate text-[11.5px] leading-4">{model.label}</span>
                  <span className="max-w-[52%] shrink-0 truncate text-[9px] tabular-nums text-white/30">
                    {model.id}
                  </span>
                  {current ? <Check size={12} className="shrink-0" /> : null}
                </button>
              )
            })}
          </div>
        ) : null}
      </div>

      {error ? <p className="text-[11px] text-wrong-text">{error}</p> : null}
      <div className="flex gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 rounded-full border border-white/15 px-3 py-2 text-[12px] text-white/70"
        >
          取消
        </button>
        <button
          type="button"
          onClick={submit}
          disabled={busy}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-gold px-3 py-2 text-[12px] font-medium text-[#17140A] disabled:opacity-60"
        >
          {busy ? <Spinner /> : null} {initial ? '保存' : '创建'}
        </button>
      </div>
    </div>
  )
}
