import type {
  BatchResult,
  Book,
  BookKind,
  BookVote,
  BookVoteResult,
  Difficulty,
  FriendSearchResult,
  FriendsPayload,
  GradeResult,
  LastSelections,
  NoteResult,
  Overview,
  Preferences,
  PublicSiteConfig,
  QaReport,
  QuestionType,
  SessionCompletePayload,
  SessionHistory,
  SessionItem,
  SubmitResult,
  TaskMode,
  UploadCreateResult,
  UploadInspectResult,
  UploadItem,
  UploadTask,
  User,
  Visibility,
  YearPaper,
} from '../types'

const API_BASE = '/api'
export const TOKEN_KEY = 'bioquiz.token'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export const QUOTA_EVENT = 'bioquiz:quota'
export const QUOTA_NOTICE_MUTE_KEY = 'bioquiz.quotaNoticeMuted'

export function isQuotaMessage(status: number, message: string): boolean {
  if (status !== 429 && status !== 503) return false
  return /官方\s*ai|官方\s*AI|额度|次数已用完/.test(message)
}

export function isQuotaError(error: unknown): boolean {
  return error instanceof ApiError && isQuotaMessage(error.status, error.message)
}

export function quotaNoticeMuted(): boolean {
  return localStorage.getItem(QUOTA_NOTICE_MUTE_KEY) === '1'
}

function emitQuotaNotice(status: number, message: string): void {
  if (!isQuotaMessage(status, message)) return
  window.dispatchEvent(new CustomEvent(QUOTA_EVENT, { detail: { message } }))
}

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) || ''
}
export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token)
}
export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY)
}

function uploadWithProgress<T>(
  path: string,
  formData: FormData,
  onProgress?: (percent: number) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', API_BASE + path)
    const token = getToken()
    if (token) xhr.setRequestHeader('Authorization', 'Bearer ' + token)
    xhr.upload.onprogress = (event) => {
      if (!onProgress || !event.lengthComputable || event.total <= 0) return
      onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)))
    }
    xhr.onerror = () => reject(new ApiError(0, '网络异常，请检查连接后重试'))
    xhr.onload = () => {
      let data: unknown = null
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : null
      } catch {
        data = xhr.responseText
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100)
        resolve(data as T)
        return
      }
      if (xhr.status === 401) {
        clearToken()
        window.dispatchEvent(new Event('bioquiz:unauth'))
        if (window.location.pathname !== '/login') window.history.replaceState(null, '', '/login')
      }
      const detail = data && typeof data === 'object' ? (data as { detail?: unknown }).detail : null
      const message = detailToMessage(detail)
      emitQuotaNotice(xhr.status, message)
      reject(new ApiError(xhr.status, message))
    }
    xhr.send(formData)
  })
}

function responseMessage(status: number, data: unknown): string {
  const detail = (data as { detail?: unknown } | null)?.detail
  const detailMessage = detail !== undefined && detail !== null ? detailToMessage(detail) : ''
  if ((status === 429 || status === 503) && isQuotaMessage(status, detailMessage)) {
    return detailMessage
  }
  if (status === 429) return '操作过于频繁，请稍等片刻再试'
  if (status === 502 || status === 503 || status === 504) {
    return `服务暂时不可用（${status}），请稍后重试`
  }
  if (typeof data === 'string') {
    const text = data.trim()
    if (text && !text.startsWith('<') && text.length <= 120) return text
  }
  if (detailMessage) return detailMessage
  if (status >= 500) return `服务暂时不可用（${status}），请稍后重试`
  return '请求失败，请稍后重试'
}

function detailToMessage(detail: unknown): string {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    const first = detail[0] as { msg?: string; loc?: unknown[] } | string | undefined
    if (typeof first === 'string') return first
    if (first?.msg) return first.msg
  }
  if (detail && typeof detail === 'object') {
    if ('message' in detail) return String((detail as { message: unknown }).message)
    if ('msg' in detail) return String((detail as { msg: unknown }).msg)
  }
  return '请求失败，请稍后重试'
}

