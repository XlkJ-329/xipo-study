import { useState, type FormEvent } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Cpu,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import { adminApi } from '../../lib/adminApi'
import { ApiError } from '../../lib/api'
import type { AdminLlmProvider, ProviderRole } from '../../types'
import { Modal, useToast } from '../ui'

const PROVIDER_PRESETS: Array<{
  label: string
  name: string
  protocol: 'openai' | 'anthropic'
  base_url: string
  models: string[]
  chat_model: string
  vision_model: string
}> = [
  {
    label: 'DeepSeek',
    name: 'DeepSeek 官方',
    protocol: 'openai',
    base_url: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    chat_model: 'deepseek-chat',
    vision_model: 'deepseek-chat',
  },
  {
    label: 'OpenAI',
    name: 'OpenAI',
    protocol: 'openai',
    base_url: 'https://api.openai.com/v1',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'],
    chat_model: 'gpt-4o-mini',
    vision_model: 'gpt-4o-mini',
  },
  {
    label: 'Gemini',
    name: 'Google Gemini',
    protocol: 'openai',
    base_url: 'https://generativelanguage.googleapis.com/v1beta/openai',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro'],
    chat_model: 'gemini-2.5-flash',
    vision_model: 'gemini-2.5-flash',
  },
  {
    label: '火山方舟',
    name: '火山方舟',
    protocol: 'openai',
    base_url: 'https://ark.cn-beijing.volces.com/api/v3',
    models: ['doubao-seed-1-6-250615', 'doubao-seed-1-6-flash-250615'],
    chat_model: 'doubao-seed-1-6-flash-250615',
    vision_model: 'doubao-seed-1-6-250615',
  },
  {
    label: '硅基流动',
    name: 'SiliconFlow',
    protocol: 'openai',
    base_url: 'https://api.siliconflow.cn/v1',
    models: ['Qwen/Qwen2.5-72B-Instruct', 'Qwen/Qwen2.5-VL-72B-Instruct'],
    chat_model: 'Qwen/Qwen2.5-72B-Instruct',
    vision_model: 'Qwen/Qwen2.5-VL-72B-Instruct',
  },
  {
    label: 'OpenRouter',
    name: 'OpenRouter',
    protocol: 'openai',
    base_url: 'https://openrouter.ai/api/v1',
    models: ['google/gemini-2.5-flash', 'openai/gpt-4o-mini'],
    chat_model: 'google/gemini-2.5-flash',
    vision_model: 'google/gemini-2.5-flash',
  },
  {
    label: 'Anthropic',
    name: 'Anthropic Claude',
    protocol: 'anthropic',
    base_url: 'https://api.anthropic.com/v1',
    models: ['claude-sonnet-4-5', 'claude-haiku-4-5'],
    chat_model: 'claude-sonnet-4-5',
    vision_model: 'claude-sonnet-4-5',
  },
]

function errMsg(err: unknown): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof Error && err.message) return err.message
  return '操作失败，请稍后重试'
}

