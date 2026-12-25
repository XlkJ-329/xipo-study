import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  BookOpen,
  CheckCircle2,
  Copy,
  Cpu,
  Eye,
  EyeOff,
  FileQuestion,
  Globe2,
  KeyRound,
  ListChecks,
  Loader2,
  Lock,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Shield,
  StopCircle,
  Trash2,
  Users,
} from 'lucide-react'
import { adminApi, clearAdminToken, getAdminToken, setAdminToken } from '../lib/adminApi'
import { ApiError } from '../lib/api'
import { useSiteConfig } from '../context/SiteConfigContext'
import { VISIBILITY_TONES } from '../lib/visibilityTone'
import { STAGE_LABEL, STATUS_LABEL } from '../components/upload/helpers'
import type {
  AdminBookItem,
  AdminInviteItem,
  AdminLlmProvider,
  AdminOverview,
  AdminSettings,
  AdminTaskItem,
  AdminUserItem,
  BookKind,
  UploadStage,
  UploadStatus,
  Visibility,
} from '../types'
import { AdminProvidersTab } from '../components/admin/AdminProvidersTab'
import { Modal, Spinner, Switch, useToast } from '../components/ui'

type AdminTab = 'users' | 'books' | 'invites' | 'providers' | 'tasks'
type BookVisFilter = 'all' | Visibility
type TaskFilter = 'all' | 'running' | 'review_ready' | 'failed'

interface ConfirmState {
  title: string
  description: string
  confirmLabel: string
  danger?: boolean
  onConfirm: () => Promise<void>
}

function errMsg(err: unknown): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof Error && err.message) return err.message
  return '操作失败，请稍后重试'
}

function taskStatusMeta(status: UploadStatus, stage?: UploadStage): { label: string; tone: string } {
  if (status === 'failed') {
    return { label: '处理失败', tone: 'border-wrong-border/50 bg-wrong-bg/35 text-wrong-text' }
  }
  if (status === 'cancelled') {
    return { label: '已取消', tone: 'border-white/15 bg-white/[0.06] text-white/55' }
  }
  if (status === 'completed') {
    return { label: '已入库', tone: 'border-correct-border/45 bg-correct-bg/30 text-correct-text' }
  }
  if (status === 'review_ready') {
    return { label: '待审核', tone: 'border-[#2F7D5F] bg-[#153A2D] text-[#6EE7B7]' }
  }
  const label = (stage && STAGE_LABEL[stage]) || STATUS_LABEL[status] || '处理中'
  return { label, tone: 'border-gold/45 bg-gold/12 text-gold-soft' }
}

function inviteStateMeta(inv: AdminInviteItem): { active: boolean; label: string } {
  if (inv.revoked || inv.status === 'revoked') return { active: false, label: '已撤销' }
  if (inv.used_count >= inv.max_uses || inv.status === 'used') return { active: false, label: '已用完' }
  if (inv.expires_at && Date.parse(inv.expires_at) < Date.now()) return { active: false, label: '已过期' }
  return { active: true, label: '可用' }
}