function normalizeTask(raw: UploadTask): UploadTask {
  const id = raw.task_id || raw.id || ''
  const eta =
    typeof raw.eta_seconds === 'number'
      ? raw.eta_seconds
      : typeof raw.remaining_seconds === 'number'
        ? raw.remaining_seconds
        : 0
  return {
    ...raw,
    id,
    task_id: id,
    remaining_seconds: eta,
    eta_seconds: eta,
    parsed_items: Array.isArray(raw.parsed_items) ? raw.parsed_items : [],
    failed_units: Array.isArray(raw.failed_units) ? raw.failed_units : [],
    warnings: Array.isArray(raw.warnings) ? raw.warnings : [],
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  auth?: boolean
  formData?: FormData
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, auth = true, formData } = options
  const headers: Record<string, string> = {}
  if (auth) {
    const token = getToken()
    if (token) headers.Authorization = `Bearer ${token}`
  }
  let payload: BodyInit | undefined
  if (formData) {
    payload = formData
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }

  let response: Response
  try {
    response = await fetch(`${API_BASE}${path}`, { method, headers, body: payload })
  } catch {
    throw new ApiError(0, '网络异常，请检查连接后重试')
  }

  if (response.status === 401 && auth) {
    clearToken()
    window.dispatchEvent(new Event('bioquiz:unauth'))
    if (window.location.pathname !== '/login') {
      window.history.replaceState(null, '', '/login')
    }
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
    const message = responseMessage(response.status, data)
    emitQuotaNotice(response.status, message)
    throw new ApiError(response.status, message)
  }
  return data as T
}

export interface CaptchaTracePoint {
  x: number
  y: number
  t: number
}

export interface CaptchaChallenge {
  id: string
  key: string
  image: string
  thumb: string
  width: number
  height: number
  thumb_x: number
  thumb_y: number
  thumb_width: number
  thumb_height: number
}

