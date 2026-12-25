import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ApiError, api } from '../lib/api'
import type { Preferences, User } from '../types'
import { BackButton, Spinner, Switch, useToast } from './ui'

type PrefKey = keyof Preferences

const GROUP_SIZES = [10, 20, 30, 50] as const
const MASTER_THRESHOLDS = [1, 2, 3] as const

function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error && error.message) return error.message
  return '保存失败，请稍后重试'
}

function choiceClass(selected: boolean): string {
  return `flex h-10 items-center justify-center gap-1 rounded-xl border px-2 text-[13px] transition-all duration-200 active:scale-[0.98] disabled:cursor-not-allowed ${
    selected
      ? 'border-gold/70 bg-gold/[0.12] text-gold shadow-gold'
      : 'border-white/10 bg-white/[0.03] text-ink-300 hover:border-white/25 hover:text-ink-100'
  }`
}

function PrefGroup({
  title,
  description,
  control,
  saving = false,
  disabled = false,
  stack = false,
}: {
  title: string
  description: string
  control: ReactNode
  saving?: boolean
  disabled?: boolean
  stack?: boolean
}) {
  return (
    <section className="glass-dense flex flex-col justify-center p-4 sm:p-5" aria-busy={saving}>
      <div className={stack ? 'flex flex-col gap-3.5' : 'flex items-center justify-between gap-4'}>
        <div className={stack ? 'min-w-0' : 'min-w-0 flex-1 sm:max-w-[19rem]'}>
          <div className="flex items-center gap-2">
            <h2 className="mr-4 shrink-0 whitespace-nowrap text-[15px] font-medium tracking-wide text-ink-100">
              {title}
            </h2>
            {saving ? <Spinner className="shrink-0 text-gold" /> : null}
          </div>
          {description ? <p className="mt-1 text-[11px] leading-relaxed text-white/70">{description}</p> : null}
        </div>
        <div className={`${stack ? 'w-full' : 'shrink-0'} transition-opacity ${disabled ? 'pointer-events-none opacity-60' : ''}`}>
          {control}
        </div>
      </div>
    </section>
  )
}

export function SettingsPage({
  user,
  onUserUpdated,
  onHome,
}: {
  user: User
  onUserUpdated: (user: User) => void
  onHome: () => void
}) {
  const { notify } = useToast()
  const [prefs, setPrefs] = useState<Preferences>(user.preferences)
  const [savingKey, setSavingKey] = useState<PrefKey | null>(null)
  const pendingRef = useRef(false)
  const saving = savingKey !== null

  useEffect(() => {
    setPrefs(user.preferences)
  }, [user.preferences])

  async function save<K extends PrefKey>(key: K, value: Preferences[K]): Promise<void> {
    if (pendingRef.current) return
    if (prefs[key] === value) return
    const previous = prefs
    const optimistic = { ...prefs, [key]: value } as Preferences
    pendingRef.current = true
    setSavingKey(key)
    setPrefs(optimistic)
    onUserUpdated({ ...user, preferences: optimistic })
    try {
      const response = await api.updatePreferences({ [key]: value } as Partial<Preferences>)
      const merged: Preferences = { ...optimistic, ...(response.preferences ?? {}) }
      setPrefs(merged)
      onUserUpdated({ ...user, preferences: merged })
    } catch (error) {
      setPrefs(previous)
      onUserUpdated({ ...user, preferences: previous })
      notify(messageOf(error), 'error')
    } finally {
      pendingRef.current = false
      setSavingKey(null)
    }
  }


  return (
    <div className="settings-page mx-auto flex h-[100dvh] w-full max-w-2xl flex-col overflow-hidden px-4 pb-[calc(74px+env(safe-area-inset-bottom))] pt-4 sm:px-6">
      <div className="flex shrink-0 items-center justify-between">
        <BackButton onClick={onHome} label="更多" />
      </div>

      <header className="mt-3 shrink-0">
        <h1 className="section-title text-[26px]">学习偏好</h1>
      </header>

      <div className="settings-grid mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <PrefGroup
          title="每组刷题量"
          description=""
          stack
          saving={savingKey === 'groupSize'}
          disabled={saving}
          control={
            <div className="grid w-full grid-cols-4 gap-2">
              {GROUP_SIZES.map((size) => (
                <button
                  key={size}
                  type="button"
                  aria-pressed={prefs.groupSize === size}
                  disabled={saving}
                  className={choiceClass(prefs.groupSize === size)}
                  onClick={() => {
                    void save('groupSize', size)
                  }}
                >
                  <span className="text-[15px] font-medium tabular-nums">{size}</span>
                  <span className="text-[10px] opacity-60">题</span>
                </button>
              ))}
            </div>
          }
        />

        <PrefGroup
          title="答对后默认展开解析"
          description=""
          saving={savingKey === 'autoExpandOnCorrect'}
          disabled={saving}
          control={
            <Switch
              checked={prefs.autoExpandOnCorrect}
              onChange={(value) => {
                void save('autoExpandOnCorrect', value)
              }}
              label="答对后默认展开解析"
            />
          }
        />

        <PrefGroup
          title="选择题选项乱序"
          description=""
          saving={savingKey === 'shuffleOptions'}
          disabled={saving}
          control={
            <Switch
              checked={Boolean(prefs.shuffleOptions)}
              onChange={(value) => {
                void save('shuffleOptions', value)
              }}
              label="选择题选项乱序"
            />
          }
        />

        <PrefGroup
          title="错题出狱条件"
          description=""
          stack
          saving={savingKey === 'masterThreshold'}
          disabled={saving}
          control={
            <div className="grid w-full grid-cols-3 gap-2">
              {MASTER_THRESHOLDS.map((count) => (
                <button
                  key={count}
                  type="button"
                  aria-pressed={prefs.masterThreshold === count}
                  disabled={saving}
                  className={choiceClass(prefs.masterThreshold === count)}
                  onClick={() => {
                    void save('masterThreshold', count)
                  }}
                >
                  <span className="text-[15px] font-medium tabular-nums">{count}</span>
                  <span className="text-[10px] opacity-60">次</span>
                </button>
              ))}
            </div>
          }
        />
      </div>

    </div>
  )
}