export function AdminPage({ onExit }: { onExit: () => void }) {
  const { notify } = useToast()
  const { config, refreshConfig } = useSiteConfig()
  const [authed, setAuthed] = useState(() => Boolean(getAdminToken()))
  const [username, setUsername] = useState('admin')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loginBusy, setLoginBusy] = useState(false)
  const [loginError, setLoginError] = useState<string | null>(null)

  const [tab, setTab] = useState<AdminTab>('users')
  const [overview, setOverview] = useState<AdminOverview | null>(null)
  const [adminSettings, setAdminSettings] = useState<AdminSettings>({
    invite_required: config.invite_required,
    captcha_enabled: config.captcha_enabled,
    max_pages_per_task: config.upload_limits.max_pages_per_task,
  })
  const [savingSettings, setSavingSettings] = useState(false)

  const [users, setUsers] = useState<AdminUserItem[]>([])
  const [books, setBooks] = useState<AdminBookItem[]>([])
  const [invites, setInvites] = useState<AdminInviteItem[]>([])
  const [providers, setProviders] = useState<AdminLlmProvider[]>([])
  const [tasks, setTasks] = useState<AdminTaskItem[]>([])
  const [query, setQuery] = useState('')
  const [bookVisFilter, setBookVisFilter] = useState<BookVisFilter>('all')
  const [taskFilter, setTaskFilter] = useState<TaskFilter>('all')
  const [onlyValidInvites, setOnlyValidInvites] = useState(false)
  const [loading, setLoading] = useState(false)

  // 弹窗状态
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)

  const [inviteModal, setInviteModal] = useState(false)
  const [inviteNote, setInviteNote] = useState('')
  const [inviteUses, setInviteUses] = useState('1')
  const [inviteDays, setInviteDays] = useState('7')
  const [inviteBusy, setInviteBusy] = useState(false)

  const [passwdTarget, setPasswdTarget] = useState<AdminUserItem | null>(null)
  const [newPassword, setNewPassword] = useState('')
  const [passwdBusy, setPasswdBusy] = useState(false)

  const [editBookTarget, setEditBookTarget] = useState<AdminBookItem | null>(null)
  const [editBookTitle, setEditBookTitle] = useState('')
  const [editBookSubject, setEditBookSubject] = useState('')
  const [editBookSchool, setEditBookSchool] = useState('')
  const [editBookKind, setEditBookKind] = useState<BookKind>('真题')
  const [editBookVisibility, setEditBookVisibility] = useState<Visibility>('private')
  const [editBookDesc, setEditBookDesc] = useState('')
  const [editBookBusy, setEditBookBusy] = useState(false)

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const [ov, u, b, t] = await Promise.all([
        adminApi.overview(),
        adminApi.users({ q: query.trim() || undefined, limit: 50 }),
        adminApi.books({ q: query.trim() || undefined, limit: 50 }),
        adminApi.tasks({ limit: 40 }),
      ])
      setOverview(ov)
      setUsers(u.items ?? [])
      setBooks(b.items ?? [])
      setTasks(t.items ?? [])

      const [invRes, setRes, provRes] = await Promise.allSettled([
        adminApi.invites(),
        adminApi.settings(),
        adminApi.providers(),
      ])
      if (invRes.status === 'fulfilled') setInvites(invRes.value.items ?? [])
      if (setRes.status === 'fulfilled') setAdminSettings(setRes.value)
      if (provRes.status === 'fulfilled') setProviders(provRes.value.items ?? [])
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearAdminToken()
        setAuthed(false)
        notify('管理员会话已失效，请重新登录', 'error')
      } else {
        notify(errMsg(err), 'error')
      }
    } finally {
      setLoading(false)
    }
  }, [notify, query])

  useEffect(() => {
    if (!authed) return
    void loadAll()
  }, [authed, loadAll])

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (loginBusy) return
    setLoginError(null)
    if (!username.trim() || !password) {
      setLoginError('请输入管理员账号与密码')
      return
    }
    setLoginBusy(true)
    try {
      const res = await adminApi.login(username.trim(), password)
      const token = res.token || res.access_token || ''
      if (!token) throw new Error('后端未返回管理员令牌')
      setAdminToken(token)
      setPassword('')
      setAuthed(true)
      notify('已进入管理后台', 'success')
    } catch (err) {
      setLoginError(errMsg(err))
    } finally {
      setLoginBusy(false)
    }
  }

  function logoutAdmin() {
    clearAdminToken()
    setAuthed(false)
    setOverview(null)
    notify('已退出管理后台', 'info')
  }

  async function toggleInviteRequired(next: boolean) {
    if (savingSettings) return
    const previous = adminSettings.invite_required
    setAdminSettings((s) => ({ ...s, invite_required: next }))
    setSavingSettings(true)
    try {
      const saved = await adminApi.updateSettings({ invite_required: next })
      setAdminSettings((s) => ({ ...s, ...saved }))
      void refreshConfig()
      notify(next ? '已开启邀请码注册，新用户需凭码注册' : '已关闭邀请码注册，当前开放自由注册', 'success')
    } catch (err) {
      setAdminSettings((s) => ({ ...s, invite_required: previous }))
      notify(errMsg(err), 'error')
    } finally {
      setSavingSettings(false)
    }
  }

  async function runConfirmed() {
    if (!confirmState || confirmBusy) return
    setConfirmBusy(true)
    try {
      await confirmState.onConfirm()
      setConfirmState(null)
    } catch (err) {
      notify(errMsg(err), 'error')
    } finally {
      setConfirmBusy(false)
    }
  }

  async function toggleUserDisabled(user: AdminUserItem) {
    try {
      await adminApi.setUserDisabled(user.id, !user.disabled)
      setUsers((prev) =>
        prev.map((u) => (u.id === user.id ? { ...u, disabled: !user.disabled } : u)),
      )
      notify(user.disabled ? `已恢复账号 ${user.username}` : `已禁用账号 ${user.username}`, 'success')
    } catch (err) {
      notify(errMsg(err), 'error')
    }
  }

  async function submitResetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!passwdTarget || passwdBusy) return
    if (newPassword.length < 6) {
      notify('新密码至少 6 位', 'error')
      return
    }
    setPasswdBusy(true)
    try {
      await adminApi.resetUserPassword(passwdTarget.id, newPassword)
      notify(`已重置 ${passwdTarget.username} 的密码`, 'success')
      setPasswdTarget(null)
      setNewPassword('')
    } catch (err) {
      notify(errMsg(err), 'error')
    } finally {
      setPasswdBusy(false)
    }
  }

  function askRemoveUser(user: AdminUserItem) {
    setConfirmState({
      title: `删除用户「${user.username}」？`,
      description: '将永久删除该账号及其私有资料书、答题记录与笔记，此操作不可恢复。',
      confirmLabel: '永久删除',
      danger: true,
      onConfirm: async () => {
        await adminApi.deleteUser(user.id)
        setUsers((prev) => prev.filter((u) => u.id !== user.id))
        notify(`已删除用户 ${user.username}`, 'success')
      },
    })
  }

  async function changeBookVisibility(book: AdminBookItem, next: Visibility) {
    if (book.visibility === next) return
    try {
      await adminApi.updateBook(book.id, { visibility: next })
      setBooks((prev) => prev.map((b) => (b.id === book.id ? { ...b, visibility: next } : b)))
      notify('已更新资料可见性', 'success')
    } catch (err) {
      notify(errMsg(err), 'error')
    }
  }

  async function submitEditBook(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editBookTarget || editBookBusy) return
    const title = editBookTitle.trim()
    const subject = editBookSubject.trim() || editBookTarget.subject
    const school = editBookSchool.trim() || '通用'
    const description = editBookDesc.trim()
    if (!title) {
      notify('书名不能为空', 'error')
      return
    }
    setEditBookBusy(true)
    try {
      await adminApi.updateBook(editBookTarget.id, {
        title,
        subject,
        school,
        kind: editBookKind,
        visibility: editBookVisibility,
        description,
      })
      setBooks((prev) =>
        prev.map((b) =>
          b.id === editBookTarget.id
            ? {
                ...b,
                title,
                subject,
                school,
                kind: editBookKind,
                visibility: editBookVisibility,
                description,
              }
            : b,
        ),
      )
      setEditBookTarget(null)
      notify('已更新资料书信息', 'success')
    } catch (err) {
      notify(errMsg(err), 'error')
    } finally {
      setEditBookBusy(false)
    }
  }

  function askRemoveBook(book: AdminBookItem) {
    setConfirmState({
      title: `删除资料书「${book.title}」？`,
      description: '将级联删除该资料书下所有章节、题目及关联作答记录，此操作不可恢复。',
      confirmLabel: '永久删除',
      danger: true,
      onConfirm: async () => {
        await adminApi.deleteBook(book.id)
        setBooks((prev) => prev.filter((b) => b.id !== book.id))
        notify(`已删除资料书 ${book.title}`, 'success')
      },
    })
  }

  async function createInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inviteBusy) return
    setInviteBusy(true)
    try {
      const created = await adminApi.createInvite({
        note: inviteNote.trim() || undefined,
        max_uses: Math.max(1, Number.parseInt(inviteUses, 10) || 1),
        expires_days: inviteDays.trim() ? Math.max(1, Number.parseInt(inviteDays, 10) || 7) : null,
      })
      setInvites((prev) => [created, ...prev])
      setInviteModal(false)
      setInviteNote('')
      notify(`已生成邀请码：${created.code}`, 'success')
    } catch (err) {
      notify(errMsg(err), 'error')
    } finally {
      setInviteBusy(false)
    }
  }

  function askRevokeInvite(inv: AdminInviteItem) {
    setConfirmState({
      title: `撤销邀请码 ${inv.code}？`,
      description: '撤销后将无法再用于新账号注册，不影响已注册用户正常登录。',
      confirmLabel: '确认撤销',
      danger: true,
      onConfirm: async () => {
        await adminApi.revokeInvite(inv.id)
        setInvites((prev) =>
          prev.map((i) => (i.id === inv.id ? { ...i, revoked: true, status: 'revoked' } : i)),
        )
        notify(`已撤销邀请码 ${inv.code}`, 'success')
      },
    })
  }

  function askCancelTask(task: AdminTaskItem) {
    const tid = task.task_id || task.id
    setConfirmState({
      title: `强制终止任务「${task.book_title || tid.slice(0, 8)}」？`,
      description: '将立即中断该上传识别/出题任务并释放后端并发槽位。',
      confirmLabel: '确认终止',
      danger: true,
      onConfirm: async () => {
        await adminApi.cancelTask(tid)
        setTasks((prev) =>
          prev.map((t) =>
            (t.task_id || t.id) === tid ? { ...t, status: 'cancelled', stage: 'cancelled' } : t,
          ),
        )
        notify('已强制终止任务', 'success')
      },
    })
  }

  const filteredBooks = useMemo(
    () => books.filter((b) => (bookVisFilter === 'all' ? true : b.visibility === bookVisFilter)),
    [books, bookVisFilter],
  )

  const filteredInvites = useMemo(
    () => invites.filter((inv) => (!onlyValidInvites ? true : inviteStateMeta(inv).active)),
    [invites, onlyValidInvites],
  )

  const filteredTasks = useMemo(
    () =>
      tasks.filter((t) => {
        if (taskFilter === 'all') return true
        if (taskFilter === 'running') return ['queued', 'extracting', 'processing'].includes(t.status)
        if (taskFilter === 'review_ready') return t.status === 'review_ready'
        return t.status === 'failed'
      }),
    [tasks, taskFilter],
  )

  const disabledUsersCount = users.filter((u) => u.disabled).length
  const runningTasksCount = tasks.filter((t) =>
    ['queued', 'extracting', 'processing'].includes(t.status),
  ).length
  const failedTasksCount = tasks.filter((t) => t.status === 'failed').length

  if (!authed) {
    return (
      <div className="mx-auto flex h-[100dvh] w-full max-w-md flex-col items-center justify-center px-4">
        <div className="glass-dense w-full p-6">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-gold">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-gold/25 bg-gold/10">
                <Shield size={16} />
              </span>
              <h1 className="font-display text-xl text-ink-100">{config.site_name} · 管理后台</h1>
            </div>
            <button
              type="button"
              onClick={onExit}
              className="rounded-full border border-white/12 bg-white/[0.04] px-3 py-1 text-[11px] text-white/75 transition-colors hover:border-gold/40 hover:text-gold"
            >
              返回应用
            </button>
          </div>
          <p className="mt-3 text-[12px] leading-5 text-white/65">
            请使用服务端配置的管理员账号与密码登录。未设置管理密码时，后台接口默认关闭。
          </p>

          <form onSubmit={(e) => void handleLogin(e)} className="mt-5 space-y-3.5">
            <div>
              <label htmlFor="admin-user" className="mb-1.5 block text-[11.5px] text-white/75">
                管理员账号
              </label>
              <input
                id="admin-user"
                name="username"
                autoComplete="username"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="输入管理员账号"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="input-dark !py-2.5 text-[14px]"
              />
            </div>
            <div>
              <label htmlFor="admin-pass" className="mb-1.5 block text-[11.5px] text-white/75">
                管理员密码
              </label>
              <div className="relative">
                <input
                  id="admin-pass"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="输入管理员密码"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="input-dark !py-2.5 !pr-11 text-[14px]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-pressed={showPassword}
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  className="absolute right-2.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-white/50 hover:text-gold"
                >
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>
            {loginError ? (
              <p
                role="alert"
                className="rounded-xl border border-wrong-border/45 bg-wrong-bg/25 px-3 py-2 text-[11.5px] text-wrong-text"
              >
                {loginError}
              </p>
            ) : null}
            <button type="submit" disabled={loginBusy} className="btn-primary w-full !py-2.5 text-[13px]">
              {loginBusy ? <Loader2 size={15} className="animate-spin" /> : '登录管理后台'}
            </button>
          </form>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto flex h-[100dvh] w-full max-w-5xl flex-col overflow-hidden px-4 pb-5 pt-4 sm:px-6">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onExit}
            aria-label="返回主应用"
            className="rounded-full border border-white/15 bg-[#121316]/60 p-2 text-white/75 backdrop-blur-md transition-colors hover:border-gold/40 hover:text-gold"
          >
            <ArrowLeft size={15} />
          </button>
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-gold/30 bg-gold/10 text-gold">
              <Shield size={16} />
            </span>
            <div>
              <h1 className="font-display text-[19px] leading-tight text-ink-100">
                {config.site_name} · 管理后台
              </h1>
              <p className="text-[10.5px] text-white/55">
                注册邀请制：
                <span className={adminSettings.invite_required ? 'text-gold' : 'text-correct-text'}>
                  {adminSettings.invite_required ? '已开启' : '已关闭（自由注册）'}
                </span>
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="btn-ghost !rounded-full !px-3.5 !py-1.5 text-[11.5px]"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            刷新
          </button>
          <button
            type="button"
            onClick={logoutAdmin}
            className="btn-ghost !rounded-full !border-wrong-border/35 !px-3.5 !py-1.5 text-[11.5px] text-wrong-text hover:!bg-wrong-bg/25"
          >
            <LogOut size={13} />
            退出
          </button>
        </div>
      </header>

      {/* 概览统计卡 */}
      {overview ? (
        <section className="mt-3.5 grid shrink-0 grid-cols-2 gap-2.5 sm:grid-cols-4">
          <StatCard
            icon={<Users size={15} />}
            accent="text-[#9CC7FF]"
            label="用户数"
            value={overview.counts.users}
            sub={disabledUsersCount > 0 ? `已禁用 ${disabledUsersCount} 人` : '全部状态正常'}
          />
          <StatCard
            icon={<BookOpen size={15} />}
            accent="text-gold"
            label="资料书"
            value={overview.counts.books}
            sub={`共 ${overview.counts.chapters} 个章节`}
          />
          <StatCard
            icon={<FileQuestion size={15} />}
            accent="text-[#7ED9B4]"
            label="总题数"
            value={overview.counts.questions}
            sub={`累计作答 ${overview.counts.records} 次`}
          />
          <StatCard
            icon={<ListChecks size={15} />}
            accent="text-[#F2B880]"
            label="上传任务"
            value={overview.counts.upload_tasks}
            sub={
              runningTasksCount > 0
                ? `${runningTasksCount} 进行中${failedTasksCount > 0 ? ` · ${failedTasksCount} 失败` : ''}`
                : failedTasksCount > 0
                  ? `${failedTasksCount} 项需关注`
                  : '队列空闲'
            }
          />
        </section>
      ) : null}

      {/* Tab 与工具栏 */}
      <div className="mt-3.5 flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-white/15 bg-[#121316]/70 p-1 backdrop-blur-md">
          {(
            [
              ['users', '用户', Users, users.length],
              ['books', '资料书', BookOpen, books.length],
              ['invites', '邀请码', KeyRound, invites.filter((i) => inviteStateMeta(i).active).length],
              ['providers', '官方 API', Cpu, providers.filter((p) => p.role !== 'disabled' && p.has_key).length],
              ['tasks', '上传任务', ListChecks, tasks.length],
            ] as const
          ).map(([key, label, Icon, badge]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] transition-colors ${
                tab === key
                  ? 'bg-gold font-medium text-[#17140A] shadow-sm'
                  : 'text-white/70 hover:text-ink-100'
              }`}
            >
              <Icon size={13} />
              <span>{label}</span>
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10px] tabular-nums ${
                  tab === key ? 'bg-[#17140A]/15 text-[#17140A]' : 'bg-white/[0.08] text-white/65'
                }`}
              >
                {badge}
              </span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {tab === 'users' || tab === 'books' ? (
            <search>
              <div className="relative">
                <Search
                  size={13}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-white/55"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={tab === 'users' ? '搜索用户名…' : '搜索书名、科目或作者…'}
                  aria-label="搜索列表"
                  className="w-48 rounded-full border border-white/15 bg-[#121316]/70 py-1.5 pl-8 pr-3 text-[12px] text-ink-100 placeholder:text-white/45 outline-none backdrop-blur-md focus:border-gold/55 sm:w-56"
                />
              </div>
            </search>
          ) : null}

          {tab === 'books' ? (
            <div className="flex items-center gap-1 rounded-full border border-white/12 bg-[#121316]/65 p-0.5 text-[11px]">
              {(
                [
                  ['all', '全部'],
                  ['shared', '共享'],
                  ['group', '团体'],
                  ['private', '私有'],
                ] as const
              ).map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setBookVisFilter(k)}
                  className={`rounded-full px-2.5 py-1 transition-colors ${
                    bookVisFilter === k ? 'bg-white/15 text-ink-100' : 'text-white/60 hover:text-white/85'
                  }`}
                >
                  {l}
                </button>
              ))}
            </div>
          ) : null}

          {tab === 'invites' ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setOnlyValidInvites((v) => !v)}
                className={`rounded-full border px-3 py-1.5 text-[11.5px] transition-colors ${
                  onlyValidInvites
                    ? 'border-gold/50 bg-gold/12 text-gold-soft'
                    : 'border-white/15 bg-[#121316]/65 text-white/70 hover:text-ink-100'
                }`}
              >
                {onlyValidInvites ? '仅看可用' : '显示全部'}
              </button>
              <button
                type="button"
                onClick={() => setInviteModal(true)}
                className="btn-primary !rounded-full !px-3.5 !py-1.5 text-[11.5px]"
              >
                <Plus size={13} /> 生成邀请码
              </button>
            </div>
          ) : null}

          {tab === 'tasks' ? (
            <div className="flex items-center gap-1 rounded-full border border-white/12 bg-[#121316]/65 p-0.5 text-[11px]">
              {(
                [
                  ['all', '全部'],
                  ['running', '进行中'],
                  ['review_ready', '待审核'],
                  ['failed', '失败'],
                ] as const
              ).map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTaskFilter(k)}
                  className={`rounded-full px-2.5 py-1 transition-colors ${
                    taskFilter === k ? 'bg-white/15 text-ink-100' : 'text-white/60 hover:text-white/85'
                  }`}
                >
                  {l}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {/* 主内容滚动区：自然贴合内容高度，避免下方出现大块空洞 */}
      <div className="no-scrollbar mt-3 min-h-0 flex-1 overflow-y-auto pb-2">
        {tab === 'providers' ? (
          <AdminProvidersTab
            providers={providers}
            onChanged={setProviders}
            onAskConfirm={setConfirmState}
          />
        ) : (
        <>
        {tab === 'invites' ? (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/15 bg-[#121316]/75 px-4 py-3.5 backdrop-blur-md">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <p className="text-[13px] font-medium text-ink-100">注册邀请码开关</p>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] ${
                    adminSettings.invite_required
                      ? 'border-gold/45 bg-gold/12 text-gold-soft'
                      : 'border-correct-border/40 bg-correct-bg/30 text-correct-text'
                  }`}
                >
                  {adminSettings.invite_required ? '已开启' : '已关闭'}
                </span>
              </div>
              <p className="mt-1 text-[11.5px] leading-5 text-white/60">
                {adminSettings.invite_required
                  ? '新用户注册必须输入下方有效的邀请码；关闭后将开放自由注册（免重启即时生效）。'
                  : '当前处于开放注册状态，注册页不会要求填写邀请码；随时可在此开启邀请制保护额度。'}
              </p>
            </div>
            <Switch
              checked={adminSettings.invite_required}
              onChange={(next) => void toggleInviteRequired(next)}
              label="开启或关闭邀请码注册"
            />
          </div>
        ) : null}

        <div
          tabIndex={0}
          role="region"
          aria-label="管理数据列表"
          className="overflow-x-auto rounded-2xl border border-white/15 bg-[#121316]/75 p-2 backdrop-blur-md sm:p-3"
        >
          {loading && !overview ? (
            <div className="flex h-36 items-center justify-center">
              <Spinner />
            </div>
          ) : tab === 'users' ? (
            users.length === 0 ? (
              <EmptyHint text="没有匹配的账号" />
            ) : (
              <table className="w-full min-w-[540px] border-collapse text-left text-[12.5px]">
                <thead>
                  <tr className="border-b border-white/12 text-[11px] text-white/65">
                    <th className="px-3 py-2.5 font-medium">用户名</th>
                    <th className="px-3 py-2.5 font-medium">状态</th>
                    <th className="px-3 py-2.5 font-medium">资料 / 作答 / 打卡</th>
                    <th className="px-3 py-2.5 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.07]">
                  {users.map((u) => {
                    const isSystem = u.username === 'official'
                    return (
                      <tr key={u.id} className="transition-colors hover:bg-white/[0.035]">
                        <td className="px-3 py-3 font-medium text-ink-100">
                          <span>{u.username}</span>
                          {isSystem ? (
                            <span className="ml-2 rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[10px] font-normal text-white/70">
                              系统账号
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-3">
                          {u.disabled ? (
                            <span className="inline-flex items-center rounded-full border border-wrong-border/45 bg-wrong-bg/35 px-2.5 py-0.5 text-[10.5px] text-wrong-text">
                              已禁用
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-full border border-correct-border/40 bg-correct-bg/30 px-2.5 py-0.5 text-[10.5px] text-correct-text">
                              正常
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 tabular-nums text-white/70">
                          {u.book_count} 书 · {u.record_count} 题 · {u.study_days} 天
                        </td>
                        <td className="px-3 py-3 text-right">
                          {!isSystem ? (
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => void toggleUserDisabled(u)}
                                className="inline-flex h-7 w-[64px] items-center justify-center gap-1 rounded-full border border-white/15 bg-white/[0.04] text-[11px] text-white/80 transition-colors hover:border-gold/45 hover:text-gold"
                              >
                                {u.disabled ? <CheckCircle2 size={11} /> : <Ban size={11} />}
                                {u.disabled ? '解禁' : '禁用'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setPasswdTarget(u)
                                  setNewPassword('')
                                }}
                                className="inline-flex h-7 w-[52px] items-center justify-center rounded-full border border-white/15 bg-white/[0.04] text-[11px] text-white/80 transition-colors hover:border-gold/45 hover:text-gold"
                              >
                                改密
                              </button>
                              <button
                                type="button"
                                onClick={() => askRemoveUser(u)}
                                aria-label={`删除 ${u.username}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-wrong-border/40 bg-wrong-bg/20 text-wrong-text transition-colors hover:bg-wrong-bg/40"
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          ) : (
                            <span className="inline-flex h-7 items-center rounded-full border border-white/10 bg-white/[0.03] px-3 text-[11px] text-white/50">
                              受保护
                            </span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )
          ) : tab === 'books' ? (
            filteredBooks.length === 0 ? (
              <EmptyHint text="没有匹配的资料书" />
            ) : (
              <table className="w-full min-w-[600px] border-collapse text-left text-[12.5px]">
                <thead>
                  <tr className="border-b border-white/12 text-[11px] text-white/65">
                    <th className="px-3 py-2.5 font-medium">资料书</th>
                    <th className="px-3 py-2.5 font-medium">作者 · 科目</th>
                    <th className="px-3 py-2.5 font-medium">规模</th>
                    <th className="px-3 py-2.5 text-right font-medium">可见性与操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.07]">
                  {filteredBooks.map((b) => (
                    <tr key={b.id} className="transition-colors hover:bg-white/[0.035]">
                      <td className="max-w-[230px] px-3 py-3 font-medium text-ink-100">
                        <p className="truncate" title={b.title}>
                          {b.title}
                        </p>
                      </td>
                      <td className="px-3 py-3 text-white/70">
                        <p className="text-white/85">
                          {b.subject}
                          {b.kind ? (
                            <span className="ml-1.5 rounded-full border border-white/12 bg-white/[0.04] px-1.5 py-0.5 text-[9.5px] text-white/65">
                              {b.kind}
                            </span>
                          ) : null}
                        </p>
                        <p className="mt-0.5 text-[11px] text-white/50">
                          {b.owner_name} · {b.school || '通用'}
                        </p>
                      </td>
                      <td className="px-3 py-3 tabular-nums text-white/70">
                        {b.counts_by_type?.total ?? 0} 题 · {b.chapter_count} 章
                      </td>
                      <td className="px-3 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <div className="inline-flex rounded-full border border-white/12 bg-black/35 p-0.5">
                            {(
                              [
                                ['private', '私有', Lock],
                                ['group', '团体', Users],
                                ['shared', '共享', Globe2],
                              ] as const
                            ).map(([vis, label, Icon]) => {
                              const active = b.visibility === vis
                              const tone = VISIBILITY_TONES[vis]
                              return (
                                <button
                                  key={vis}
                                  type="button"
                                  aria-pressed={active}
                                  onClick={() => void changeBookVisibility(b, vis)}
                                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] transition-colors ${
                                    active
                                      ? `${tone.bg} ${tone.text} font-medium`
                                      : 'text-white/50 hover:text-white/80'
                                  }`}
                                >
                                  <Icon size={10} />
                                  {label}
                                </button>
                              )
                            })}
                          </div>
                          <button
                            type="button"
                            aria-label={`编辑 ${b.title}`}
                            onClick={() => {
                              setEditBookTarget(b)
                              setEditBookTitle(b.title)
                              setEditBookSubject(b.subject)
                              setEditBookSchool(b.school || '通用')
                              setEditBookKind(b.kind || '真题')
                              setEditBookVisibility(b.visibility)
                              setEditBookDesc(b.description || '')
                            }}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-white/[0.04] text-white/75 transition-colors hover:border-gold/45 hover:text-gold"
                          >
                            <Pencil size={12} />
                          </button>
                          <button
                            type="button"
                            aria-label={`删除资料书 ${b.title}`}
                            onClick={() => askRemoveBook(b)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-wrong-border/40 bg-wrong-bg/20 text-wrong-text transition-colors hover:bg-wrong-bg/40"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : tab === 'invites' ? (
            filteredInvites.length === 0 ? (
              <EmptyHint text={onlyValidInvites ? '当前没有可用的邀请码' : '暂无邀请码，点击右上角「生成邀请码」创建'} />
            ) : (
              <table className="w-full min-w-[540px] border-collapse text-left text-[12.5px]">
                <thead>
                  <tr className="border-b border-white/12 text-[11px] text-white/65">
                    <th className="px-3 py-2.5 font-medium">邀请码</th>
                    <th className="px-3 py-2.5 font-medium">备注</th>
                    <th className="px-3 py-2.5 font-medium">使用次数</th>
                    <th className="px-3 py-2.5 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.07]">
                  {filteredInvites.map((inv) => {
                    const state = inviteStateMeta(inv)
                    return (
                      <tr key={inv.id} className="transition-colors hover:bg-white/[0.035]">
                        <td className="px-3 py-3 font-mono text-[12.5px]">
                          <span
                            className={
                              state.active
                                ? adminSettings.invite_required
                                  ? 'text-gold'
                                  : 'text-gold/70'
                                : 'text-white/35 line-through'
                            }
                          >
                            {inv.code}
                          </span>
                        </td>
                        <td className={`px-3 py-3 ${state.active ? 'text-white/75' : 'text-white/40'}`}>
                          {inv.note || '—'}
                        </td>
                        <td className={`px-3 py-3 tabular-nums ${state.active ? 'text-white/75' : 'text-white/40'}`}>
                          {inv.used_count} / {inv.max_uses}
                        </td>
                        <td className="px-3 py-3 text-right">
                          {/* 固定列宽对齐：复制槽 66px + 状态/撤销槽 64px，彻底消除逐行错位 */}
                          <div className="inline-flex items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={!state.active}
                              onClick={() => {
                                void navigator.clipboard.writeText(inv.code)
                                notify('已复制邀请码', 'success')
                              }}
                              className={`inline-flex h-7 w-[66px] items-center justify-center gap-1 rounded-full border text-[11px] transition-colors ${
                                state.active
                                  ? 'border-white/15 bg-white/[0.04] text-white/85 hover:border-gold/50 hover:text-gold'
                                  : 'cursor-not-allowed border-white/[0.07] bg-white/[0.02] text-white/25'
                              }`}
                            >
                              <Copy size={11} />
                              复制
                            </button>
                            {state.active ? (
                              <button
                                type="button"
                                onClick={() => askRevokeInvite(inv)}
                                className="inline-flex h-7 w-[64px] items-center justify-center rounded-full border border-wrong-border/45 bg-wrong-bg/25 text-[11px] text-wrong-text transition-colors hover:bg-wrong-bg/45"
                              >
                                撤销
                              </button>
                            ) : (
                              <span className="inline-flex h-7 w-[64px] items-center justify-center rounded-full border border-white/10 bg-white/[0.03] text-[10.5px] text-white/45">
                                {state.label}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )
          ) : filteredTasks.length === 0 ? (
            <EmptyHint text="当前筛选下没有上传任务" />
          ) : (
            <table className="w-full min-w-[580px] border-collapse text-left text-[12.5px]">
              <thead>
                <tr className="border-b border-white/12 text-[11px] text-white/65">
                  <th className="px-3 py-2.5 font-medium">任务与提交人</th>
                  <th className="px-3 py-2.5 font-medium">阶段与进度</th>
                  <th className="px-3 py-2.5 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.07]">
                {filteredTasks.map((t) => {
                  const tid = t.task_id || t.id
                  const running = ['queued', 'extracting', 'processing'].includes(t.status)
                  const meta = taskStatusMeta(t.status, t.stage)
                  const pct =
                    t.total_images > 0
                      ? Math.min(100, Math.round((t.processed_images / t.total_images) * 100))
                      : 0
                  return (
                    <tr key={tid} className="transition-colors hover:bg-white/[0.035]">
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-ink-100">
                            {t.book_title || tid.slice(0, 8)}
                          </span>
                          {t.task_mode ? (
                            <span className="rounded-full border border-white/12 bg-white/[0.04] px-1.5 py-0.5 text-[9.5px] text-white/65">
                              {t.task_mode === 'generate' ? '教材出题' : '习题提取'}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 text-[11px] text-white/55">
                          {t.username || '未知用户'} · <span className="font-mono">{tid.slice(0, 8)}</span>
                        </p>
                      </td>
                      <td className="px-3 py-3">
                        {/* 固定胶囊宽 108px + 固定进度条宽 96px + 固定页数宽 44px，确保三列纵向笔直对齐 */}
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`inline-flex h-6 w-[108px] shrink-0 items-center justify-center rounded-full border px-2 text-[10.5px] whitespace-nowrap ${meta.tone}`}
                          >
                            {meta.label}
                          </span>
                          <span className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-white/10">
                            <span
                              className={`block h-full rounded-full ${
                                t.status === 'failed'
                                  ? 'bg-wrong-border'
                                  : t.status === 'review_ready' || t.status === 'completed'
                                    ? 'bg-correct-border'
                                    : 'bg-gold'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </span>
                          <span className="w-[44px] shrink-0 text-right text-[11px] tabular-nums text-white/70">
                            {t.processed_images}/{t.total_images}
                          </span>
                        </div>
                        {t.error_message ? (
                          <p className="mt-1.5 flex items-center gap-1 text-[11px] text-wrong-text">
                            <AlertTriangle size={11} className="shrink-0" />
                            <span>{t.error_message}</span>
                          </p>
                        ) : null}
                      </td>
                      <td className="px-3 py-3 text-right">
                        {running ? (
                          <button
                            type="button"
                            onClick={() => askCancelTask(t)}
                            className="inline-flex h-7 w-[68px] items-center justify-center gap-1 rounded-full border border-wrong-border/45 bg-wrong-bg/25 text-[11px] text-wrong-text transition-colors hover:bg-wrong-bg/45"
                          >
                            <StopCircle size={11} /> 终止
                          </button>
                        ) : (
                          <span className="inline-flex h-7 w-[68px] items-center justify-center text-[11px] text-white/40">
                            {t.status === 'failed' ? '已中止' : '已结束'}
                          </span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
        </>
        )}
      </div>

      {/* 统一黑金确认弹窗 */}
      <Modal
        open={confirmState !== null}
        onClose={() => {
          if (!confirmBusy) setConfirmState(null)
        }}
        title={confirmState?.title ?? ''}
        width="max-w-sm"
        align="center"
      >
        <p className="text-[12.5px] leading-6 text-white/75">{confirmState?.description}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            disabled={confirmBusy}
            onClick={() => setConfirmState(null)}
            className="btn-ghost !py-2 text-[12px]"
          >
            取消
          </button>
          <button
            type="button"
            disabled={confirmBusy}
            onClick={() => void runConfirmed()}
            className={`inline-flex items-center justify-center rounded-2xl px-4 py-2 text-[12px] font-medium transition-colors disabled:opacity-50 ${
              confirmState?.danger
                ? 'border border-wrong-border/60 bg-wrong-bg/80 text-wrong-text hover:bg-wrong-bg'
                : 'bg-gold text-[#17140A] hover:bg-gold-soft'
            }`}
          >
            {confirmBusy ? '处理中…' : confirmState?.confirmLabel}
          </button>
        </div>
      </Modal>

      {/* 生成邀请码弹窗 */}
      <Modal open={inviteModal} onClose={() => setInviteModal(false)} title="生成注册邀请码" width="max-w-sm">
        <form onSubmit={(e) => void createInvite(e)} className="space-y-3">
          <div>
            <label htmlFor="inv-note" className="mb-1 block text-[11.5px] text-white/75">
              备注（选填）
            </label>
            <input
              id="inv-note"
              value={inviteNote}
              onChange={(e) => setInviteNote(e.target.value)}
              placeholder="如：给室友 / 实验室群"
              className="input-dark !py-2 text-[13px]"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="inv-uses" className="mb-1 block text-[11.5px] text-white/75">
                可用次数
              </label>
              <input
                id="inv-uses"
                type="text"
                inputMode="numeric"
                value={inviteUses}
                onChange={(e) => setInviteUses(e.target.value)}
                className="input-dark !py-2 text-[13px]"
              />
            </div>
            <div>
              <label htmlFor="inv-days" className="mb-1 block text-[11.5px] text-white/75">
                有效天数（留空永久）
              </label>
              <input
                id="inv-days"
                type="text"
                inputMode="numeric"
                value={inviteDays}
                onChange={(e) => setInviteDays(e.target.value)}
                className="input-dark !py-2 text-[13px]"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-ghost !py-2 text-[12px]" onClick={() => setInviteModal(false)}>
              取消
            </button>
            <button type="submit" disabled={inviteBusy} className="btn-primary !py-2 text-[12px]">
              {inviteBusy ? '生成中…' : '确认生成'}
            </button>
          </div>
        </form>
      </Modal>

      {/* 重置密码弹窗 */}
      <Modal
        open={passwdTarget !== null}
        onClose={() => setPasswdTarget(null)}
        title={`重置密码 · ${passwdTarget?.username ?? ''}`}
        width="max-w-sm"
      >
        <form onSubmit={(e) => void submitResetPassword(e)} className="space-y-3">
          <div>
            <label htmlFor="reset-pw" className="mb-1 block text-[11.5px] text-white/75">
              新密码（至少 6 位）
            </label>
            <input
              id="reset-pw"
              type="password"
              autoComplete="new-password"
              placeholder="输入新密码"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="input-dark !py-2 text-[13px]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-ghost !py-2 text-[12px]" onClick={() => setPasswdTarget(null)}>
              取消
            </button>
            <button type="submit" disabled={passwdBusy} className="btn-primary !py-2 text-[12px]">
              {passwdBusy ? '提交中…' : '保存新密码'}
            </button>
          </div>
        </form>
      </Modal>

      {/* 编辑资料书弹窗 */}
      <Modal
        open={editBookTarget !== null}
        onClose={() => setEditBookTarget(null)}
        title="编辑资料书信息"
        width="max-w-md"
      >
        <form onSubmit={(e) => void submitEditBook(e)} className="space-y-3">
          <div>
            <label htmlFor="edit-book-title" className="mb-1 block text-[11.5px] text-white/75">
              资料书名 <span className="text-gold">*</span>
            </label>
            <input
              id="edit-book-title"
              value={editBookTitle}
              onChange={(e) => setEditBookTitle(e.target.value)}
              maxLength={120}
              className="input-dark !py-2 text-[13px]"
            />
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label htmlFor="edit-book-subject" className="mb-1 block text-[11.5px] text-white/75">
                所属科目
              </label>
              <input
                id="edit-book-subject"
                value={editBookSubject}
                onChange={(e) => setEditBookSubject(e.target.value)}
                maxLength={50}
                placeholder="如 细胞生物学 / 计算机"
                className="input-dark !py-2 text-[13px]"
              />
            </div>
            <div>
              <label htmlFor="edit-book-school" className="mb-1 block text-[11.5px] text-white/75">
                院校 / 来源
              </label>
              <input
                id="edit-book-school"
                value={editBookSchool}
                onChange={(e) => setEditBookSchool(e.target.value)}
                maxLength={30}
                placeholder="如 通用 / 某高校"
                className="input-dark !py-2 text-[13px]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <p className="mb-1 text-[11.5px] text-white/75">资料类型</p>
              <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-black/30 p-1">
                {(['真题', '模拟题', '练习题'] as BookKind[]).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    aria-pressed={editBookKind === kind}
                    onClick={() => setEditBookKind(kind)}
                    className={`rounded-lg py-1.5 text-[11px] transition-colors ${
                      editBookKind === kind
                        ? 'bg-gold/18 font-medium text-gold-soft'
                        : 'text-white/60 hover:text-white/85'
                    }`}
                  >
                    {kind}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-1 text-[11.5px] text-white/75">可见性</p>
              <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-black/30 p-1">
                {(
                  [
                    ['private', '私有'],
                    ['group', '团体'],
                    ['shared', '共享'],
                  ] as const
                ).map(([vis, label]) => {
                  const active = editBookVisibility === vis
                  const tone = VISIBILITY_TONES[vis]
                  return (
                    <button
                      key={vis}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setEditBookVisibility(vis)}
                      className={`rounded-lg py-1.5 text-[11px] transition-colors ${
                        active ? `${tone.bg} ${tone.text} font-medium` : 'text-white/60 hover:text-white/85'
                      }`}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          <div>
            <label htmlFor="edit-book-desc" className="mb-1 block text-[11.5px] text-white/75">
              简介（选填）
            </label>
            <textarea
              id="edit-book-desc"
              rows={2}
              maxLength={500}
              value={editBookDesc}
              onChange={(e) => setEditBookDesc(e.target.value)}
              placeholder="教材版本、年份范围或适用说明…"
              className="input-dark !py-2 text-[12.5px]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className="btn-ghost !py-2 text-[12px]" onClick={() => setEditBookTarget(null)}>
              取消
            </button>
            <button type="submit" disabled={editBookBusy} className="btn-primary !py-2 text-[12px]">
              {editBookBusy ? '保存中…' : '保存修改'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  )
}

function StatCard({
  icon,
  accent,
  label,
  value,
  sub,
}: {
  icon: React.ReactNode
  accent: string
  label: string
  value: number
  sub: string
}) {
  return (
    <div className="rounded-2xl border border-white/15 bg-[#121316]/72 px-3.5 py-3 backdrop-blur-md">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-white/65">{label}</span>
        <span className={`flex h-7 w-7 items-center justify-center rounded-xl border border-white/10 bg-black/25 ${accent}`}>
          {icon}
        </span>
      </div>
      <p className="mt-1 font-display text-[26px] leading-tight tabular-nums text-ink-100">{value}</p>
      <p className="mt-1 truncate text-[10.5px] text-white/55">{sub}</p>
    </div>
  )
}

function EmptyHint({ text }: { text: string }) {
  return <p className="py-10 text-center text-[12px] text-white/55">{text}</p>
}