export const api = {
  publicConfig() {
    return request<PublicSiteConfig>('/config/public', { auth: false })
  },
  removedQuestions() {
    return request<{id: number; text: string; book: string; chapter: string}[]>('/user/removed-questions')
  },
  setRemoved(id: number, removed: boolean) {
    return request<{removed: boolean}>(`/user/removed-questions/${id}?removed=${removed}`, {method: 'PUT'})
  },
  captchaChallenge() {
    return request<CaptchaChallenge>('/auth/captcha', { auth: false })
  },
  verifyCaptcha(key: string, x: number, y: number, trace: CaptchaTracePoint[]) {
    return request<{ captcha_token: string; expires_in: number }>('/auth/captcha/verify', {
      method: 'POST',
      body: { key, x, y, trace },
      auth: false,
    })
  },
  register(username: string, password: string, captchaToken: string, inviteCode?: string) {
    const body: Record<string, unknown> = { username, password, captcha_token: captchaToken }
    if (inviteCode && inviteCode.trim()) body.invite_code = inviteCode.trim()
    return request<{ token: string; user: User }>('/auth/register', {
      method: 'POST',
      body,
      auth: false,
    })
  },
  login(username: string, password: string, captchaToken: string) {
    return request<{ token: string; user: User }>('/auth/login', {
      method: 'POST',
      body: { username, password, captcha_token: captchaToken },
      auth: false,
    })
  },
  me() {
    return request<User>('/user/me')
  },
  updatePreferences(preferences: Partial<Preferences>) {
    return request<{ preferences: Preferences }>('/user/preferences', {
      method: 'PUT',
      body: { preferences },
    })
  },
  updateLastSelection(mode: string, bookId: number, chapterIds: number[]) {
    return request<{ last_selections: LastSelections }>('/user/last-selection', {
      method: 'PUT',
      body: { mode, book_id: bookId, chapter_ids: chapterIds },
    })
  },
  setApiMode(mode: 'official' | 'personal') {
    return request<{ api_mode: string }>('/account/api-mode', { method: 'PUT', body: { mode } })
  },
  changePassword(oldPassword: string, newPassword: string) {
    return request<{ ok: boolean; token?: string }>('/account/password', {
      method: 'POST',
      body: { old_password: oldPassword, new_password: newPassword },
    }).then((result) => {
      if (result.token) setToken(result.token)
      return result
    })
  },
  uploadAvatar(blob: Blob) {
    const form = new FormData()
    form.append('file', blob, 'avatar.jpg')
    return request<{ avatar: string }>('/account/avatar', { method: 'POST', formData: form })
  },
  deleteAvatar() {
    return request<{ avatar: string }>('/account/avatar', { method: 'DELETE' })
  },
  apiConfigs() {
    return request<import('../types').ApiConfig[]>('/account/api-configs')
  },
  createApiConfig(payload: {
    provider_id: string
    display_name: string
    base_url: string
    protocol: 'openai' | 'anthropic'
    api_key: string
    models: string[]
  }) {
    return request<import('../types').ApiConfig>('/account/api-configs', {
      method: 'POST',
      body: payload,
    })
  },
  updateApiConfig(
    id: number,
    payload: Partial<{
      display_name: string
      base_url: string
      protocol: 'openai' | 'anthropic'
      api_key: string
      models: string[]
    }>,
  ) {
    return request<import('../types').ApiConfig>('/account/api-configs/' + id, {
      method: 'PATCH',
      body: payload,
    })
  },
  deleteApiConfig(id: number) {
    return request<{ ok: boolean }>('/account/api-configs/' + id, { method: 'DELETE' })
  },
  apiUsage() {
    return request<import('../types').ApiUsage>('/account/api-usage')
  },
  uploadRules() {
    return request<import('../types').UploadRules>('/account/upload-rules')
  },
  saveUploadRules(payload: {
    transcribe: string
    slice_rule: string
    enrich: string
    blacklist: string[]
  }) {
    return request<import('../types').UploadRules>('/account/upload-rules', {
      method: 'PUT',
      body: payload,
    })
  },
  books() {
    return request<Book[]>('/books')
  },
  createBook(
    title: string,
    subject: string,
    description: string,
    visibility: Visibility,
    kind: BookKind = '真题',
    school = '通用',
  ) {
    return request<Book>('/books', {
      method: 'POST',
      body: { title, subject, description, visibility, kind, school },
    })
  },
  renameBook(bookId: number, title: string) {
    return request<Book>(`/books/${bookId}`, {
      method: 'PATCH',
      body: { title },
    })
  },

  updateBookVisibility(
    bookId: number,
    visibility: Visibility,
    sharedUserIds?: number[] | null,
  ) {
    return request<Book>(`/books/${bookId}/visibility`, {
      method: 'PUT',
      body: { visibility, shared_user_ids: sharedUserIds ?? null },
    })
  },
  deleteBook(bookId: number) {
    return request<{ deleted: boolean; book_id: number }>(`/books/${bookId}`, {
      method: 'DELETE',
    })
  },
  createChapter(bookId: number, title: string, sortOrder = 0) {
    return request<{ id: number; book_id: number; title: string; sort_order: number }>(
      `/books/${bookId}/chapters`,
      { method: 'POST', body: { title, sort_order: sortOrder } },
    )
  },
  voteBook(bookId: number, vote: Exclude<BookVote, 0>) {
    return request<BookVoteResult>(`/books/${bookId}/vote`, {
      method: 'POST',
      body: { vote },
    })
  },
  bookYears(bookId: number) {
    return request<YearPaper[]>(`/books/${bookId}/years`)
  },
  session(params: {
    mode: string
    bookId: number
    chapterIds?: number[]
    wrongOnly?: boolean
    limit?: number
    shuffle?: boolean
    scope?: 'chapter' | 'all_random'
    yearTag?: string
  }) {
    const search = new URLSearchParams({ mode: params.mode, book_id: String(params.bookId) })
    if (params.chapterIds && params.chapterIds.length) search.set('chapter_ids', params.chapterIds.join(','))
    if (params.wrongOnly) search.set('wrong_only', 'true')
    if (params.limit) search.set('limit', String(params.limit))
    if (params.shuffle !== undefined) search.set('shuffle', String(params.shuffle))
    if (params.scope) search.set('scope', params.scope)
    if (params.yearTag) search.set('year_tag', params.yearTag)
    return request<SessionItem[]>(`/quiz/session?${search.toString()}`)
  },
  completeSession(payload: SessionCompletePayload) {
    return request<{ id: number; accuracy: number }>('/sessions/complete', {
      method: 'POST',
      body: payload,
    })
  },
  sessionHistory(limit = 50) {
    return request<SessionHistory>(`/sessions/history?limit=${limit}`)
  },
  submit(questionId: number, isCorrect: boolean | undefined, action: SubmitResultAction) {
    const body: Record<string, unknown> = { question_id: questionId, action }
    if (isCorrect !== undefined) body.is_correct = isCorrect
    return request<SubmitResult>('/quiz/submit', { method: 'POST', body })
  },
  gradeSubjective(questionId: number, userAnswer: string) {
    return request<GradeResult>('/quiz/grade-subjective', {
      method: 'POST',
      body: { question_id: questionId, user_answer: userAnswer },
    })
  },
  overview() {
    return request<Overview>('/stats/overview')
  },
  saveNote(questionId: number, content: string) {
    return request<NoteResult>(`/notes/${questionId}`, { method: 'PUT', body: { content } })
  },
  inspectUpload(files: File[]) {
    const formData = new FormData()
    files.forEach((file) => formData.append('files', file))
    return request<UploadInspectResult>('/upload/inspect', {
      method: 'POST',
      formData,
    })
  },
  createUploadTask(payload: {
    files: File[]
    bookId?: number
    newBookTitle?: string
    subject?: string
    visibility?: Visibility
    chapterTitle: string
    defaultYearTag?: string
    bookKind?: BookKind
    bookSchool?: string
    taskMode?: TaskMode
    pageRange?: string
    targetCounts?: Partial<Record<QuestionType, number>>
    difficulty?: Difficulty
    enableVerify?: boolean
    onProgress?: (percent: number) => void
  }) {
    const formData = new FormData()
    payload.files.forEach((file) => formData.append('files', file))
    if (payload.bookId) formData.append('book_id', String(payload.bookId))
    if (payload.newBookTitle) formData.append('new_book_title', payload.newBookTitle)
    if (payload.subject) formData.append('subject', payload.subject)
    if (payload.visibility) formData.append('visibility', payload.visibility)
    formData.append('chapter_title', payload.chapterTitle)
    if (payload.defaultYearTag) formData.append('default_year_tag', payload.defaultYearTag)
    if (payload.bookKind) formData.append('book_kind', payload.bookKind)
    if (payload.bookSchool) formData.append('book_school', payload.bookSchool)
    if (payload.taskMode) formData.append('task_mode', payload.taskMode)
    if (payload.pageRange) formData.append('page_range', payload.pageRange)
    if (payload.targetCounts && Object.keys(payload.targetCounts).length > 0) {
      formData.append('target_counts', JSON.stringify(payload.targetCounts))
    }
    if (payload.difficulty) formData.append('difficulty', payload.difficulty)
    if (payload.enableVerify !== undefined) {
      formData.append('enable_verify', String(payload.enableVerify))
    }
    return uploadWithProgress<UploadCreateResult>('/upload/create-task', formData, payload.onProgress).then(
      (res) => ({ ...res, task_id: res.task_id || res.id || '' }),
    )
  },
  resetProgress(bookId: number, mode: QuestionType) {
    return request<{ reset: number; book: Book }>('/progress/reset', {
      method: 'POST',
      body: { book_id: bookId, mode },
    })
  },
  latestUploadTask() {
    return request<{ task: (UploadTask & { book_id?: number }) | null }>('/upload/latest').then((res) => ({
      task: res.task ? normalizeTask(res.task) : null,
    }))
  },
  uploadTask(taskId: string) {
    return request<UploadTask>(`/upload/tasks/${taskId}`).then(normalizeTask)
  },
  cancelUploadTask(taskId: string) {
    return request<{ ok: boolean; status: string }>(`/upload/tasks/${taskId}/cancel`, {
      method: 'POST',
    })
  },
  retryFailedUploadTask(taskId: string) {
    return request<UploadTask>(`/upload/tasks/${taskId}/retry-failed`, {
      method: 'POST',
    }).then(normalizeTask)
  },
  regenerateTaskItem(taskId: string, index: number, instruction?: string) {
    return request<{ index: number; item: UploadItem; qa_report?: QaReport }>(
      `/upload/tasks/${taskId}/items/${index}/regenerate`,
      {
        method: 'POST',
        body: instruction ? { instruction } : {},
      },
    )
  },
  uploadRecords() {
    return request<{ pending: import('../types').UploadRecord[]; done: import('../types').UploadRecord[] }>(
      '/upload/records',
    )
  },
  taskItems(taskId: string) {
    return request<UploadTask>('/upload/tasks/' + taskId + '/items').then(normalizeTask)
  },
  saveTaskItems(taskId: string, items: UploadItem[]) {
    return request<UploadTask>('/upload/tasks/' + taskId + '/items', {
      method: 'PUT',
      body: { items },
    }).then(normalizeTask)
  },
  confirmUpload(taskId: string, items: UploadItem[], visibility: Visibility | null, force = false) {
    return request<BatchResult>(`/upload/tasks/${taskId}/confirm`, {
      method: 'POST',
      body: { items, visibility, force },
    })
  },
  friends() {
    return request<FriendsPayload>('/friends')
  },
  searchFriend(publicId: string) {
    return request<FriendSearchResult>(
      '/friends/search?public_id=' + encodeURIComponent(publicId),
    )
  },
  addFriend(publicId: string) {
    return request<{ status: string; request_id?: number }>('/friends/requests', {
      method: 'POST',
      body: { public_id: publicId },
    })
  },
  acceptFriend(requestId: number) {
    return request<{ friend: unknown }>(`/friends/requests/${requestId}/accept`, {
      method: 'POST',
    })
  },
  rejectFriend(requestId: number) {
    return request<{ rejected: boolean }>(`/friends/requests/${requestId}/reject`, {
      method: 'POST',
    })
  },
  setFriendAlias(userId: number, alias: string) {
    return request<{ alias: string }>(`/friends/${userId}/alias`, {
      method: 'PUT',
      body: { alias },
    })
  },
  removeFriend(userId: number) {
    return request<{ removed: boolean }>(`/friends/${userId}`, { method: 'DELETE' })
  },
}

export type SubmitResultAction = 'answer' | 'master' | 'override_correct' | 'toggle_star'
