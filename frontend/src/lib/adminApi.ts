import type {
  AdminBookItem,
  AdminInviteItem,
  AdminLlmProvider,
  AdminOverview,
  AdminProviderProbeResult,
  AdminSettings,
  AdminTaskItem,
  AdminUserItem,
  BookKind,
  ProviderRole,
  Visibility,
} from '../types'
import { ApiError } from './api'

const ADMIN_TOKEN_KEY = 'xipo.admin.token'

export function getAdminToken(): string {
  return sessionStorage.getItem(ADMIN_TOKEN_KEY) || ''
}

export function setAdminToken(token: string): void {
  sessionStorage.setItem(ADMIN_TOKEN_KEY, token)
}

export function clearAdminToken(): void {
  sessionStorage.removeItem(ADMIN_TOKEN_KEY)
}

async function adminRequest<T>(
  path: string,
  options: { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown; auth?: boolean } = {},
): Promise<T> {
  const { method = 'GET', body, auth = true } = options
  const headers: Record<string, string> = {}
  if (auth) {
    const token = getAdminToken()
    if (token) headers.Authorization = `Bearer ${token}`
  }
  let payload: BodyInit | undefined
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }

  let response: Response
  try {
    response = await fetch(`/api/admin${path}`, { method, headers, body: payload })
  } catch {
    throw new ApiError(0, '网络异常，请检查后端连接')
  }

  if (response.status === 401 && auth) {
    clearAdminToken()
  }

  const text = await response.text()
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  if (!response.ok) {
    const detail = (data as { detail?: unknown } | null)?.detail
    const message =
      typeof detail === 'string'
        ? detail
        : detail && typeof detail === 'object' && 'message' in detail
          ? String((detail as { message: unknown }).message)
          : `请求失败（${response.status}）`
    throw new ApiError(response.status, message)
  }
  return data as T
}

export interface PagedList<T> {
  total: number
  limit: number
  offset: number
  items: T[]
}

export const adminApi = {
  login(username: string, password: string) {
    return adminRequest<{ token: string; access_token?: string; admin?: string }>('/login', {
      method: 'POST',
      body: { username, password },
      auth: false,
    })
  },
  overview() {
    return adminRequest<AdminOverview>('/overview')
  },
  settings() {
    return adminRequest<AdminSettings>('/settings')
  },
  updateSettings(patch: Partial<AdminSettings>) {
    return adminRequest<AdminSettings>('/settings', {
      method: 'PATCH',
      body: patch,
    })
  },
  users(params: { q?: string; limit?: number; offset?: number } = {}) {
    const search = new URLSearchParams()
    if (params.q) search.set('q', params.q)
    if (params.limit) search.set('limit', String(params.limit))
    if (params.offset) search.set('offset', String(params.offset))
    const qs = search.toString()
    return adminRequest<PagedList<AdminUserItem>>(`/users${qs ? `?${qs}` : ''}`)
  },
  setUserDisabled(id: number, disabled: boolean) {
    return adminRequest<{ ok?: boolean; id?: number; disabled?: boolean }>(`/users/${id}`, {
      method: 'PATCH',
      body: { disabled },
    })
  },
  resetUserPassword(id: number, password: string) {
    return adminRequest<{ ok?: boolean }>(`/users/${id}/password`, {
      method: 'PUT',
      body: { password },
    })
  },
  deleteUser(id: number) {
    return adminRequest<{ ok?: boolean; deleted?: boolean }>(`/users/${id}`, {
      method: 'DELETE',
    })
  },
  books(params: { q?: string; visibility?: string; limit?: number; offset?: number } = {}) {
    const search = new URLSearchParams()
    if (params.q) search.set('q', params.q)
    if (params.visibility) search.set('visibility', params.visibility)
    if (params.limit) search.set('limit', String(params.limit))
    if (params.offset) search.set('offset', String(params.offset))
    const qs = search.toString()
    return adminRequest<PagedList<AdminBookItem>>(`/books${qs ? `?${qs}` : ''}`)
  },
  updateBook(
    id: number,
    patch: Partial<{
      title: string
      subject: string
      school: string
      kind: BookKind
      description: string
      visibility: Visibility
    }>,
  ) {
    return adminRequest<AdminBookItem>(`/books/${id}`, {
      method: 'PATCH',
      body: patch,
    })
  },
  deleteBook(id: number) {
    return adminRequest<{ ok?: boolean; deleted?: boolean }>(`/books/${id}`, {
      method: 'DELETE',
    })
  },
  tasks(params: { status?: string; limit?: number; offset?: number } = {}) {
    const search = new URLSearchParams()
    if (params.status) search.set('status', params.status)
    if (params.limit) search.set('limit', String(params.limit))
    if (params.offset) search.set('offset', String(params.offset))
    const qs = search.toString()
    return adminRequest<PagedList<AdminTaskItem>>(`/upload/tasks${qs ? `?${qs}` : ''}`)
  },
  cancelTask(taskId: string) {
    return adminRequest<{ ok: boolean; status?: string }>(`/upload/tasks/${taskId}/cancel`, {
      method: 'POST',
    })
  },
  invites() {
    return adminRequest<PagedList<AdminInviteItem> | { items: AdminInviteItem[] }>('/invites')
  },
  createInvite(payload: { note?: string; max_uses?: number; expires_days?: number | null }) {
    return adminRequest<AdminInviteItem | { ok?: boolean; invite: AdminInviteItem }>('/invites', {
      method: 'POST',
      body: {
        note: payload.note ?? '',
        max_uses: payload.max_uses ?? 1,
        days: payload.expires_days ?? 0,
      },
    }).then((res) => ('invite' in res && res.invite ? res.invite : (res as AdminInviteItem)))
  },
  revokeInvite(id: number) {
    return adminRequest<{ ok?: boolean }>(`/invites/${id}/revoke`, {
      method: 'POST',
    })
  },
  providers() {
    return adminRequest<{ items: AdminLlmProvider[] }>('/providers')
  },
  createProvider(payload: {
    name: string
    protocol: 'openai' | 'anthropic'
    base_url: string
    api_key: string
    models: string[]
    chat_model: string
    vision_model: string
    verify_model?: string
    role: ProviderRole
    priority?: number
  }) {
    return adminRequest<AdminLlmProvider>('/providers', {
      method: 'POST',
      body: payload,
    })
  },
  updateProvider(
    id: number,
    patch: Partial<{
      name: string
      protocol: 'openai' | 'anthropic'
      base_url: string
      api_key: string
      models: string[]
      chat_model: string
      vision_model: string
      verify_model: string
      role: ProviderRole
      priority: number
    }>,
  ) {
    return adminRequest<AdminLlmProvider>(`/providers/${id}`, {
      method: 'PATCH',
      body: patch,
    })
  },
  deleteProvider(id: number) {
    return adminRequest<{ ok?: boolean; deleted?: boolean }>(`/providers/${id}`, {
      method: 'DELETE',
    })
  },
  probeProvider(payload: {
    provider_id?: number
    protocol?: 'openai' | 'anthropic'
    base_url?: string
    api_key?: string
  }) {
    return adminRequest<AdminProviderProbeResult>('/providers/probe', {
      method: 'POST',
      body: payload,
    })
  },
}
