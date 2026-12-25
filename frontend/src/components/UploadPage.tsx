import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  FileArchive,
  FileImage,
  FileText,
  Globe2,
  History,
  Lock,
  ScanLine,
  Search,
  SlidersHorizontal,
  UploadCloud,
  Users,
  X,
} from 'lucide-react'
import { ApiError, api, isQuotaError, quotaNoticeMuted } from '../lib/api'
import { useSiteConfig } from '../context/SiteConfigContext'
import type {
  BatchResult,
  Book,
  BookKind,
  Difficulty,
  FriendUser,
  QuestionType,
  Subject,
  TaskMode,
  UploadInspectResult,
  UploadRecord,
  UploadTask,
  Visibility,
} from '../types'
import { UploadRecords } from './UploadRecords'
import { FriendPickerList } from './FriendPickerList'
import { ReviewPage } from './ReviewPage'
import { DocInspectPanel } from './upload/DocInspectPanel'
import { TaskModePanel } from './upload/TaskModePanel'
import {
  fileKey,
  formatBytes,
  isArchive,
  isDoc,
  isImage,
  isPageSource,
  messageOf,
  parsePageRange,
} from './upload/helpers'
import { BackButton, Modal, Spinner, useToast } from './ui'
import { VISIBILITY_TONES } from '../lib/visibilityTone'

const SUBJECT_FALLBACK = '综合'
const SUBJECT_REQUIRED_ERROR = '请填写科目（1~50 个字），如 细胞生物学、计算机组成原理、法理学。'
const SUBJECT_MAX_ERROR = '科目最多 50 个字，请精简后再提交。'

const KIND_OPTIONS: BookKind[] = ['真题', '模拟题', '练习题']
const PENDING_TASK_KEY = 'bioquiz.upload.pending'