function stripProto(url: string): string {
  return url.replace(/^https?:\/\//i, '')
}

function statusMeta(p: AdminLlmProvider): { label: string; tone: string } {
  if (!p.has_key) {
    return { label: '待填密钥', tone: 'border-amber-400/45 bg-amber-500/12 text-amber-200' }
  }
  if (p.role === 'disabled' || p.status === 'disabled') {
    return { label: '已停用', tone: 'border-white/15 bg-white/[0.06] text-white/55' }
  }
  if (p.status === 'error') {
    return { label: '通道异常', tone: 'border-wrong-border/50 bg-wrong-bg/35 text-wrong-text' }
  }
  if (p.role === 'primary') {
    return { label: '主用 · 已启用', tone: 'border-correct-border/45 bg-correct-bg/35 text-correct-text' }
  }
  return { label: `备用 #${p.priority}`, tone: 'border-gold/40 bg-gold/10 text-gold-soft' }
}

interface EditorDraft {
  id: number | null
  name: string
  protocol: 'openai' | 'anthropic'
  base_url: string
  api_key: string
  has_key: boolean
  api_key_masked: string
  models: string[]
  chat_model: string
  vision_model: string
  verify_model: string
  role: ProviderRole
  priority: number
}

function emptyDraft(nextPriority: number, defaultRole: ProviderRole): EditorDraft {
  return {
    id: null,
    name: '',
    protocol: 'openai',
    base_url: '',
    api_key: '',
    has_key: false,
    api_key_masked: '',
    models: [],
    chat_model: '',
    vision_model: '',
    verify_model: '',
    role: defaultRole,
    priority: nextPriority,
  }
}

export function AdminProvidersTab({
  providers,
  onChanged,
  onAskConfirm,
}: {
  providers: AdminLlmProvider[]
  onChanged: (next: AdminLlmProvider[]) => void
  onAskConfirm: (cfg: {
    title: string
    description: string
    confirmLabel: string
    danger?: boolean
    onConfirm: () => Promise<void>
  }) => void
}) {
  const { notify } = useToast()
  const [editor, setEditor] = useState<EditorDraft | null>(null)
  const [showKey, setShowKey] = useState(false)
  const [modelInput, setModelInput] = useState('')
  const [saving, setSaving] = useState(false)
  const [probingId, setProbingId] = useState<number | null>(null)
  const [probingDraft, setProbingDraft] = useState(false)
  const [fetchedModels, setFetchedModels] = useState<string[]>([])
  const [busyId, setBusyId] = useState<number | null>(null)

  const sorted = [...providers].sort((a, b) => {
    const rank = (r: ProviderRole) => (r === 'primary' ? 0 : r === 'fallback' ? 1 : 2)
    return rank(a.role) - rank(b.role) || a.priority - b.priority || a.id - b.id
  })

  const primaryProvider = sorted.find((p) => p.role === 'primary' && p.has_key)
  const fallbackProviders = sorted.filter((p) => p.role === 'fallback' && p.has_key)

  function openCreate() {
    const hasPrimary = providers.some((p) => p.role === 'primary')
    setEditor(emptyDraft(providers.length + 1, hasPrimary ? 'fallback' : 'primary'))
    setShowKey(false)
    setModelInput('')
    setFetchedModels([])
  }

  function openEdit(p: AdminLlmProvider) {
    const mergedModels = Array.from(
      new Set([p.chat_model, p.vision_model, p.verify_model || '', ...(p.models || [])].filter(Boolean)),
    )
    setEditor({
      id: p.id,
      name: p.name,
      protocol: p.protocol,
      base_url: p.base_url,
      api_key: '',
      has_key: p.has_key,
      api_key_masked: p.api_key_masked,
      models: mergedModels,
      chat_model: p.chat_model,
      vision_model: p.vision_model,
      verify_model: p.verify_model || '',
      role: p.role,
      priority: p.priority,
    })
    setShowKey(false)
    setModelInput('')
    setFetchedModels([])
  }

  function applyPreset(preset: (typeof PROVIDER_PRESETS)[number]) {
    if (!editor) return
    setEditor({
      ...editor,
      name: editor.name || preset.name,
      protocol: preset.protocol,
      base_url: preset.base_url,
      models: Array.from(new Set([...editor.models, ...preset.models])),
      chat_model: preset.chat_model,
      vision_model: preset.vision_model,
    })
  }

  function addModelToDraft(rawId?: string) {
    if (!editor) return
    const id = (rawId ?? modelInput).trim()
    if (!id) return
    const nextModels = editor.models.includes(id) ? editor.models : [...editor.models, id]
    setEditor({
      ...editor,
      models: nextModels,
      chat_model: editor.chat_model || id,
      vision_model: editor.vision_model || id,
    })
    if (!rawId) setModelInput('')
  }

  function removeModelFromDraft(modelId: string) {
    if (!editor) return
    const nextModels = editor.models.filter((m) => m !== modelId)
    setEditor({
      ...editor,
      models: nextModels,
      chat_model: editor.chat_model === modelId ? nextModels[0] || '' : editor.chat_model,
      vision_model: editor.vision_model === modelId ? nextModels[0] || '' : editor.vision_model,
      verify_model: editor.verify_model === modelId ? '' : editor.verify_model,
    })
  }

  async function probeInEditor() {
    if (!editor || probingDraft) return
    if (!editor.base_url.trim()) {
      notify('请先填写 Base URL', 'error')
      return
    }
    if (!editor.api_key.trim() && !editor.id) {
      notify('请先填写 API Key', 'error')
      return
    }
    setProbingDraft(true)
    try {
      const res = await adminApi.probeProvider({
        provider_id: !editor.api_key.trim() && editor.id ? editor.id : undefined,
        protocol: editor.protocol,
        base_url: editor.base_url.trim(),
        api_key: editor.api_key.trim() || undefined,
      })
      if (!res.ok) {
        notify(res.error || '连接测试失败', 'error')
        return
      }
      setFetchedModels(res.models || [])
      notify(
        `连通成功（${res.latency_ms ?? 0}ms），获取到 ${res.models?.length ?? 0} 个可用模型`,
        'success',
      )
    } catch (err) {
      notify(errMsg(err), 'error')
    } finally {
      setProbingDraft(false)
    }
  }

  async function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editor || saving) return
    const name = editor.name.trim()
    const baseUrl = editor.base_url.trim()
    if (!name) {
      notify('请填写供应商名称', 'error')
      return
    }
    if (!/^https?:\/\//i.test(baseUrl)) {
      notify('Base URL 需以 http:// 或 https:// 开头', 'error')
      return
    }
    if (editor.id === null && !editor.api_key.trim()) {
      notify('新增供应商时请填写 API Key', 'error')
      return
    }
    const models = Array.from(
      new Set([editor.chat_model, editor.vision_model, editor.verify_model, ...editor.models].filter(Boolean)),
    )
    if (!models.length || !editor.chat_model) {
      notify('请至少添加 1 个模型并指定默认文本模型', 'error')
      return
    }

    setSaving(true)
    try {
      if (editor.id === null) {
        await adminApi.createProvider({
          name,
          protocol: editor.protocol,
          base_url: baseUrl,
          api_key: editor.api_key.trim(),
          models,
          chat_model: editor.chat_model,
          vision_model: editor.vision_model || editor.chat_model,
          verify_model: editor.verify_model || undefined,
          role: editor.role,
          priority: editor.priority,
        })
        notify(`已添加官方供应商「${name}」`, 'success')
      } else {
        await adminApi.updateProvider(editor.id, {
          name,
          protocol: editor.protocol,
          base_url: baseUrl,
          ...(editor.api_key.trim() ? { api_key: editor.api_key.trim() } : {}),
          models,
          chat_model: editor.chat_model,
          vision_model: editor.vision_model || editor.chat_model,
          verify_model: editor.verify_model,
          role: editor.role,
          priority: editor.priority,
        })
        notify(`已更新供应商「${name}」`, 'success')
      }
      const latest = await adminApi.providers()
      onChanged(latest.items ?? [])
      setEditor(null)
    } catch (err) {
      notify(errMsg(err), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function switchRole(p: AdminLlmProvider, role: ProviderRole) {
    setBusyId(p.id)
    try {
      await adminApi.updateProvider(p.id, { role })
      const latest = await adminApi.providers()
      onChanged(latest.items ?? [])
      notify(
        role === 'primary'
          ? `已将「${p.name}」设为官方主用通道`
          : role === 'fallback'
            ? `已将「${p.name}」设为备用通道`
            : `已停用「${p.name}」`,
        'success',
      )
    } catch (err) {
      notify(errMsg(err), 'error')
    } finally {
      setBusyId(null)
    }
  }

  async function probeCard(p: AdminLlmProvider) {
    setProbingId(p.id)
    try {
      const res = await adminApi.probeProvider({ provider_id: p.id })
      if (res.ok) {
        notify(`「${p.name}」连通正常（${res.latency_ms ?? 0}ms · ${res.models?.length ?? 0} 模型）`, 'success')
      } else {
        notify(`「${p.name}」测试失败：${res.error || '未知错误'}`, 'error')
      }
    } catch (err) {
      notify(errMsg(err), 'error')
    } finally {
      setProbingId(null)
    }
  }

  function askDelete(p: AdminLlmProvider) {
    onAskConfirm({
      title: `删除官方供应商「${p.name}」？`,
      description: '删除后该供应商及其加密保存的密钥将永久移除。如无其他已启用供应商，系统将回退到 .env 默认配置。',
      confirmLabel: '确认删除',
      danger: true,
      onConfirm: async () => {
        await adminApi.deleteProvider(p.id)
        onChanged(providers.filter((item) => item.id !== p.id))
        notify(`已删除供应商「${p.name}」`, 'success')
      },
    })
  }

  return (
    <div className="space-y-3">
      {/* 顶部路由链路概览条 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/15 bg-[#121316]/75 px-4 py-3.5 backdrop-blur-md">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] font-medium text-ink-100">全站官方 API 通道链</span>
            <span className="inline-flex items-center gap-1 rounded-full border border-correct-border/35 bg-correct-bg/25 px-2 py-0.5 text-[10px] text-correct-text">
              <ShieldCheck size={11} /> 密钥加密落库 · 免重启生效
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-white/65">
            <span className="rounded-md bg-white/[0.06] px-2 py-0.5 text-white/75">个人 API（用户自选优先）</span>
            <ArrowRight size={11} className="text-white/35" />
            <span
              className={`rounded-md px-2 py-0.5 ${
                primaryProvider ? 'bg-correct-bg/35 text-correct-text' : 'bg-amber-500/15 text-amber-200'
              }`}
            >
              主用：{primaryProvider ? primaryProvider.name : '未配置（回退 .env）'}
            </span>
            {fallbackProviders.map((fb, idx) => (
              <span key={fb.id} className="inline-flex items-center gap-1.5">
                <ArrowRight size={11} className="text-white/35" />
                <span className="rounded-md bg-gold/10 px-2 py-0.5 text-gold-soft">
                  备用 {idx + 1}：{fb.name}
                </span>
              </span>
            ))}
          </div>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="btn-primary shrink-0 !rounded-full !px-4 !py-2 text-[12px]"
        >
          <Plus size={14} /> 添加官方 API
        </button>
      </div>

      {/* 供应商卡片网格（HubDeck 1.10.11 风格） */}
      {sorted.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/15 bg-[#121316]/60 px-6 py-10 text-center">
          <Cpu size={24} className="mx-auto text-gold/70" />
          <p className="mt-2.5 text-[13px] text-ink-100">尚未在后台配置官方 API 供应商</p>
          <p className="mt-1 text-[11.5px] text-white/55">
            当前将使用服务器 `.env` 中的默认模型配置。添加主用与备用供应商后，主通道故障或限流将自动切换备用通道。
          </p>
          <button
            type="button"
            onClick={openCreate}
            className="btn-primary mt-4 !rounded-full !px-4 !py-2 text-[12px]"
          >
            <Plus size={14} /> 立即添加首个供应商
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {sorted.map((p) => {
            const st = statusMeta(p)
            const isPrimary = p.role === 'primary'
            const isBusy = busyId === p.id
            const isProbing = probingId === p.id
            return (
              <div
                key={p.id}
                className={`flex flex-col rounded-2xl border bg-[#121316]/75 p-4 backdrop-blur-md transition-colors ${
                  isPrimary ? 'border-gold/45 shadow-[0_0_24px_-14px_rgba(212,175,55,0.45)]' : 'border-white/12'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="truncate text-[14.5px] font-medium text-ink-100">{p.name}</h3>
                      <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] ${st.tone}`}>
                        {st.label}
                      </span>
                    </div>
                    <p className="mt-1 truncate font-mono text-[11px] text-white/55" title={p.base_url}>
                      {stripProto(p.base_url)}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-lg border border-white/10 bg-black/30 px-2 py-1 font-mono text-[10.5px] text-white/60">
                    {p.has_key ? p.api_key_masked : '未填 Key'}
                  </span>
                </div>

                <div className="my-3 h-px bg-white/[0.08]" />

                <div className="space-y-1.5 text-[11.5px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-white/50">默认文本 / 切题</span>
                    <span className="truncate font-mono text-ink-100">{p.chat_model || '—'}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-white/50">默认视觉识图</span>
                    <span className="truncate font-mono text-ink-100">{p.vision_model || p.chat_model || '—'}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-white/50">独立复核模型</span>
                    <span
                      className={`truncate font-mono ${
                        p.verify_model ? 'text-gold-soft' : 'font-sans text-[11px] text-white/40'
                      }`}
                    >
                      {p.verify_model || '复用文本默认'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-0.5 text-[10.5px] text-white/50">
                    <span>{p.protocol === 'anthropic' ? 'Anthropic Messages' : 'OpenAI Chat Completions'}</span>
                    <span className="tabular-nums">已保存 {p.models.length} 个模型</span>
                  </div>
                </div>

                {p.last_error ? (
                  <p className="mt-2.5 flex items-start gap-1.5 rounded-xl border border-wrong-border/40 bg-wrong-bg/25 px-2.5 py-1.5 text-[10.5px] text-wrong-text">
                    <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                    <span className="line-clamp-2">{p.last_error}</span>
                  </p>
                ) : null}

                <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-3.5">
                  <button
                    type="button"
                    onClick={() => openEdit(p)}
                    className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-xl border border-white/14 bg-white/[0.04] px-2.5 text-[11.5px] text-white/85 transition-colors hover:border-gold/45 hover:text-gold"
                  >
                    <Pencil size={12} /> 编辑
                  </button>

                  {!isPrimary ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void switchRole(p, 'primary')}
                      className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-xl border border-gold/40 bg-gold/10 px-2.5 text-[11.5px] text-gold-soft transition-colors hover:bg-gold/20 disabled:opacity-50"
                    >
                      <Star size={12} /> 设为主用
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void switchRole(p, 'fallback')}
                      className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-xl border border-white/14 bg-white/[0.04] px-2.5 text-[11.5px] text-white/75 transition-colors hover:border-white/25 disabled:opacity-50"
                    >
                      转为备用
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={isProbing}
                    onClick={() => void probeCard(p)}
                    className="inline-flex h-8 items-center justify-center gap-1 rounded-xl border border-white/14 bg-white/[0.04] px-3 text-[11.5px] text-white/80 transition-colors hover:border-correct-border/50 hover:text-correct-text disabled:opacity-50"
                  >
                    {isProbing ? <Loader2 size={12} className="animate-spin" /> : <PlugZap size={12} />}
                    测试
                  </button>

                  <button
                    type="button"
                    aria-label={`删除 ${p.name}`}
                    onClick={() => askDelete(p)}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-wrong-border/40 bg-wrong-bg/20 text-wrong-text transition-colors hover:bg-wrong-bg/40"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* 添加 / 编辑官方 API 弹窗 */}
      <Modal
        open={editor !== null}
        onClose={() => {
          if (!saving) setEditor(null)
        }}
        title={editor?.id === null ? '添加官方 API 供应商' : '编辑官方 API 供应商'}
        width="max-w-xl"
      >
        {editor ? (
          <form onSubmit={(e) => void saveDraft(e)} className="space-y-3.5">
            {/* 快捷预设 */}
            <div>
              <p className="mb-1.5 text-[11px] text-white/60">快捷预设（一键填入常见接口地址与示例模型）</p>
              <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-1">
                {PROVIDER_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className="shrink-0 rounded-full border border-white/12 bg-white/[0.04] px-2.5 py-1 text-[11px] text-white/75 transition-colors hover:border-gold/50 hover:text-gold"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="prov-name" className="mb-1 block text-[11.5px] text-white/75">
                  供应商名称 <span className="text-gold">*</span>
                </label>
                <input
                  id="prov-name"
                  value={editor.name}
                  onChange={(e) => setEditor({ ...editor, name: e.target.value })}
                  placeholder="例如：DeepSeek 主用 / 硅基备用"
                  className="input-dark !py-2 text-[13px]"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11.5px] text-white/75">接口协议</label>
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-black/30 p-1">
                  {(
                    [
                      ['openai', 'OpenAI 兼容'],
                      ['anthropic', 'Anthropic'],
                    ] as const
                  ).map(([proto, label]) => (
                    <button
                      key={proto}
                      type="button"
                      onClick={() => setEditor({ ...editor, protocol: proto })}
                      className={`rounded-lg py-1.5 text-[11.5px] transition-colors ${
                        editor.protocol === proto
                          ? 'bg-gold/15 font-medium text-gold-soft'
                          : 'text-white/60 hover:text-white/85'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <label htmlFor="prov-url" className="mb-1 block text-[11.5px] text-white/75">
                Base URL <span className="text-gold">*</span>
              </label>
              <input
                id="prov-url"
                value={editor.base_url}
                onChange={(e) => setEditor({ ...editor, base_url: e.target.value })}
                placeholder="https://api.openai.com/v1"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                className="input-dark !py-2 font-mono text-[12.5px]"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label htmlFor="prov-key" className="text-[11.5px] text-white/75">
                  API Key {editor.id === null ? <span className="text-gold">*</span> : null}
                </label>
                {editor.has_key ? (
                  <span className="font-mono text-[10.5px] text-white/50">
                    当前已保存：{editor.api_key_masked}（留空则保持不变）
                  </span>
                ) : null}
              </div>
              <div className="relative">
                <input
                  id="prov-key"
                  type={showKey ? 'text' : 'password'}
                  value={editor.api_key}
                  onChange={(e) => setEditor({ ...editor, api_key: e.target.value })}
                  placeholder={editor.has_key ? '留空不修改原密钥，输入新 Key 将覆盖' : '输入你的 API Key'}
                  autoComplete="off"
                  spellCheck={false}
                  className="input-dark !py-2 !pr-10 font-mono text-[12.5px]"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  aria-pressed={showKey}
                  aria-label={showKey ? '隐藏密钥' : '显示密钥'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-white/50 hover:text-gold"
                >
                  {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>

            {/* 通道角色 */}
            <div>
              <p className="mb-1.5 text-[11.5px] text-white/75">通道角色</p>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ['primary', '主用通道'],
                    ['fallback', '备用兜底'],
                    ['disabled', '暂不启用'],
                  ] as const
                ).map(([role, label]) => (
                  <button
                    key={role}
                    type="button"
                    aria-pressed={editor.role === role}
                    onClick={() => setEditor({ ...editor, role })}
                    className={`rounded-xl border py-2 text-[11.5px] transition-colors ${
                      editor.role === role
                        ? 'border-gold/55 bg-gold/12 font-medium text-gold-soft'
                        : 'border-white/10 bg-white/[0.03] text-white/65 hover:border-white/25'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* 多模型池（HubDeck 1.10.11 同款：手动添加 + 上游拉取勾选 + 设为默认） */}
            <div className="rounded-2xl border border-white/12 bg-black/30 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11.5px] font-medium text-ink-100">
                  模型列表（支持单 Key 保存多模型并指定默认）
                </span>
                <button
                  type="button"
                  disabled={probingDraft}
                  onClick={() => void probeInEditor()}
                  className="inline-flex items-center gap-1 rounded-full border border-gold/40 bg-gold/10 px-2.5 py-1 text-[10.5px] text-gold-soft hover:bg-gold/20 disabled:opacity-50"
                >
                  {probingDraft ? <RefreshCw size={11} className="animate-spin" /> : <Sparkles size={11} />}
                  拉取可用模型并测速
                </button>
              </div>

              <div className="mt-2 flex gap-1.5">
                <input
                  value={modelInput}
                  onChange={(e) => setModelInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      addModelToDraft()
                    }
                  }}
                  placeholder="输入模型 ID，如 deepseek-chat / gpt-4o-mini"
                  className="input-dark flex-1 !py-1.5 font-mono text-[12px]"
                />
                <button
                  type="button"
                  onClick={() => addModelToDraft()}
                  className="btn-ghost shrink-0 !rounded-xl !px-3 !py-1.5 text-[11.5px]"
                >
                  ＋ 添加模型
                </button>
              </div>

              {fetchedModels.length > 0 ? (
                <div className="mt-2.5 rounded-xl border border-white/10 bg-white/[0.02] p-2">
                  <p className="mb-1.5 text-[10px] text-white/55">
                    上游返回 {fetchedModels.length} 个模型（点击勾选加入本供应商）：
                  </p>
                  <div className="no-scrollbar flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                    {fetchedModels.map((m) => {
                      const added = editor.models.includes(m)
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => (added ? removeModelFromDraft(m) : addModelToDraft(m))}
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] transition-colors ${
                            added
                              ? 'border-correct-border/50 bg-correct-bg/30 text-correct-text'
                              : 'border-white/10 bg-white/[0.04] text-white/70 hover:border-gold/40'
                          }`}
                        >
                          {added ? <Check size={9} /> : <Plus size={9} />}
                          {m}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ) : null}

              {editor.models.length > 0 ? (
                <div className="mt-2.5 space-y-1.5">
                  {editor.models.map((m) => {
                    const isChat = editor.chat_model === m
                    const isVision = editor.vision_model === m
                    const isVerify = editor.verify_model === m
                    return (
                      <div
                        key={m}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#14161B] px-2.5 py-2"
                      >
                        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-ink-100">
                          {m}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setEditor({ ...editor, chat_model: m })}
                            className={`rounded-full border px-2 py-0.5 text-[10px] transition-colors ${
                              isChat
                                ? 'border-gold/60 bg-gold/18 font-medium text-gold-soft'
                                : 'border-white/10 text-white/50 hover:text-white/80'
                            }`}
                          >
                            {isChat ? '● 文本默认' : '设文本'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditor({ ...editor, vision_model: m })}
                            className={`rounded-full border px-2 py-0.5 text-[10px] transition-colors ${
                              isVision
                                ? 'border-[#6EE7B7]/50 bg-[#153A2D] font-medium text-[#6EE7B7]'
                                : 'border-white/10 text-white/50 hover:text-white/80'
                            }`}
                          >
                            {isVision ? '● 识图默认' : '设识图'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setEditor({ ...editor, verify_model: isVerify ? '' : m })
                            }
                            className={`rounded-full border px-2 py-0.5 text-[10px] transition-colors ${
                              isVerify
                                ? 'border-[#9CC7FF]/50 bg-[#1B2B44] font-medium text-[#9CC7FF]'
                                : 'border-white/10 text-white/45 hover:text-white/80'
                            }`}
                          >
                            {isVerify ? '● 复核默认' : '设复核'}
                          </button>
                          <button
                            type="button"
                            aria-label={`移除模型 ${m}`}
                            onClick={() => removeModelFromDraft(m)}
                            className="rounded-lg p-1 text-white/35 hover:text-wrong-text"
                          >
                            <X size={12} />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <p className="mt-2.5 text-center text-[11px] text-white/45">
                  暂未添加模型，可上方选预设、手动输入或点击「拉取可用模型」
                </p>
              )}
              <p className="mt-2 text-[10.5px] leading-relaxed text-white/45">
                提示：独立复核模型留空时将复用文本默认模型；建议指定异构模型做交叉复核，降低同源误判。
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => setEditor(null)}
                className="btn-ghost !py-2 text-[12px]"
              >
                取消
              </button>
              <button type="submit" disabled={saving} className="btn-primary !py-2 text-[12px]">
                {saving ? '保存中…' : editor.id === null ? '保存并接入' : '保存修改'}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>
    </div>
  )
}