function readPendingTask(): { taskId: string; bookId: number } | null {
  try {
    const raw = localStorage.getItem(PENDING_TASK_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { taskId?: unknown; bookId?: unknown }
    if (typeof parsed.taskId !== 'string' || !parsed.taskId) return null
    return { taskId: parsed.taskId, bookId: typeof parsed.bookId === 'number' ? parsed.bookId : 0 }
  } catch {
    return null
  }
}

function writePendingTask(taskId: string, bookId: number) {
  try {
    localStorage.setItem(PENDING_TASK_KEY, JSON.stringify({ taskId, bookId }))
  } catch {
    /* ignore */
  }
}

function clearPendingTask() {
  try {
    localStorage.removeItem(PENDING_TASK_KEY)
  } catch {
    /* ignore */
  }
}

function isSubjectError(message: string | null): boolean {
  return message === SUBJECT_REQUIRED_ERROR || message === SUBJECT_MAX_ERROR
}

type UploadMode = 'existing' | 'new'

export function UploadPage({
  books,
  onBack,
  onBooksChanged,
}: {
  books: Book[]
  onBack: () => void
  onBooksChanged: () => Promise<void> | void
}) {
  const { notify } = useToast()
  const { config } = useSiteConfig()
  const maxRequestBytes = (config.upload_limits.max_request_mb || 100) * 1024 * 1024
  const maxPagesPerTask = config.upload_limits.max_pages_per_task || 60
  const maxImagesPerTask = config.upload_limits.max_images_per_task || 50

  const ownBooks = books.filter((book) => book.is_mine)
  const [mode, setMode] = useState<UploadMode>(ownBooks.length > 0 ? 'existing' : 'new')
  const [bookId, setBookId] = useState<number | null>(ownBooks[0]?.id ?? null)
  const [bookQuery, setBookQuery] = useState('')
  const [bookFilter, setBookFilter] = useState<'all' | BookKind>('all')
  const [bookFilterAnchor, setBookFilterAnchor] = useState<{
    top: number
    bottom: number
    right: number
  } | null>(null)
  const [newBookTitle, setNewBookTitle] = useState('')
  const [newBookKind, setNewBookKind] = useState<BookKind>('真题')
  const [newBookSchool, setNewBookSchool] = useState('通用')
  const kindTouchedRef = useRef(false)
  const [subject, setSubject] = useState<Subject>(ownBooks[0]?.subject?.trim() || SUBJECT_FALLBACK)
  const [description, setDescription] = useState('')
  const [showDescription, setShowDescription] = useState(false)
  const [visibility, setVisibility] = useState<Visibility | null>('private')
  const [friends, setFriends] = useState<FriendUser[]>([])
  const [friendsLoading, setFriendsLoading] = useState(false)
  const [shareIds, setShareIds] = useState<number[]>([])
  const [friendPickerOpen, setFriendPickerOpen] = useState(false)

  // 双模式、分页与复核设置
  const [taskMode, setTaskMode] = useState<TaskMode>('extract')
  const [difficulty, setDifficulty] = useState<Difficulty>('standard')
  const [targetCounts, setTargetCounts] = useState<Partial<Record<QuestionType, number>>>({})
  const [enableVerify, setEnableVerify] = useState(true)
  const [pageRange, setPageRange] = useState('')
  const [inspectResult, setInspectResult] = useState<UploadInspectResult | null>(null)
  const [inspectLoading, setInspectLoading] = useState(false)
  const [inspectError, setInspectError] = useState<string | null>(null)

  const [chapterTitle, setChapterTitle] = useState('')
  const [uploadMode, setUploadMode] = useState<'chapter' | 'paper'>('chapter')
  const [defaultYearTag, setDefaultYearTag] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [dragOver, setDragOver] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [uploadPercent, setUploadPercent] = useState(0)
  const [formStep, setFormStep] = useState(1)
  const [agreed, setAgreed] = useState(false)
  const [agreementOpen, setAgreementOpen] = useState(false)

  const [records, setRecords] = useState<{ pending: UploadRecord[]; done: UploadRecord[] }>({
    pending: [],
    done: [],
  })
  const [recordsLoading, setRecordsLoading] = useState(false)
  const [recordsOpen, setRecordsOpen] = useState(false)
  const [reviewTask, setReviewTask] = useState<string | null>(null)

  const [taskId, setTaskId] = useState<string | null>(null)
  const [task, setTask] = useState<UploadTask | null>(null)
  const [remaining, setRemaining] = useState(0)
  const [cancelling, setCancelling] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [batch, setBatch] = useState<BatchResult | null>(null)

  const imageInput = useRef<HTMLInputElement>(null)
  const filesRef = useRef<File[]>([])
  const resumedRef = useRef(false)

  const selectedBook = books.find((book) => book.id === bookId) ?? null
  const filteredOwnBooks = ownBooks.filter((book) => {
    if (bookFilter !== 'all' && book.kind !== bookFilter) return false
    const keyword = bookQuery.trim().toLowerCase()
    if (!keyword) return true
    return (
      book.title.toLowerCase().includes(keyword) ||
      (book.subject ?? '').toLowerCase().includes(keyword)
    )
  })
  const visibilityLocked = mode === 'existing' && selectedBook !== null
  const effectiveVisibility: Visibility | null =
    visibilityLocked && selectedBook ? selectedBook.visibility : visibility
  const archiveCount = files.filter(isArchive).length
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0)

  const schoolOptions = Array.from(
    new Set(['通用', ...books.map((book) => (book.school ?? '').trim()).filter(Boolean)]),
  )

  const subjectTags = Array.from(
    new Set(books.map((book) => (book.subject ?? '').trim()).filter(Boolean)),
  ).slice(0, 16)

  function handleNewBookTitle(title: string) {
    setNewBookTitle(title)
    setFormError(null)
    if (!kindTouchedRef.current) {
      if (title.includes('模拟')) setNewBookKind('模拟题')
      else if (title.includes('练习')) setNewBookKind('练习题')
      else if (title.includes('真题')) setNewBookKind('真题')
    }
  }

  useEffect(() => {
    if (visibilityLocked && selectedBook) setVisibility(selectedBook.visibility)
  }, [visibilityLocked, selectedBook?.id, selectedBook?.visibility])

  useEffect(() => {
    if (resumedRef.current) return
    resumedRef.current = true
    const pending = readPendingTask()
    if (pending) {
      setTaskId(pending.taskId)
      return
    }
    let alive = true
    void api
      .latestUploadTask()
      .then((res) => {
        const openTask = res?.task
        if (!alive || !openTask) return
        writePendingTask(openTask.task_id, openTask.book_id ?? 0)
        setTaskId(openTask.task_id)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    const mine = bookId !== null && books.some((book) => book.id === bookId && book.is_mine)
    if (mine) return
    const firstOwn = books.find((book) => book.is_mine)?.id ?? null
    if (firstOwn !== bookId) setBookId(firstOwn)
  }, [books, bookId])

  // 自动调用预检接口，提前发现 400 页 PDF 等超大文档并拉取 PDF 目录
  useEffect(() => {
    if (!files.length) {
      setInspectResult(null)
      setInspectError(null)
      setPageRange('')
      return
    }
    let alive = true
    setInspectLoading(true)
    setInspectError(null)
    api
      .inspectUpload(files)
      .then((result) => {
        if (!alive) return
        setInspectResult(result)
        if (result.exceeds_single_task_limit && result.suggested_ranges.length > 0 && !pageRange) {
          setPageRange(result.suggested_ranges[0])
        }
      })
      .catch((err) => {
        if (!alive) return
        setInspectResult(null)
        setInspectError(messageOf(err))
      })
      .finally(() => {
        if (alive) setInspectLoading(false)
      })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files])

  function commitFiles(next: File[]) {
    filesRef.current = next
    setFiles(next)
  }

  function refreshBooksQuietly() {
    try {
      void Promise.resolve(onBooksChanged()).catch(() => undefined)
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    if (!task || !['queued', 'extracting', 'processing'].includes(task.status)) return
    const timer = window.setInterval(() => {
      setRemaining((previous) => Math.max(0, previous - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [task?.status, task?.task_id])

  async function loadRecords() {
    setRecordsLoading(true)
    try {
      const result = await api.uploadRecords()
      setRecords(result)
    } catch {
      /* ignore */
    } finally {
      setRecordsLoading(false)
    }
  }

  useEffect(() => {
    void loadRecords()
  }, [])

  useEffect(() => {
    if (task?.status === 'completed' || task?.status === 'cancelled') clearPendingTask()
    if (task?.status === 'review_ready') void loadRecords()
  }, [task?.status])

  useEffect(() => {
    if (!taskId) return
    let cancelled = false
    let inFlight = false
    let timer: number | null = null

    const stop = () => {
      if (timer !== null) {
        window.clearInterval(timer)
        timer = null
      }
    }

    const poll = async () => {
      if (cancelled || inFlight) return
      inFlight = true
      try {
        const next = await api.uploadTask(taskId)
        if (cancelled) return
        setTask((previous) => {
          if (previous?.status === 'review_ready' && next.status !== 'completed') return previous
          return next
        })
        setRemaining(next.remaining_seconds)
        if (['review_ready', 'failed', 'completed', 'cancelled'].includes(next.status)) {
          stop()
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          clearPendingTask()
          if (!cancelled) {
            setTaskId(null)
            setTask(null)
          }
          stop()
        }
      } finally {
        inFlight = false
      }
    }

    void poll()
    timer = window.setInterval(() => {
      void poll()
    }, 2000)

    return () => {
      cancelled = true
      stop()
    }
  }, [taskId])

  function messagesForFiles(nextFiles: File[]): { error: string | null; skipped: string[] } {
    const skipped: string[] = []
    const valid: File[] = []
    for (const file of nextFiles) {
      if (isPageSource(file) || isArchive(file)) valid.push(file)
      else skipped.push(file.name)
    }
    const existing = filesRef.current
    const existingArchives = existing.filter(isArchive)
    const existingPages = existing.filter(isPageSource)
    const incomingArchives = valid.filter(isArchive)
    const incomingPages = valid.filter(isPageSource)

    if (existingArchives.length + incomingArchives.length > 1) {
      return { error: '压缩包一次只能选 1 个，请拆成多批上传。', skipped }
    }
    if (
      (existingArchives.length > 0 && incomingPages.length > 0) ||
      (existingPages.length > 0 && incomingArchives.length > 0) ||
      (incomingArchives.length > 0 && incomingPages.length > 0)
    ) {
      return { error: '压缩包不能与图片/文档混选，请分开上传。', skipped }
    }
    const imageTotal = existingPages.filter(isImage).length + incomingPages.filter(isImage).length
    if (imageTotal > maxImagesPerTask) {
      return { error: `单次最多 ${maxImagesPerTask} 张图片，请分批上传。`, skipped }
    }
    const oversized = valid.find((file) => file.size > maxRequestBytes)
    if (oversized) {
      return { error: `「${oversized.name}」超过 ${config.upload_limits.max_request_mb}MB 上限。`, skipped }
    }
    const nextTotalBytes =
      existing.reduce((sum, file) => sum + file.size, 0) +
      valid.reduce((sum, file) => sum + file.size, 0)
    if (nextTotalBytes > maxRequestBytes) {
      return { error: `本次文件总大小超过 ${config.upload_limits.max_request_mb}MB，请分批上传。`, skipped }
    }
    return { error: null, skipped }
  }

  function addFiles(list: FileList | File[] | null) {
    if (!list) return
    const incoming = Array.from(list)
    if (!incoming.length) return
    setFormError(null)

    const result = messagesForFiles(incoming)
    if (result.skipped.length > 0) {
      const names = result.skipped.slice(0, 3).join('、')
      const rest = result.skipped.length > 3 ? ` 等 ${result.skipped.length} 个文件` : ''
      notify(`已跳过不支持的文件：${names}${rest}`, 'error')
    }
    if (result.error) {
      setFormError(result.error)
      notify(result.error, 'error')
      return
    }

    const known = new Set(filesRef.current.map(fileKey))
    const unique = incoming.filter((file) => {
      if (!isPageSource(file) && !isArchive(file)) return false
      if (result.skipped.includes(file.name)) return false
      const key = fileKey(file)
      if (known.has(key)) return false
      known.add(key)
      return true
    })
    if (!unique.length) {
      if (result.skipped.length === 0) notify('这些文件已在列表中', 'info')
      return
    }
    commitFiles([...filesRef.current, ...unique])
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    addFiles(event.target.files)
    event.target.value = ''
  }

  function onDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault()
    setDragOver(false)
    addFiles(event.dataTransfer.files)
  }

  function removeFile(index: number) {
    commitFiles(filesRef.current.filter((_, current) => current !== index))
    setFormError(null)
  }

  function clearFiles() {
    commitFiles([])
    setPageRange('')
    setFormError(null)
    if (imageInput.current) imageInput.current.value = ''
  }

  async function openFriendPicker() {
    setFriendPickerOpen(true)
    if (friends.length > 0 || friendsLoading) return
    setFriendsLoading(true)
    try {
      const payload = await api.friends()
      setFriends(payload.friends)
    } catch (error) {
      notify(messageOf(error), 'error')
    } finally {
      setFriendsLoading(false)
    }
  }

  function closeFriendPicker() {
    setFriendPickerOpen(false)
    if (visibility === 'group' && shareIds.length === 0) setVisibility('private')
  }

  function validateForm(): string | null {
    const currentFiles = filesRef.current
    if (!agreed) return '请先阅读并勾选上传须知。'
    if (uploadMode === 'chapter' && !chapterTitle.trim()) return '请填写章节名。'
    if (!effectiveVisibility) return '请选择可见性：私有、团体或共享。'
    if (!visibilityLocked && effectiveVisibility === 'group' && shareIds.length === 0)
      return '团体共享请至少选择一位好友。'
    if (mode === 'existing') {
      if (!bookId) return '请选择自己的资料书，或切换到「新建资料书」。'
      if (!books.some((book) => book.id === bookId && book.is_mine)) {
        return '他人的共享资料书只读，不能追加章节；请换成自己的资料书或新建一本。'
      }
    } else {
      if (!newBookTitle.trim()) return '请填写新资料书名。'
      const subjectText = subject.trim()
      if (!subjectText) return SUBJECT_REQUIRED_ERROR
      if (subjectText.length > 50) return SUBJECT_MAX_ERROR
    }
    if (!currentFiles.length) return '请选择题目图片、文档或压缩包。'
    if (inspectResult) {
      const effectiveLimit = inspectResult.max_pages_per_task || maxPagesPerTask
      const parsed = parsePageRange(pageRange, inspectResult.total_units)
      if (!parsed.valid) return parsed.error || '页码范围格式无效'
      if (parsed.count > effectiveLimit) {
        return `当前待处理 ${parsed.count} 页，超过单次上限（${effectiveLimit} 页），请填写页码范围分批上传。`
      }
    }
    return null
  }

  function goNextStep() {
    let invalid: string | null = null
    if (formStep === 1) {
      if (mode === 'existing') {
        if (!bookId) invalid = '请选择自己的资料书，或切换到「新建资料书」。'
      } else {
        if (!newBookTitle.trim()) invalid = '请填写新资料书名。'
        else if (!subject.trim()) invalid = SUBJECT_REQUIRED_ERROR
        else if (subject.trim().length > 50) invalid = SUBJECT_MAX_ERROR
      }
    }
    if (invalid) {
      setFormError(invalid)
      return
    }
    setFormError(null)
    setFormStep(2)
  }

  async function submitTask() {
    const invalid = validateForm()
    if (invalid) {
      setFormError(invalid)
      return
    }
    if (!effectiveVisibility) return
    const currentFiles = filesRef.current
    const chosenVisibility: Visibility = effectiveVisibility
    const creatingNewBook = mode === 'new'
    const subjectText = subject.trim() || SUBJECT_FALLBACK

    setSubmitting(true)
    setFormError(null)
    try {
      let createdBookId: number | null = null
      if (mode === 'new' && description.trim()) {
        const book = await api.createBook(
          newBookTitle.trim(),
          subjectText,
          description.trim(),
          chosenVisibility,
        )
        createdBookId = book.id
        setMode('existing')
        setBookId(book.id)
        refreshBooksQuietly()
      }

      const payload: Parameters<typeof api.createUploadTask>[0] = {
        files: currentFiles,
        chapterTitle: chapterTitle.trim() || '全卷',
        visibility: chosenVisibility,
        defaultYearTag: defaultYearTag.trim() || undefined,
        bookKind: newBookKind,
        bookSchool: newBookSchool,
        taskMode,
        pageRange: pageRange.trim() || undefined,
        targetCounts: taskMode === 'generate' ? targetCounts : undefined,
        difficulty: taskMode === 'generate' ? difficulty : undefined,
        enableVerify,
      }
      if (createdBookId !== null) {
        payload.bookId = createdBookId
      } else if (mode === 'existing' && bookId) {
        payload.bookId = bookId
      } else {
        payload.newBookTitle = newBookTitle.trim()
        payload.subject = subjectText
      }

      setUploadPercent(0)
      const response = await api.createUploadTask({
        ...payload,
        onProgress: (percent) => setUploadPercent(percent),
      })
      writePendingTask(response.task_id, response.book_id)
      setTaskId(response.task_id)
      setRecordsOpen(true)
      void loadRecords()
      setTask({
        task_id: response.task_id,
        status: response.status,
        stage: response.stage,
        task_mode: taskMode,
        page_range: pageRange.trim() || undefined,
        total_images: response.total_images,
        processed_images: 0,
        estimated_total_seconds: response.estimated_total_seconds,
        remaining_seconds: response.estimated_total_seconds,
        parsed_items: [],
        error_message: null,
      })
      setRemaining(response.estimated_total_seconds)

      if (chosenVisibility === 'group' && creatingNewBook) {
        try {
          await api.updateBookVisibility(response.book_id, 'group', shareIds)
          refreshBooksQuietly()
        } catch {
          notify('资料已创建，但好友共享名单没保存成功，请到资料库管理重试。', 'error')
        }
      }
      if (mode === 'new' || createdBookId !== null) refreshBooksQuietly()
      notify('任务已提交，正在后台处理', 'success')
    } catch (error) {
      const message = messageOf(error)
      setFormError(message)
      if (!isQuotaError(error) || quotaNoticeMuted()) notify(message, 'error')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleCancelTask(id: string) {
    setCancelling(true)
    try {
      await api.cancelUploadTask(id)
      clearPendingTask()
      setTask((prev) => (prev ? { ...prev, status: 'cancelled', stage: 'cancelled' } : prev))
      notify('任务已取消', 'info')
      void loadRecords()
    } catch (err) {
      notify(messageOf(err), 'error')
    } finally {
      setCancelling(false)
    }
  }

  async function handleRetryFailed(id: string) {
    setRetrying(true)
    try {
      const next = await api.retryFailedUploadTask(id)
      setTask(next)
      setTaskId(next.task_id)
      writePendingTask(next.task_id, next.book_id ?? 0)
      notify('已开始重试失败页', 'success')
    } catch (err) {
      notify(messageOf(err), 'error')
    } finally {
      setRetrying(false)
    }
  }

  function uploadAnother() {
    const freshBook = batch ? books.find((book) => book.id === batch.book_id) ?? null : null
    clearPendingTask()
    setBatch(null)
    setTaskId(null)
    setTask(null)
    setFiles([])
    filesRef.current = []
    setPageRange('')
    setInspectResult(null)
    setChapterTitle('')
    setDefaultYearTag('')
    setFormError(null)
    setFormStep(1)
    setNewBookTitle('')
    setDescription('')
    setShowDescription(false)
    if (freshBook) {
      setMode('existing')
      setBookId(freshBook.id)
      setVisibility(freshBook.visibility)
    } else if (batch?.book_id) {
      setMode('existing')
      setBookId(batch.book_id)
    }
  }

  const progressPercent =
    task && task.total_images > 0
      ? Math.min(100, Math.round((task.processed_images / task.total_images) * 100))
      : task?.status === 'review_ready'
        ? 100
        : 0

  if (reviewTask) {
    return (
      <ReviewPage
        taskId={reviewTask}
        onBack={() => {
          setReviewTask(null)
          void loadRecords()
        }}
        onConfirmed={(result) => {
          setReviewTask(null)
          setBatch(result)
          setTask((previous) =>
            previous ? { ...previous, status: 'completed', remaining_seconds: 0 } : previous,
          )
          void onBooksChanged()
          void loadRecords()
        }}
      />
    )
  }

  if (recordsOpen) {
    return (
      <UploadRecords
        pending={records.pending}
        done={records.done}
        loading={recordsLoading}
        task={task}
        progressPercent={progressPercent}
        remainingSeconds={remaining}
        cancelling={cancelling}
        retrying={retrying}
        onBack={() => setRecordsOpen(false)}
        onOpen={(id) => {
          setRecordsOpen(false)
          setReviewTask(id)
        }}
        onCancelTask={(id) => void handleCancelTask(id)}
        onRetryFailed={(id) => void handleRetryFailed(id)}
      />
    )
  }

  return (
    <div className="mx-auto flex h-[100dvh] max-w-3xl flex-col overflow-hidden px-4 pb-[calc(76px+env(safe-area-inset-bottom))] pt-4 compact:!pt-2 sm:px-6">
      <div className="flex items-center justify-between gap-3">
        <BackButton onClick={onBack} label="首页" />
        <button
          type="button"
          onClick={() => {
            setRecordsOpen(true)
            void loadRecords()
          }}
          className={`inline-flex min-w-0 items-center gap-1.5 rounded-full border px-3 py-2 text-[11.5px] transition-colors ${
            records.pending.length > 0
              ? 'animate-pulse border-[#2F7D5F] bg-[#153A2D] text-[#57D3A3]'
              : 'border-white/12 bg-white/[0.04] text-white/70 hover:text-gold'
          }`}
        >
          <History size={13} className="shrink-0" />
          <span className="truncate">上传记录</span>
          {records.pending.length > 0 ? (
            <span className="rounded-full bg-[#57D3A3]/20 px-1 text-[9px] tabular-nums text-[#8AE8C4]">
              {records.pending.length}
            </span>
          ) : null}
        </button>
      </div>

      <div className="mb-4 mt-4 flex shrink-0 items-end justify-between gap-3 compact:!mb-2 compact:!mt-2">
        <h1 className="font-display text-[26px] compact:!text-[22px] tracking-wide text-ink-100">
          上传资料与智能出题
        </h1>
        <span className="text-[10px] tabular-nums tracking-[0.16em] text-white/70">0{formStep} / 02</span>
      </div>

      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
        {batch ? (
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24 }}
            className="glass-dense p-5"
          >
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-correct-border/40 bg-correct-bg/30 text-correct-text">
                <CheckCircle2 size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[14px] text-ink-100">已入库 {batch.inserted_count} 题</p>
                <p className="mt-1 truncate text-[10.5px] text-white/60">
                  {batch.skipped_count > 0 ? `重复跳过 ${batch.skipped_count} 题 · ` : ''}
                  {books.find((book) => book.id === batch.book_id)?.title ?? ''}
                </p>
              </div>
            </div>
            <div className="mt-3.5 flex gap-2">
              <button type="button" className="btn-ghost flex-1 !py-2.5 text-[12px]" onClick={uploadAnother}>
                继续上传下一批
              </button>
              <button type="button" className="btn-primary flex-1 !py-2.5 text-[12px]" onClick={onBack}>
                回首页刷题
              </button>
            </div>
          </motion.section>
        ) : (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22 }}
            className="space-y-3 pb-3"
          >
            {formStep === 1 ? (
              <section className="glass-dense p-4 compact:!p-3 sm:p-5">
                <div className="flex items-center gap-2 text-[10.5px] uppercase tracking-[0.22em] text-gold/70">
                  <span className="h-px w-5 bg-gold/40" />
                  目标资料书
                </div>

                <div className="mt-3 grid grid-cols-2 gap-1 rounded-2xl border border-white/10 bg-black/20 p-1">
                  <button
                    type="button"
                    disabled={ownBooks.length === 0}
                    onClick={() => {
                      setMode('existing')
                      setFormError(null)
                    }}
                    className={`rounded-xl px-3 py-2 text-[12.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                      mode === 'existing' ? 'bg-white/[0.08] text-gold-soft shadow-sm' : 'text-white/70 hover:text-ink-200'
                    }`}
                  >
                    选择已有资料书
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('new')
                      setFormError(null)
                    }}
                    className={`rounded-xl px-3 py-2 text-[12.5px] transition-colors ${
                      mode === 'new' ? 'bg-white/[0.08] text-gold-soft shadow-sm' : 'text-white/70 hover:text-ink-200'
                    }`}
                  >
                    新建资料书
                  </button>
                </div>

                {mode === 'existing' ? (
                  <div className="mt-4">
                    {ownBooks.length > 0 ? (
                      <>
                        <div className="mb-2 flex items-center gap-1.5">
                          <div className="relative min-w-0 flex-1">
                            <Search
                              size={13}
                              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500"
                            />
                            <input
                              type="search"
                              value={bookQuery}
                              onChange={(event) => setBookQuery(event.target.value)}
                              className="input-dark !py-2 !pl-8 text-[12px]"
                              placeholder="搜索资料书"
                              aria-label="搜索已有资料书"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={(event) => {
                              if (bookFilterAnchor) {
                                setBookFilterAnchor(null)
                                return
                              }
                              const rect = event.currentTarget.getBoundingClientRect()
                              setBookFilterAnchor({ top: rect.top, bottom: rect.bottom, right: rect.right })
                            }}
                            aria-label="筛选资料书"
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-colors ${
                              bookFilter !== 'all'
                                ? 'border-gold/50 bg-gold/[0.08] text-gold'
                                : 'border-white/10 bg-white/[0.03] text-white/55 hover:text-gold'
                            }`}
                          >
                            <SlidersHorizontal size={15} />
                          </button>
                        </div>

                        {filteredOwnBooks.length === 0 ? (
                          <p className="rounded-2xl border border-dashed border-white/10 px-4 py-5 text-center text-[11.5px] text-white/55">
                            没有匹配的资料书。
                          </p>
                        ) : (
                          <div className="no-scrollbar max-h-[min(38dvh,300px)] space-y-1.5 overflow-y-auto">
                            {filteredOwnBooks.map((book) => {
                              const active = book.id === bookId
                              return (
                                <button
                                  key={book.id}
                                  type="button"
                                  onClick={() => {
                                    setBookId(book.id)
                                    setFormError(null)
                                  }}
                                  className={`flex w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition-colors ${
                                    active
                                      ? 'border-gold/50 bg-gold/[0.07]'
                                      : 'border-white/[0.08] bg-white/[0.02] hover:border-white/20'
                                  }`}
                                >
                                  <span
                                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                                      active ? 'bg-gold/[0.14] text-gold' : 'bg-white/[0.05] text-white/55'
                                    }`}
                                  >
                                    <BookOpen size={15} />
                                  </span>
                                  <span className="min-w-0 flex-1">
                                    <span className={`line-clamp-2 text-[12.5px] leading-[17px] ${active ? 'text-gold-soft' : 'text-ink-100'}`}>
                                      {book.title}
                                    </span>
                                    <span className="mt-1 flex items-center gap-1.5 text-[10px] text-white/55">
                                      <span className="truncate">{book.subject}</span>
                                      <span className="text-white/25">·</span>
                                      <span className="shrink-0 tabular-nums">{book.counts_by_type.total} 题</span>
                                      <span className="text-white/25">·</span>
                                      <span className={`inline-flex shrink-0 items-center gap-0.5 ${VISIBILITY_TONES[book.visibility].text}`}>
                                        {book.visibility === 'shared' ? (
                                          <Globe2 size={10} />
                                        ) : book.visibility === 'group' ? (
                                          <Users size={10} />
                                        ) : (
                                          <Lock size={10} />
                                        )}
                                        {book.visibility === 'shared'
                                          ? '共享'
                                          : book.visibility === 'group'
                                            ? '团体'
                                            : '私有'}
                                      </span>
                                    </span>
                                  </span>
                                  <span
                                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                                      active ? 'border-gold bg-gold text-[#17140A]' : 'border-white/20'
                                    }`}
                                  >
                                    {active ? <Check size={10} strokeWidth={3} /> : null}
                                  </span>
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] px-4 py-5 text-center">
                        <p className="text-[12px] text-white/70">还没有自己的资料书</p>
                        <p className="mt-1 text-[10.5px] text-white/55">切到「新建资料书」，上传时会自动创建。</p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mt-4 space-y-3.5">
                    <div>
                      <label className="mb-1.5 block text-[11px] text-white/70">
                        资料书名 <span className="text-gold">*</span>
                      </label>
                      <input
                        value={newBookTitle}
                        onChange={(event) => handleNewBookTitle(event.target.value)}
                        maxLength={120}
                        className="input-dark"
                        placeholder="如《细胞生物学 第 5 版 题库》或《计算机网络复习题》"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[11px] text-white/70">
                        科目 <span className="text-gold">*</span>
                      </label>
                      <input
                        value={subject}
                        onChange={(event) => {
                          setSubject(event.target.value)
                          setFormError(null)
                        }}
                        maxLength={50}
                        className="input-dark"
                        placeholder="如 细胞生物学 / 计算机 / 法学 / 临床医学"
                      />
                      {subjectTags.length > 0 ? (
                        <div className="no-scrollbar mt-1.5 flex gap-1.5 overflow-x-auto pb-0.5">
                          {subjectTags.map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => {
                                setSubject(tag)
                                setFormError(null)
                              }}
                              className={`shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] transition-colors ${
                                subject.trim() === tag
                                  ? 'border-gold/50 bg-gold/[0.1] text-gold'
                                  : 'border-white/10 bg-white/[0.03] text-white/70 hover:text-ink-200'
                              }`}
                            >
                              {tag}
                            </button>
                          ))}
                        </div>
                      ) : null}
                      {isSubjectError(formError) ? (
                        <p className="mt-1 flex items-center gap-1 text-[10.5px] text-wrong-text">
                          <AlertCircle size={11} /> {formError}
                        </p>
                      ) : null}
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1.5 block text-[11px] text-white/70">类型</label>
                        <div className="flex gap-1.5">
                          {KIND_OPTIONS.map((kind) => (
                            <button
                              key={kind}
                              type="button"
                              onClick={() => {
                                kindTouchedRef.current = true
                                setNewBookKind(kind)
                              }}
                              className={`flex-1 rounded-full border px-2.5 py-1.5 text-[11.5px] transition-colors ${
                                kind === newBookKind
                                  ? 'border-gold/60 bg-gold/[0.1] text-gold-soft'
                                  : 'border-white/10 bg-white/[0.03] text-white/65'
                              }`}
                            >
                              {kind}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <label className="mb-1.5 block text-[11px] text-white/70">来源/院校（选填）</label>
                        <input
                          value={newBookSchool}
                          onChange={(event) => setNewBookSchool(event.target.value)}
                          maxLength={20}
                          className="input-dark !py-2 text-[13px]"
                          placeholder="如 通用"
                        />
                        {schoolOptions.length > 1 ? (
                          <div className="no-scrollbar mt-1 flex gap-1 overflow-x-auto">
                            {schoolOptions.slice(0, 6).map((school) => (
                              <button
                                key={school}
                                type="button"
                                onClick={() => setNewBookSchool(school)}
                                className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] ${
                                  newBookSchool === school
                                    ? 'border-gold/50 bg-gold/10 text-gold'
                                    : 'border-white/10 text-white/55'
                                }`}
                              >
                                {school}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </div>
                    <div>
                      {showDescription ? (
                        <>
                          <div className="mb-1 flex items-center justify-between">
                            <label className="text-[11px] text-white/70">简介（可选）</label>
                            <button
                              type="button"
                              onClick={() => setShowDescription(false)}
                              className="text-[10px] text-white/50 hover:text-ink-200"
                            >
                              收起
                            </button>
                          </div>
                          <textarea
                            value={description}
                            onChange={(event) => setDescription(event.target.value)}
                            rows={2}
                            maxLength={500}
                            className="input-dark text-[13px]"
                            placeholder="记录教材版本、适用范围或备注…"
                          />
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setShowDescription(true)}
                          className="text-[10.5px] text-gold/75 hover:text-gold"
                        >
                          + 添加简介（可选）
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </section>
            ) : (
              <>
                <TaskModePanel
                  taskMode={taskMode}
                  difficulty={difficulty}
                  targetCounts={targetCounts}
                  enableVerify={enableVerify}
                  onChangeTaskMode={setTaskMode}
                  onChangeDifficulty={setDifficulty}
                  onChangeTargetCounts={setTargetCounts}
                  onChangeEnableVerify={setEnableVerify}
                />

                <section className="glass-dense p-4 sm:p-5">
                  <div className="flex items-center gap-2 text-[10.5px] uppercase tracking-[0.22em] text-gold/70">
                    <span className="h-px w-5 bg-gold/40" />
                    上传文件与大文档分段
                  </div>

                  <input
                    ref={imageInput}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={onFileChange}
                  />

                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => imageInput.current?.click()}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return
                      event.preventDefault()
                      imageInput.current?.click()
                    }}
                    onDragOver={(event) => {
                      event.preventDefault()
                      setDragOver(true)
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={onDrop}
                    className={`mt-3 flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-5 text-center transition-colors ${
                      dragOver
                        ? 'border-gold/50 bg-gold/[0.05]'
                        : 'border-white/15 bg-white/[0.02] hover:border-white/25'
                    }`}
                  >
                    <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-gold">
                      <UploadCloud size={20} />
                    </div>
                    <p className="mt-2 text-[13px] text-ink-200">
                      拖拽资料到这里，或
                      <span className="ml-1 text-gold underline decoration-gold/40 underline-offset-4">
                        选择文件
                      </span>
                    </p>
                    <p className="mt-1 text-[10px] text-white/60">
                      支持 PDF · DOCX · TXT · MD · JPG/PNG/WEBP · ZIP/RAR/7Z（单次 ≤ {config.upload_limits.max_request_mb}MB）
                    </p>
                  </div>

                  {files.length > 0 ? (
                    <div className="mt-3 flex items-center justify-between gap-3">
                      <p className="text-[11px] text-white/70">
                        已选 <span className="font-display text-[13px] tabular-nums text-gold-soft">{files.length}</span> 个
                        {archiveCount > 0 ? '压缩包' : '文件'} · {formatBytes(totalBytes)}
                      </p>
                      <button
                        type="button"
                        onClick={clearFiles}
                        className="text-[10.5px] text-white/70 hover:text-wrong-text"
                      >
                        清空
                      </button>
                    </div>
                  ) : null}

                  <AnimatePresence initial={false}>
                    {files.map((file, index) => (
                      <motion.div
                        key={fileKey(file)}
                        layout
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, height: 0, marginTop: 0 }}
                        transition={{ duration: 0.16 }}
                        className="mt-2 flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-[#0F1014]/80 px-3 py-2"
                      >
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-ink-300">
                          {isArchive(file) ? (
                            <FileArchive size={15} className="text-gold" />
                          ) : isDoc(file) ? (
                            <FileText size={15} className="text-gold" />
                          ) : (
                            <FileImage size={15} />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[12px] text-ink-200">{file.name}</p>
                          <p className="text-[10px] text-white/60">
                            {formatBytes(file.size)} · {isArchive(file) ? '压缩包' : isDoc(file) ? '文档' : '图片'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeFile(index)}
                          aria-label={`移除 ${file.name}`}
                          className="shrink-0 rounded-full p-1.5 text-white/65 hover:bg-wrong-bg/40 hover:text-wrong-text"
                        >
                          <X size={13} />
                        </button>
                      </motion.div>
                    ))}
                  </AnimatePresence>

                  <DocInspectPanel
                    inspect={inspectResult}
                    loading={inspectLoading}
                    error={inspectError}
                    pageRange={pageRange}
                    maxPagesLimit={maxPagesPerTask}
                    onChangePageRange={(next) => {
                      setPageRange(next)
                      setFormError(null)
                    }}
                    onSelectChapter={(title) => {
                      setUploadMode('chapter')
                      setChapterTitle(title)
                    }}
                  />
                </section>

                <section className="glass-dense p-4 sm:p-5">
                  <div className="flex items-center gap-2 text-[10.5px] uppercase tracking-[0.22em] text-gold/70">
                    <span className="h-px w-5 bg-gold/40" />
                    章节与可见性
                  </div>
                  <div className="mt-3 flex gap-1.5">
                    {(
                      [
                        ['chapter', '按章归档'],
                        ['paper', '整套试卷'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          setUploadMode(key)
                          if (key === 'paper') setChapterTitle('全卷')
                          setFormError(null)
                        }}
                        className={`flex-1 rounded-full border px-3 py-1.5 text-[11.5px] transition-colors ${
                          uploadMode === key
                            ? 'border-gold/60 bg-gold/[0.1] text-gold-soft'
                            : 'border-white/10 bg-white/[0.03] text-white/65'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {uploadMode === 'chapter' ? (
                    <div className="mt-3">
                      <label className="mb-1.5 block text-[11px] text-white/70">
                        本章名称 <span className="text-gold">*</span>
                      </label>
                      <input
                        value={chapterTitle}
                        onChange={(event) => {
                          setChapterTitle(event.target.value)
                          setFormError(null)
                        }}
                        maxLength={160}
                        className="input-dark"
                        placeholder="如：第 2 章 细胞膜与跨膜运输"
                      />
                    </div>
                  ) : null}

                  <div className="mt-3">
                    <label className="mb-1.5 block text-[11px] text-white/70">年份标签（选填）</label>
                    <input
                      value={defaultYearTag}
                      onChange={(event) => setDefaultYearTag(event.target.value)}
                      maxLength={64}
                      className="input-dark !py-2 text-[13px]"
                      placeholder="如 2024年"
                    />
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-2 border-t border-white/[0.06] pt-3">
                    <VisibilityCard
                      visibility="private"
                      selected={effectiveVisibility === 'private'}
                      disabled={visibilityLocked}
                      icon={<Lock size={15} />}
                      title="私有"
                      onClick={() => {
                        setVisibility('private')
                        setFormError(null)
                      }}
                    />
                    <VisibilityCard
                      visibility="group"
                      selected={effectiveVisibility === 'group'}
                      disabled={visibilityLocked}
                      icon={<Users size={15} />}
                      title="团体"
                      onClick={() => {
                        if (visibilityLocked) return
                        setVisibility('group')
                        setFormError(null)
                        void openFriendPicker()
                      }}
                    />
                    <VisibilityCard
                      visibility="shared"
                      selected={effectiveVisibility === 'shared'}
                      disabled={visibilityLocked}
                      icon={<Globe2 size={15} />}
                      title="共享"
                      onClick={() => {
                        setVisibility('shared')
                        setFormError(null)
                      }}
                    />
                  </div>
                  {!visibilityLocked && effectiveVisibility === 'group' ? (
                    <p className="mt-1.5 text-[10.5px] text-white/55">
                      仅你和选中的好友可见（已选 {shareIds.length} 位）
                      <button
                        type="button"
                        onClick={() => void openFriendPicker()}
                        className="ml-1.5 text-gold hover:underline"
                      >
                        修改名单
                      </button>
                    </p>
                  ) : null}

                  <div className="mt-3 flex items-center gap-2 border-t border-white/[0.06] pt-2.5">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={agreed}
                      aria-label="同意上传须知"
                      onClick={() => {
                        setAgreed((value) => !value)
                        setFormError(null)
                      }}
                      className={`flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[4px] border transition-colors ${
                        agreed
                          ? 'border-gold bg-gold text-[#17140A]'
                          : 'border-white/25 bg-white/[0.04] text-transparent hover:border-white/40'
                      }`}
                    >
                      <Check size={10} strokeWidth={3} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setAgreementOpen(true)}
                      className="text-[11px] text-white/70 underline decoration-white/20 underline-offset-4 hover:text-gold"
                    >
                      已阅读并同意上传须知
                    </button>
                  </div>
                </section>
              </>
            )}

            {formError && !(formStep === 1 && isSubjectError(formError)) ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-2xl border border-wrong-border/40 bg-wrong-bg/30 px-4 py-3 text-[11.5px] leading-5 text-wrong-text"
              >
                <AlertCircle size={14} className="mt-0.5 shrink-0" />
                {formError}
              </div>
            ) : null}

            <div className="flex shrink-0 items-center justify-between gap-2">
              <button
                type="button"
                className="btn-ghost !px-4 !py-2.5 text-[12px]"
                disabled={formStep === 1}
                onClick={() => setFormStep(1)}
              >
                上一步
              </button>
              {formStep < 2 ? (
                <button
                  type="button"
                  className="btn-primary !px-5 !py-2.5 text-[12px]"
                  onClick={goNextStep}
                >
                  下一步
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void submitTask()}
                  disabled={submitting}
                  className="btn-primary !px-5 !py-2.5 text-[12px]"
                >
                  {submitting ? (
                    <>
                      <Spinner />
                      {uploadPercent > 0 ? `上传中 ${uploadPercent}%` : '正在创建任务…'}
                    </>
                  ) : (
                    <>
                      <ScanLine size={17} />
                      {taskMode === 'generate' ? '开始 AI 智能出题' : '开始 AI 识别提取'}
                    </>
                  )}
                </button>
              )}
            </div>
          </motion.div>
        )}
      </div>

      <Modal open={agreementOpen} onClose={() => setAgreementOpen(false)} title="上传须知">
        <div className="space-y-2.5 text-[12px] leading-6 text-white/75">
          <p className="text-white/90">
            一、支持双模式入库：「试卷/习题提取」用于还原已有题目；「教材/讲义智能出题」用于从电子教材、PPT、笔记自动命题并附带原文页码依据。
          </p>
          <p>
            二、大文档分段规范：为保障识别与出题准确度并防止服务器过载，单次任务上限 {maxPagesPerTask} 页；整本电子书（如 400 页 PDF）请通过预检面板选择章节目录或页码范围分批处理。
          </p>
          <p>
            三、请确认你对上传资料拥有合法使用权，勿上传涉密、违法或未经授权公开传播的商业版权内容。
          </p>
          <p>
            四、可见性：「私有」仅本人可见；「团体」仅你与选定好友可见；「共享」全站用户可见可练。
          </p>
        </div>
        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={() => {
              setAgreed(true)
              setAgreementOpen(false)
              setFormError(null)
            }}
            className="rounded-full bg-gold px-4 py-2 text-[12px] font-medium text-[#17140A]"
          >
            我已阅读并同意
          </button>
        </div>
      </Modal>

      <Modal open={friendPickerOpen} onClose={closeFriendPicker} title="选择共享好友" width="max-w-md">
        <FriendPickerList
          friends={friends}
          selected={shareIds}
          loading={friendsLoading}
          onToggle={(friendId) =>
            setShareIds((current) =>
              current.includes(friendId)
                ? current.filter((id) => id !== friendId)
                : [...current, friendId],
            )
          }
        />
        <div className="mt-4 flex gap-2">
          <button type="button" onClick={closeFriendPicker} className="btn-ghost flex-1 !py-2.5 text-[12px]">
            取消
          </button>
          <button
            type="button"
            onClick={() => setFriendPickerOpen(false)}
            disabled={shareIds.length === 0}
            className="btn-gold flex-1 !py-2.5 text-[12px] disabled:opacity-50"
          >
            确定{shareIds.length > 0 ? `（${shareIds.length}）` : ''}
          </button>
        </div>
      </Modal>

      <AnimatePresence>
        {bookFilterAnchor ? (
          <motion.div
            key="upload-book-filter"
            className="fixed inset-0 z-50"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setBookFilterAnchor(null)}
          >
            <motion.div
              className="absolute origin-top-right overflow-hidden rounded-2xl border border-white/12 bg-[#121316]/95 p-2 shadow-2xl backdrop-blur-xl"
              style={{
                top: bookFilterAnchor.bottom + 8,
                left: Math.max(12, Math.min(bookFilterAnchor.right - 190, window.innerWidth - 202)),
                width: 190,
              }}
              onClick={(event) => event.stopPropagation()}
            >
              <p className="px-1 pb-1.5 text-[9.5px] uppercase tracking-[0.16em] text-white/35">按类型筛选</p>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    ['all', '全部'],
                    ['真题', '真题'],
                    ['模拟题', '模拟题'],
                    ['练习题', '练习题'],
                  ] as Array<['all' | BookKind, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setBookFilter(key)
                      setBookFilterAnchor(null)
                    }}
                    className={`rounded-xl border px-2 py-2 text-[11px] transition-colors ${
                      bookFilter === key
                        ? 'border-gold/50 bg-gold/[0.10] text-gold'
                        : 'border-white/10 bg-white/[0.02] text-white/60 hover:bg-white/[0.05]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}

function VisibilityCard({
  visibility,
  selected,
  disabled = false,
  icon,
  title,
  onClick,
}: {
  visibility: Visibility
  selected: boolean
  disabled?: boolean
  icon: ReactNode
  title: string
  onClick: () => void
}) {
  const tone = VISIBILITY_TONES[visibility]
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onClick}
      className={`relative flex items-center gap-2 rounded-2xl border px-2.5 py-2.5 text-left transition-all ${
        selected
          ? `${tone.borderStrong} ${tone.bg} shadow-lg`
          : 'border-white/10 bg-white/[0.03] hover:border-white/20'
      } ${disabled ? 'cursor-not-allowed opacity-50' : ''}`}
    >
      <span
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
          selected ? `${tone.bg} ${tone.text}` : 'bg-white/[0.05] text-white/70'
        }`}
      >
        {icon}
      </span>
      <p className={`min-w-0 flex-1 text-[12px] ${selected ? tone.text : 'text-ink-100'}`}>{title}</p>
      <span
        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
          selected ? `${tone.borderStrong} ${tone.bg} ${tone.text}` : 'border-white/20'
        }`}
      >
        {selected ? <Check size={10} strokeWidth={3} /> : null}
      </span>
    </button>
  )
}
