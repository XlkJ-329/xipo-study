import { useEffect, useMemo, useRef, useState, type TouchEvent } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Trash2,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ClipboardCheck,
  Eye,
  EyeOff,
  Flag,
  Lightbulb,
  ListChecks,
  Loader2,
  Maximize2,
  Minimize2,
  NotebookPen,
  RotateCcw,
  Send,
  SkipForward,
  Sparkles,
  Star,
  Timer,
  Trophy,
  X,
} from 'lucide-react'
import { api, ApiError, isQuotaError, quotaNoticeMuted } from '../lib/api'
import {
  answerLetter,
  answerLetters,
  isAnswerMatch,
  isChoiceAnswerMatch,
  optionLetter,
  shuffleChoiceOptions,
  stripOptionPrefix,
  toggleChoiceLetter,
} from '../lib/answer'
import { countLayeredTextChars } from '../lib/layeredAnswer'
import type {
  Book,
  GradeResult,
  Preferences,
  QuestionType,
  QuizConfig,
  QuizRecord,
  SessionItem,
  User,
} from '../types'
import { MODE_META, QUESTION_TYPES } from '../types'
import { BackButton, EmptyState, ErrorBlock, LoadingBlock, Modal, Spinner, useToast } from './ui'
import { NotesPanel } from './NotesPanel'
import { SourceCitation } from './quiz/SourceCitation'
import { LayeredAnswerBoxes } from './LayeredAnswerBoxes'

type QuestionResult = 'correct' | 'wrong' | 'skipped'
// 整卷批改时主观题最多同时批几道，避免一次十几题串行等几十秒
const GRADE_CONCURRENCY = 4

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error && error.message) return error.message
  return '请求失败，请稍后重试'
}

function typeLabel(type: QuestionType): string {
  return MODE_META[type].label
}

function judgeValue(answer: string): '√' | '×' {
  return /^(√|对|正确|true|t|yes)$/i.test(answer.trim()) ? '√' : '×'
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

/**
 * 填空题的空数：题干里的下划线优先，标准答案用「；」分段时也按段数补足。
 * 一题几个空就渲染几个输入框，用户不用再自己敲分号。
 */
function blankSlotCount(question: { question: string; answer: string }): number {
  const holes = question.question.match(/_{2,}/g)?.length ?? 0
  const parts = question.answer.split(/[；;]/).filter((part) => part.trim()).length
  return Math.max(1, holes, parts)
}

function splitBlankValues(value: string, count: number): string[] {
  const parts = (value || '').split(/[；;]/)
  return Array.from({ length: count }, (_, slot) => parts[slot] ?? '')
}

/**
 * 题干里常自带「名词解释：」「简答题：」这类题型抬头（识图/录题时带进来的），
 * 卡片上已经有题型标签了，这里把重复的抬头去掉，只留题干本身。
 */
function stripTypePrefix(text: string, type: QuestionType): string {
  const withoutPrefix =
    type === 'term' || type === 'essay'
      ? text.replace(/^\s*(名词解释|简答与分析|简答题|简答|论述题|分析题)\s*[:：]\s*/, '')
      : text
  // 题干末尾的中文句号没有信息量，展示时去掉；空括号内用不换行空格，避免「（　）」被拆成两行。
  return withoutPrefix
    .replace(/\s*。\s*$/, '')
    .replace(/（[\s\u3000]*）/g, '（\u00A0）')
}

export function QuizPage({
  config,
  user,
  books,
  onExit,
}: {
  config: QuizConfig
  user: User
  books: Book[]
  onExit: () => void
}) {
  const { notify } = useToast()
  const preferences: Preferences = user.preferences
  // 手机端默认收起解析：先保证题干、选项和判分结果在一屏内，想看解析再点。
  function shouldAutoExpand(correct: boolean): boolean {
    // 竖屏自动展开会直接盖住题目，只在用户开启「答对后默认展开」且答对时打开；
    // 桌面空间足够，答错也展开解析。
    if (window.innerWidth < 640) return correct && preferences.autoExpandOnCorrect
    return !correct || preferences.autoExpandOnCorrect
  }

  function applyAnalysisAuto(correct: boolean) {
    const open = shouldAutoExpand(correct)
    setAnalysisOpen(open)
  }

  function openAnalysisPanel() {
    setAnalysisOpen(true)
  }
  function openAnalysisFromBar() {
    setAnalysisOpen(true)
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        analysisRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      })
    })
  }
  const [activeConfig, setActiveConfig] = useState<QuizConfig>(config)
  const [removeOpen, setRemoveOpen] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [items, setItems] = useState<SessionItem[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [index, setIndex] = useState(0)
  const [selected, setSelected] = useState('')
  const [blankValues, setBlankValues] = useState<string[]>([''])
  const [essayAnswer, setEssayAnswer] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [isCorrect, setIsCorrect] = useState<boolean | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [analysisOpen, setAnalysisOpen] = useState(false)
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false)
  const [grade, setGrade] = useState<GradeResult | null>(null)
  const [gradeError, setGradeError] = useState('')
  const [grading, setGrading] = useState(false)
  const [noteOpen, setNoteOpen] = useState(false)
  const [results, setResults] = useState<Record<number, QuestionResult>>({})
  const [finished, setFinished] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  // 考试模式（mock）：逐题暂存答案，交卷后统一判分。
  const [answers, setAnswers] = useState<Record<number, string>>({})
  const [reviewFlags, setReviewFlags] = useState<Record<number, boolean>>({})
  const [gradeMap, setGradeMap] = useState<Record<number, GradeResult>>({})
  const [elapsed, setElapsed] = useState(0)
  const [answerCardOpen, setAnswerCardOpen] = useState(false)
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false)
  const [confirmExitOpen, setConfirmExitOpen] = useState(false)
  const [submittingExam, setSubmittingExam] = useState(false)
  const [examProgress, setExamProgress] = useState<{ done: number; total: number } | null>(null)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [sessionSaved, setSessionSaved] = useState(false)
  const [durationAtFinish, setDurationAtFinish] = useState(0)

  const swipeStartY = useRef<number | null>(null)
  const mainRef = useRef<HTMLDivElement | null>(null)
  const blankRefs = useRef<Array<HTMLInputElement | null>>([])
  const startedAtRef = useRef(Date.now())
  const analysisRef = useRef<HTMLDivElement | null>(null)

  const current = items[index]
  const question = current?.question
  const record = current?.record
  const total = items.length
  const isMock = activeConfig.mode === 'mock' && !activeConfig.practice
  const isExam = isMock
  const isChoice = question?.type === 'choice'
  const isJudge = question?.type === 'judge'
  const isBlank = question?.type === 'blank'
  const isSubjective = question?.type === 'term' || question?.type === 'essay'
  const currentAnswer = question ? answers[question.id] ?? '' : ''
  const answeredInExam = items.filter((item) => (answers[item.question.id] ?? '').trim().length > 0).length
  const timerText = formatClock(elapsed)
  const blankCount = question?.type === 'blank' ? blankSlotCount(question) : 1
  const blankInputs = isExam
    ? splitBlankValues(currentAnswer, blankCount)
    : Array.from({ length: blankCount }, (_, slot) => blankValues[slot] ?? '')
  const blankFilled = blankInputs.every((value) => value.trim().length > 0)

  useEffect(() => {
    setActiveConfig(config)
  }, [config])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setLoadError('')
    setFinished(false)
    setItems([])
    setIndex(0)
    setResults({})
    setAnswers({})
    setReviewFlags({})
    setGradeMap({})
    setNoteOpen(false)
    setAnswerCardOpen(false)
    setConfirmSubmitOpen(false)
    setReviewOpen(false)
    setSessionSaved(false)
    setDurationAtFinish(0)
    setExamProgress(null)
    setSubmittingExam(false)
    setElapsed(0)
    setBlankValues([''])
    startedAtRef.current = Date.now()
    api
      .session({
        mode: activeConfig.mode,
        bookId: activeConfig.bookId,
        chapterIds: activeConfig.chapterIds,
        wrongOnly: activeConfig.wrongOnly,
        limit: activeConfig.limit,
        shuffle: activeConfig.shuffle,
        scope: activeConfig.scope,
        yearTag: activeConfig.yearTag,
      })
      .then((data) => {
        if (!alive) return
        const prepared = preferences.shuffleOptions
          ? data.map((item) => {
              if (item.question.type !== 'choice') return item
              const shuffled = shuffleChoiceOptions(item.question.options, item.question.answer)
              return {
                ...item,
                question: {
                  ...item.question,
                  options: shuffled.options,
                  answer: shuffled.answer,
                },
              }
            })
          : data
        setItems(prepared)
        setLoading(false)
      })
      .catch((error) => {
        if (!alive) return
        setLoadError(errorMessage(error))
        setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [activeConfig, reloadKey])

  useEffect(() => {
    if (!isExam) {
      setSelected('')
      setEssayAnswer('')
    }
    // 按当前题的空数恢复输入框；考试模式回看已答题时从暂存答案拆回来。
    setBlankValues(splitBlankValues(isExam ? answers[question?.id ?? -1] ?? '' : '', blankCount))
    setSubmitted(false)
    setIsCorrect(null)
    setRevealed(false)
    setAnalysisOpen(false)
    setGrade(null)
    setGradeError('')
    setNoteOpen(false)
    mainRef.current?.scrollTo({ top: 0 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, question?.id])

  useEffect(() => {
    if (loading || finished || total === 0) return
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000)))
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [loading, finished, total])

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (removeOpen || removing) return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return
      }
      if (submitted && (event.key === 'Enter' || event.key === 'ArrowRight')) {
        event.preventDefault()
        goNext()
        return
      }
      if (!question || submitted) return
      if (isChoice && ['1', '2', '3', '4'].includes(event.key)) {
        const optionIndex = Number(event.key) - 1
        if (question.options[optionIndex] !== undefined) {
          event.preventDefault()
          void chooseOption(optionIndex)
        }
      } else if (isJudge && (event.key === '1' || event.key === '2')) {
        event.preventDefault()
        void chooseJudge(event.key === '1' ? '√' : '×')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const correctLetter = useMemo(() => (question ? answerLetter(question.answer) : ''), [question])
  const correctLetters = useMemo(() => (question ? answerLetters(question.answer) : []), [question])
  const isMultiChoice = isChoice && correctLetters.length > 1
  const correctJudge = useMemo(() => (question ? judgeValue(question.answer) : '√'), [question])
  const options = question?.options ?? []
  const canNext = isExam || submitted || finished

  function patchRecord(nextRecord: QuizRecord) {
    setItems((previous) => previous.map((item, itemIndex) => (itemIndex === index ? { ...item, record: nextRecord } : item)))
  }

  function patchNote(content: string) {
    setItems((previous) => previous.map((item, itemIndex) => (itemIndex === index ? { ...item, note: content } : item)))
  }

  function markResult(result: QuestionResult) {
    setResults((previous) => ({ ...previous, [index]: result }))
  }

  function setExamAnswer(value: string) {
    if (!question) return
    setAnswers((previous) => ({ ...previous, [question.id]: value }))
  }

  function updateBlank(slot: number, value: string) {
    const next = Array.from({ length: Math.max(blankCount, slot + 1) }, (_, index) => blankValues[index] ?? '')
    next[slot] = value
    setBlankValues(next)
    if (isExam) setExamAnswer(next.map((part) => part.trim()).join('；'))
  }

  function updateEssay(value: string) {
    if (isExam) setExamAnswer(value)
    else setEssayAnswer(value)
  }

  function toggleReviewFlag() {
    if (!question) return
    const next = !reviewFlags[question.id]
    setReviewFlags((previous) => ({ ...previous, [question.id]: next }))
    notify(next ? '已标记为待复查' : '已取消待复查标记', 'success')
  }

  async function submitAnswer(correct: boolean, action: 'answer' | 'override_correct' = 'answer') {
    if (!question) return
    setSubmitting(true)
    try {
      const response = await api.submit(question.id, correct, action)
      patchRecord(response.record)
      setIsCorrect(correct)
      setSubmitted(true)
      applyAnalysisAuto(correct)
      markResult(correct ? 'correct' : 'wrong')
    } catch (error) {
      setSubmitted(false)
      setIsCorrect(null)
      notify(errorMessage(error), 'error')
    } finally {
      setSubmitting(false)
    }
  }

  async function chooseOption(optionIndex: number) {
    if (!question || submitting) return
    const letter = optionLetter(optionIndex)
    if (isExam) {
      setExamAnswer(isMultiChoice ? toggleChoiceLetter(currentAnswer, letter) : letter)
      return
    }
    if (submitted) return
    if (isMultiChoice) {
      setSelected((previous) => toggleChoiceLetter(previous, letter))
      return
    }
    setSelected(letter)
    const correct = letter === correctLetter
    setIsCorrect(correct)
    setSubmitted(true)
    applyAnalysisAuto(correct)
    markResult(correct ? 'correct' : 'wrong')
    await submitAnswer(correct)
  }

  async function submitChoiceAnswer() {
    if (!question || !isMultiChoice || submitted || submitting || !selected) return
    const correct = isChoiceAnswerMatch(selected, question.answer)
    setIsCorrect(correct)
    setSubmitted(true)
    applyAnalysisAuto(correct)
    markResult(correct ? 'correct' : 'wrong')
    await submitAnswer(correct)
  }

  async function chooseJudge(value: '√' | '×') {
    if (!question || submitting) return
    if (isExam) {
      setExamAnswer(value)
      return
    }
    if (submitted) return
    setSelected(value)
    const correct = value === correctJudge
    setIsCorrect(correct)
    setSubmitted(true)
    applyAnalysisAuto(correct)
    markResult(correct ? 'correct' : 'wrong')
    await submitAnswer(correct)
  }

  async function submitBlankAnswer() {
    if (!question || isExam || submitted || submitting || grading || !blankFilled) return
    const joined = blankInputs.map((part) => part.trim()).join('；')
    setGrading(true)
    setGradeError('')
    try {
      // 填空题交给 AI 判：同义表述算对，并列空可换序，有先后关系的空必须对位
      const result = await api.gradeSubjective(question.id, joined)
      setGrade(result)
      setIsCorrect(result.is_pass)
      setSubmitted(true)
      applyAnalysisAuto(true)
      markResult(result.is_pass ? 'correct' : 'wrong')
      await submitAnswer(result.is_pass)
    } catch (error) {
      // 批改失败不判错、不写错题本，保留作答让用户重试或自评
      setGradeError(errorMessage(error))
    } finally {
      setGrading(false)
    }
  }

  async function gradeEssay() {
    if (!question || isExam || submitting || grading) return
    if (!essayAnswer.trim()) {
      notify('请先输入答案再提交 AI 批改', 'error')
      return
    }
    setGrading(true)
    setGradeError('')
    try {
      const result = await api.gradeSubjective(question.id, essayAnswer.trim())
      setGrade(result)
      setIsCorrect(result.is_pass)
      setSubmitted(true)
      applyAnalysisAuto(true)
      markResult(result.is_pass ? 'correct' : 'wrong')
      await submitAnswer(result.is_pass)
    } catch (error) {
      setGradeError(errorMessage(error))
    } finally {
      setGrading(false)
    }
  }

  async function selfGrade(correct: boolean) {
    if (!question || isExam || submitting) return
    setIsCorrect(correct)
    setSubmitted(true)
    applyAnalysisAuto(true)
    markResult(correct ? 'correct' : 'wrong')
    await submitAnswer(correct)
  }

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onChange)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      // 离开刷题页时退出全屏，避免首页没有全屏控件却退不出来。
      if (document.fullscreenElement && document.exitFullscreen) {
        void document.exitFullscreen().catch(() => undefined)
      }
    }
  }, [])

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen()
      } else if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen()
      }
    } catch {
      // 浏览器不支持全屏时保持原样，不影响答题
    }
  }

  async function overrideCorrect() {
    if (!question || isExam || submitting) return
    setIsCorrect(true)
    setSubmitted(true)
    markResult('correct')
    await submitAnswer(true, 'override_correct')
  }

  

  async function removeCurrent() {
    if (!question || removing || submitting || grading || submittingExam) return
    setRemoving(true)
    try {
      await api.setRemoved(question.id, true)
    } catch (error) {
      notify(errorMessage(error), 'error')
      return
    } finally {
      setRemoving(false)
      setRemoveOpen(false)
    }
    notify('已从我的题库删除', 'success')
    if (total === 1) {
      onExit()
      return
    }
    // 练习结果按位置保存，模拟卷答案和标记按题目 ID 保存。
    const remaining = items.filter((_, i) => i !== index)
    const nextResults: Record<number, QuestionResult> = {}
    items.forEach((_, i) => {
      if (i !== index && results[i]) nextResults[i > index ? i - 1 : i] = results[i]
    })
    setResults(nextResults)
    setItems(remaining)
    if (index === total - 1) {
      setIndex(remaining.length - 1)
      if (isExam) setConfirmSubmitOpen(true)
      else setFinished(true)
    }
  }

  async function toggleStar() {
    if (!question || submitting) return
    try {
      const response = await api.submit(question.id, undefined, 'toggle_star')
      patchRecord(response.record)
    } catch (error) {
      notify(errorMessage(error), 'error')
    }
  }

  function goNext() {
    if (submitting) return
    if (isExam) {
      if (index + 1 >= total) setConfirmSubmitOpen(true)
      else setIndex((previous) => previous + 1)
      return
    }
    if (!submitted) {
      // 主观题允许暂不判分直接跳过
      markResult('skipped')
    }
    if (index + 1 >= total) {
      setFinished(true)
      return
    }
    setIndex((previous) => previous + 1)
  }

  function skipQuestion() {
    if (isExam) {
      if (index + 1 >= total) setConfirmSubmitOpen(true)
      else setIndex((previous) => previous + 1)
      return
    }
    if (!submitted) markResult('skipped')
    if (index + 1 >= total) {
      setFinished(true)
    } else {
      setIndex((previous) => previous + 1)
    }
  }

  function jump(indexValue: number) {
    if (isExam || indexValue <= index) setIndex(indexValue)
  }

  function resetRoundState() {
    setResults({})
    setAnswers({})
    setReviewFlags({})
    setGradeMap({})
    setIndex(0)
    setFinished(false)
    setSessionSaved(false)
    setDurationAtFinish(0)
    setElapsed(0)
    setExamProgress(null)
    setSubmittingExam(false)
    setConfirmSubmitOpen(false)
    setConfirmExitOpen(false)
    setAnswerCardOpen(false)
    setReviewOpen(false)
    startedAtRef.current = Date.now()
  }

  async function submitExam() {
    if (!isExam || submittingExam || finished) return
    setConfirmSubmitOpen(false)
    setAnswerCardOpen(false)
    setSubmittingExam(true)
    const duration = Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000))
    setDurationAtFinish(duration)
    const entryData = items.map((item) => ({
      item,
      answer: (answers[item.question.id] ?? '').trim(),
      result: 'skipped' as QuestionResult,
      grade: null as GradeResult | null,
      gradeError: '',
    }))
    const answerable = entryData.filter((entry) => entry.answer.length > 0)
    let done = 0
    let submitFailures = 0
    let gradeFailures = 0
    let quotaFailures = 0
    setExamProgress({ done: 0, total: answerable.length })
    const bump = () => {
      done += 1
      setExamProgress({ done, total: answerable.length })
    }
    const gradeOne = async (entry: (typeof entryData)[number]) => {
      const q = entry.item.question
      try {
        if (q.type === 'choice' || q.type === 'judge') {
          const correct =
            q.type === 'choice'
              ? isChoiceAnswerMatch(entry.answer, q.answer)
              : entry.answer === judgeValue(q.answer)
          entry.result = correct ? 'correct' : 'wrong'
          try {
            await api.submit(q.id, correct, 'answer')
          } catch {
            submitFailures += 1
          }
        } else {
          const graded = await api.gradeSubjective(q.id, entry.answer)
          entry.grade = graded
          entry.result = graded.is_pass ? 'correct' : 'wrong'
          try {
            await api.submit(q.id, graded.is_pass, 'answer')
          } catch {
            submitFailures += 1
          }
        }
      } catch (error) {
        // AI 批改失败不把题判错、不写错题本；保留原作答，报告里标为未计分。
        gradeFailures += 1
        if (isQuotaError(error)) quotaFailures += 1
        entry.result = 'skipped'
        entry.gradeError = errorMessage(error)
      }
      bump()
    }
    // 选择/判断本地判分，直接并行；主观题走 AI，限 4 并发，避免十几题串行等几十秒
    const localEntries = answerable.filter(
      (entry) => entry.item.question.type === 'choice' || entry.item.question.type === 'judge',
    )
    const aiEntries = answerable.filter(
      (entry) => entry.item.question.type !== 'choice' && entry.item.question.type !== 'judge',
    )
    await Promise.all(localEntries.map((entry) => gradeOne(entry)))
    const gradeQueue = [...aiEntries]
    await Promise.all(
      Array.from({ length: Math.min(GRADE_CONCURRENCY, gradeQueue.length) }, async () => {
        while (gradeQueue.length) {
          const entry = gradeQueue.shift()
          if (entry) await gradeOne(entry)
        }
      }),
    )
    const nextResults: Record<number, QuestionResult> = {}
    const nextGrades: Record<number, GradeResult> = {}
    entryData.forEach((entry, entryIndex) => {
      nextResults[entryIndex] = entry.result
      if (entry.grade) nextGrades[entryIndex] = entry.grade
    })
    setResults(nextResults)
    setGradeMap(nextGrades)
    setFinished(true)
    setSubmittingExam(false)
    setExamProgress(null)
    if (gradeFailures && !(quotaFailures > 0 && !quotaNoticeMuted())) {
      notify(`${gradeFailures} 道主观题 AI 批改失败，未计分`, 'error')
    }
    if (submitFailures) notify(`${submitFailures} 题成绩未能写入错题本，不影响本卷判分`, 'error')
  }

  

  function retrySession() {
    setReloadKey((previous) => previous + 1)
  }

  function replayGroup() {
    resetRoundState()
    setReloadKey((previous) => previous + 1)
  }

  function startWrongReview() {
    const wrongItems = items.filter((_item, itemIndex) => results[itemIndex] === 'wrong')
    if (!wrongItems.length) return
    setItems(wrongItems)
    resetRoundState()
  }

  function onCardTouchStart(event: TouchEvent<HTMLDivElement>) {
    swipeStartY.current = event.touches[0]?.clientY ?? null
  }

  function onCardTouchEnd(event: TouchEvent<HTMLDivElement>) {
    const start = swipeStartY.current
    const end = event.changedTouches[0]?.clientY ?? null
    swipeStartY.current = null
    if (start !== null && end !== null && start - end > 42 && submitted) {
      openAnalysisPanel()
    }
  }

  function scopeLabelFor(target: QuizConfig): string {
    if (target.wrongOnly) return '错题复习'
    if (target.mode === 'mock') return target.yearTag ? `${target.yearTag}真题卷` : '随机抽题模拟'
    if (target.scope === 'all_random') return '全部随机专项'
    const book = books.find((item) => item.id === target.bookId)
    const selectedChapters =
      book?.chapters.filter((chapter) => target.chapterIds.includes(chapter.id)).map((chapter) => chapter.title) ?? []
    if (selectedChapters.length) return selectedChapters.join('、').slice(0, 160)
    return `${book?.title ?? target.bookTitle} · 整本`
  }

  useEffect(() => {
    if (!finished || sessionSaved || items.length === 0) return
    const answered = items
      .map((item, itemIndex) => ({ item, result: results[itemIndex] ?? 'skipped' }))
      .filter((entry) => entry.result !== 'skipped')
    const correct = answered.filter((entry) => entry.result === 'correct').length
    const scored = isMock ? items.length : answered.length
    const accuracy = scored ? Math.round((correct / scored) * 1000) / 10 : 0
    const duration = durationAtFinish || elapsed
    setSessionSaved(true)
    api
      .completeSession({
        book_id: activeConfig.bookId,
        mode: activeConfig.mode,
        scope_label: scopeLabelFor(activeConfig),
        total_count: items.length,
        correct_count: correct,
        accuracy,
        duration_seconds: duration,
      })
      .catch(() => notify('本轮记录归档失败，不影响本次成绩', 'error'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished, sessionSaved, items, results, durationAtFinish, elapsed])

  if (finished) {
    const entries = items.map((item, itemIndex) => ({
      item,
      result: results[itemIndex] ?? 'skipped',
    }))
    const answered = entries.filter((entry) => entry.result !== 'skipped')
    const correct = answered.filter((entry) => entry.result === 'correct').length
    const scored = isMock ? total : answered.length
    const accuracy = scored ? Math.round((correct / scored) * 100) : 0
    const duration = durationAtFinish || elapsed
    const averageSeconds = answered.length ? Math.round(duration / answered.length) : 0
    const wrongCount = entries.filter((entry) => entry.result === 'wrong').length
    const skippedCount = entries.filter((entry) => entry.result === 'skipped').length
    const byType = QUESTION_TYPES.map((type) => {
      const all = entries.filter((entry) => entry.item.question.type === type)
      const right = all.filter((entry) => entry.result === 'correct').length
      const answeredCount = all.filter((entry) => entry.result === 'correct' || entry.result === 'wrong').length
      return { type, total: all.length, right, answered: answeredCount }
    }).filter((row) => row.total > 0)
    const weakest = byType
      .filter((row) => row.answered > 0 && row.right < row.total)
      .sort((a, b) => a.right / a.total - b.right / b.total)[0]

    return (
      <div className="no-scrollbar mx-auto flex h-[100dvh] w-full max-w-3xl flex-col overflow-y-auto px-4 pt-4 pb-16 sm:px-6 sm:pt-6 sm:pb-20">
        <motion.section
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          className="glass-dense shrink-0 overflow-hidden p-5 sm:p-8"
        >
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h1 className="section-title mt-1 text-[26px] sm:mt-2 sm:text-[28px]">{isMock ? '模拟考试报告' : '本组完成'}</h1>
              <p className="mt-1 truncate text-[12px] text-ink-400">
                {activeConfig.bookTitle} · {scopeLabelFor(activeConfig)} · 共 {total} 题
              </p>
            </div>
            <button type="button" onClick={onExit} className="btn-ghost shrink-0 whitespace-nowrap !px-3.5 !py-2 text-[12px]">
              <ArrowLeft size={14} /> 返回
            </button>
          </div>

          <div className="mt-5 grid grid-cols-3 gap-2.5 sm:mt-7 sm:gap-3">
            <div className="rounded-2xl border border-gold/25 bg-gold/[0.06] p-3 text-center sm:p-4">
              <p className="text-[10px] text-ink-500">本轮{isSubjective ? '准确率' : '正确率'}</p>
              <p className="mt-1 font-display text-3xl tabular-nums text-gold">
                {accuracy}
                <span className="ml-0.5 text-sm font-normal text-ink-400">%</span>
              </p>
            </div>
            <div className="rounded-2xl border border-correct-border/40 bg-correct-bg p-3 text-center sm:p-4">
              <p className="text-[10px] text-correct-text/70">总用时</p>
              <p className="mt-1 font-display text-2xl tabular-nums text-correct-text sm:text-3xl">{formatClock(duration)}</p>
            </div>
            <div className="rounded-2xl border border-wrong-border/40 bg-wrong-bg p-3 text-center sm:p-4">
              <p className="text-[10px] text-wrong-text/70">平均每题</p>
              <p className="mt-1 font-display text-2xl tabular-nums text-wrong-text sm:text-3xl">{averageSeconds}s</p>
            </div>
          </div>
          <p className="mt-2.5 text-center text-[11px] text-ink-400">
            答对 {correct} · 错 {wrongCount} · 跳过 {skippedCount} · 共 {total} 题
            {sessionSaved ? <span className="ml-2 text-white/70">· 已归档</span> : null}
          </p>

          {byType.length ? (
            <div className="mt-5 space-y-2.5 sm:mt-6">
              <div className="flex items-center justify-between">
                <h2 className="text-[13px] text-ink-200">题型表现</h2>
                {weakest ? (
                  <span className="rounded-lg border border-wrong-border/50 bg-wrong-bg px-2 py-1 text-[10px] text-wrong-text">
                    薄弱：{typeLabel(weakest.type)}
                  </span>
                ) : null}
              </div>
              {byType.map((row) => {
                const percent = row.total ? Math.round((row.right / row.total) * 100) : 0
                return (
                  <div key={row.type} className="flex items-center gap-3">
                    <span className="w-24 shrink-0 text-[11px] text-ink-300">{typeLabel(row.type)}</span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                      <div
                        className={`h-full rounded-full ${percent >= 70 ? 'bg-correct-border' : 'bg-wrong-border'}`}
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                    <span className="w-16 shrink-0 text-right text-[11px] tabular-nums text-ink-400">
                      {row.right}/{row.total}
                    </span>
                  </div>
                )
              })}
            </div>
          ) : null}

          {isMock ? (
            <div className="mt-5">
              <button
                type="button"
                onClick={() => setReviewOpen((previous) => !previous)}
                className="flex w-full items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.025] px-4 py-3 text-left"
              >
                <span className="flex items-center gap-2 text-[12px] text-ink-200">
                  <ClipboardCheck size={14} className="text-gold" /> 全卷逐题复盘
                </span>
                <span className="flex items-center gap-1.5 text-[11px] text-ink-500">
                  {isMock ? `已答 ${answered.length}` : ''}
                  <ChevronDown size={14} className={`transition-transform ${reviewOpen ? 'rotate-180' : ''}`} />
                </span>
              </button>
              <AnimatePresence initial={false}>
                {reviewOpen ? (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    className="overflow-hidden"
                  >
                    <div className="mt-2 space-y-2">
                      {entries.map((entry, entryIndex) => {
                        const q = entry.item.question
                        const userAnswer = (answers[q.id] ?? '').trim()
                        const graded = gradeMap[entryIndex]
                        const tone =
                          entry.result === 'correct'
                            ? 'border-correct-border/40'
                            : entry.result === 'wrong'
                              ? 'border-wrong-border/40'
                              : 'border-white/10'
                        return (
                          <div key={q.id} className={`rounded-2xl border bg-white/[0.02] p-3.5 ${tone}`}>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[11px] tabular-nums text-ink-400">第 {entryIndex + 1} 题</span>
                              <span className="rounded-md border border-gold/20 bg-gold/[0.05] px-1.5 py-0.5 text-[10px] text-gold">
                                {typeLabel(q.type)}
                              </span>
                              <span
                                className={`ml-auto rounded-md px-1.5 py-0.5 text-[10px] ${
                                  entry.result === 'correct'
                                    ? 'bg-correct-bg text-correct-text'
                                    : entry.result === 'wrong'
                                      ? 'bg-wrong-bg text-wrong-text'
                                      : 'bg-white/[0.05] text-ink-500'
                                }`}
                              >
                                {entry.result === 'correct' ? '答对' : entry.result === 'wrong' ? '答错' : '未答'}
                                {graded ? ` · ${graded.score} 分` : ''}
                              </span>
                            </div>
                            <p className="mt-2 whitespace-pre-wrap text-[12px] leading-6 text-ink-200">{stripTypePrefix(q.question, q.type)}</p>
                            <div className="mt-2 grid gap-1.5 text-[11px] leading-5 sm:grid-cols-2 sm:gap-3">
                              <p className="min-w-0 [overflow-wrap:anywhere] text-white/70">
                                <span className="text-ink-500">你的答案：</span>
                                {userAnswer || '未作答'}
                              </p>
                              <p className="min-w-0 [overflow-wrap:anywhere] text-white/70">
                                <span className="text-ink-500">标准答案：</span>
                                {q.answer || '（无）'}
                              </p>
                            </div>
                            {graded?.feedback ? (
                              <p className="mt-1.5 rounded-lg bg-black/15 px-2.5 py-1.5 text-[11px] leading-5 text-white/70">
                                {graded.feedback}
                              </p>
                            ) : null}
                            {entry.result === 'wrong' && q.analysis ? (
                              <p className="mt-1.5 text-[11px] leading-5 text-white/60">
                                {q.analysis}
                              </p>
                            ) : null}
                          </div>
                        )
                      })}
                    </div>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>
          ) : null}

          <div className="mt-6 flex items-stretch gap-2">
            {wrongCount > 0 ? (
              <button
                type="button"
                className="btn-primary min-w-0 flex-1 whitespace-nowrap !px-2 !py-3 text-[12px] sm:text-[13px]"
                onClick={startWrongReview}
              >
                <RotateCcw size={15} /> 重刷错题
              </button>
            ) : null}
            <button
              type="button"
              className="btn-ghost min-w-0 flex-1 whitespace-nowrap !px-2 !py-3 text-[12px] sm:text-[13px]"
              onClick={replayGroup}
            >
              <RotateCcw size={15} /> 重新来一组
            </button>
            <button
              type="button"
              className="btn-ghost min-w-0 flex-1 whitespace-nowrap !px-2 !py-3 text-[12px] sm:text-[13px]"
              onClick={onExit}
            >
              <BookOpen size={15} /> 回到首页
            </button>
          </div>
          {isMock ? (
            <p className="mt-4 text-center text-[11px] text-ink-500">
              <Timer size={11} className="mr-1 inline" />
              全真模拟已交卷，错题已自动沉淀到错题本。
            </p>
          ) : null}
        </motion.section>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="flex h-[100dvh] w-full flex-col items-center justify-center px-4">
        <LoadingBlock hint="正在抽取题目…" />
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="no-scrollbar mx-auto flex h-[100dvh] w-full max-w-2xl flex-col justify-center overflow-y-auto px-4 py-6">
        <ErrorBlock message={loadError} onRetry={retrySession} />
        <div className="mt-4 flex justify-center">
          <button type="button" className="btn-ghost" onClick={onExit}>
            返回首页
          </button>
        </div>
      </div>
    )
  }

  if (!current || !question) {
    return (
      <div className="no-scrollbar mx-auto flex h-[100dvh] w-full max-w-2xl flex-col justify-center overflow-y-auto px-4 py-6">
        <div className="mb-4 flex items-center justify-between">
          <BackButton onClick={onExit} />
          <span className="truncate text-[11px] text-ink-500">{activeConfig.bookTitle}</span>
        </div>
        <EmptyState
          icon={<BookOpen size={24} />}
          title={activeConfig.wrongOnly ? '这个范围还没有错题' : '这个项目暂时没有可练的题'}
          hint={
            activeConfig.wrongOnly
              ? '错题会在答错后自动进入错题本；也可以关闭“仅刷错题”练整本。'
              : '如果已经全部做完，回首页点这个项目，在底部重置进度即可重新出现；否则先到上传资料页录入题目。'
          }
          action={
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              {activeConfig.wrongOnly ? (
                <button
                  type="button"
                  className="btn-primary !px-4 !py-2.5 text-[13px]"
                  onClick={() => setActiveConfig({ ...activeConfig, wrongOnly: false })}
                >
                  刷整本
                </button>
              ) : null}
              <button type="button" className="btn-ghost !px-4 !py-2.5 text-[13px]" onClick={onExit}>
                返回首页
              </button>
            </div>
          }
        />
      </div>
    )
  }

  const starred = Boolean(record?.is_starred)
  const answered = submitted
  const showAnswer = isExam ? false : submitted || revealed
  const displaySelected = isExam ? currentAnswer : selected
  const displayLetters = isMultiChoice ? answerLetters(displaySelected) : []
  const isTerm = question.type === 'term'
  const isEssay = question.type === 'essay'
  const answerText = question.answer || '（无标准答案）'
  const optionKeys = options.map((_, optionIndex) => optionLetter(optionIndex))
  const reviewFlagged = Boolean(reviewFlags[question.id])

  // 操作按钮只定义一处，固定在页面底部的两个胶囊里：
  // 左「跳过 / 查看解析」→ 右「提交答案 / 提交 AI 批改 / 下一题 / 完成本组 / 交卷」。
  function renderActions(stretch: boolean) {
    const grow = stretch ? 'flex-1' : ''
    return (
      <>
        {isExam && index + 1 < total ? (
          <button
            type="button"
            onClick={() => setConfirmSubmitOpen(true)}
            disabled={submittingExam}
            className="btn-ghost shrink-0 whitespace-nowrap !px-3.5 !py-2.5 text-[12px]"
          >
            <ClipboardCheck size={14} /> 交卷
          </button>
        ) : null}
        {!isExam && !answered ? (
          <button
            type="button"
            onClick={() => skipQuestion()}
            className={`btn-ghost min-w-[108px] shrink-0 justify-center whitespace-nowrap !px-4 !py-2.5 text-[13px] ${grow}`}
          >
            <SkipForward size={14} /> 跳过
          </button>
        ) : null}
        {!isExam && answered ? (
          <button
            type="button"
            onClick={openAnalysisFromBar}
            className={`btn-ghost min-w-[108px] shrink-0 justify-center whitespace-nowrap !px-4 !py-2.5 text-[13px] ${grow}`}
          >
            <Eye size={14} /> 查看解析
          </button>
        ) : null}
        {!isExam && !answered && isMultiChoice ? (
          <button
            type="button"
            onClick={() => void submitChoiceAnswer()}
            disabled={submitting || !selected}
            className={`btn-primary min-w-[108px] justify-center whitespace-nowrap !px-4 !py-2.5 text-[13px] ${grow}`}
          >
            {submitting ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
            提交答案
          </button>
        ) : !isExam && !answered && isBlank ? (
          <button
            type="button"
            onClick={() => void submitBlankAnswer()}
            disabled={submitting || grading || !blankFilled}
            className={`btn-primary min-w-[108px] justify-center whitespace-nowrap !px-4 !py-2.5 text-[13px] ${grow}`}
          >
            {submitting || grading ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            {grading ? 'AI 批改中…' : '提交 AI 批改'}
          </button>
        ) : !isExam && !answered && isSubjective ? (
          <button
            type="button"
            onClick={() => void gradeEssay()}
            disabled={submitting || grading}
            className={`btn-primary min-w-[108px] justify-center whitespace-nowrap !px-4 !py-2.5 text-[13px] ${grow}`}
          >
            {grading ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            {grading ? 'AI 批改中…' : '提交 AI 批改'}
          </button>
        ) : (
          <button
            type="button"
            onClick={goNext}
            disabled={!canNext || submitting}
            className={`btn-primary whitespace-nowrap !px-5 !py-2.5 text-[13px] ${grow}`}
          >
            {submitting ? <Loader2 size={14} className="animate-spin" /> : null}
            {isExam ? (index + 1 >= total ? '交卷' : '下一题') : index + 1 >= total ? '完成本组' : '下一题'}
            <ArrowRight size={14} />
          </button>
        )}
      </>
    )
  }

  return (
    <div className="mx-auto flex h-[100dvh] w-full max-w-7xl flex-col overflow-hidden px-2 pt-2 short:px-2 short:!pt-2 sm:px-5 sm:pt-4 lg:px-7">
      {/* 顶栏压在背景照片上，加一层自上而下的暗色渐变，浅色天空下文字也看得清 */}
      <div className="-mx-2 -mt-2 shrink-0 bg-gradient-to-b from-black/55 via-black/20 to-transparent px-2 pb-2.5 pt-2 sm:-mx-5 sm:-mt-4 sm:px-5 sm:pt-3 lg:-mx-7 lg:px-7">
      <header className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (finished) onExit()
              else if (isExam && answeredInExam > 0) setConfirmExitOpen(true)
              else setLeaveConfirmOpen(true)
            }}
            aria-label="退出"
            className="flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/10 bg-white/[0.03] px-2.5 text-[12px] text-ink-300 transition-colors hover:border-white/20 hover:text-ink-100 sm:px-3"
          >
            <ArrowLeft size={14} />
            <span className="hidden sm:inline">退出</span>
          </button>
          <p className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-white/80">
            {isExam ? (
              <span className="hidden text-white/60 md:inline">
                {activeConfig.yearTag ? `${activeConfig.yearTag}真题卷 · ` : '全真模拟 · '}
              </span>
            ) : null}
            <span className="text-white/60">第 {index + 1}/{total} 题</span>
            {isExam ? <span className="hidden text-white/60 md:inline"> · 已答 {answeredInExam}</span> : null}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1 max-[360px]:gap-0.5">
          <span
            aria-label="本轮计时"
            className="flex max-[360px]:!px-1 h-9 items-center gap-1 rounded-xl border border-gold/30 bg-gold/[0.06] px-2 text-[11.5px] font-medium tabular-nums text-gold sm:px-2.5"
          >
            <Timer size={13} className="hidden sm:block" />
            {timerText}
          </span>
          {isExam ? (
            <button
              type="button"
              onClick={() => setConfirmSubmitOpen(true)}
              disabled={submittingExam}
              aria-label="交卷"
              className="btn-primary hidden h-9 !px-2 !py-0 text-[12px] sm:flex sm:!px-3"
            >
              <ClipboardCheck size={14} />
              <span className="hidden sm:inline">交卷</span>
            </button>
          ) : null}
          {isExam ? (
            <button
              type="button"
              onClick={() => setAnswerCardOpen(true)}
              aria-label="答题卡"
              title="答题卡"
              className="flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2 text-[11.5px] text-ink-300 transition-colors hover:border-gold/30 hover:text-gold"
            >
              <ListChecks size={15} />
              <span className="hidden sm:inline">答题卡</span>
            </button>
          ) : null}
          {isExam ? (
            <button
              type="button"
              onClick={toggleReviewFlag}
              aria-label={reviewFlagged ? '取消待复查标记' : '标记为待复查'}
              title={reviewFlagged ? '已标记' : '标记'}
              className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                reviewFlagged
                  ? 'border-gold/50 bg-gold/[0.08] text-gold'
                  : 'border-white/10 bg-white/[0.03] text-ink-300 hover:border-gold/30 hover:text-gold'
              }`}
            >
              <Flag size={15} />
            </button>
          ) : null}
          {!isExam && activeConfig.wrongOnly ? (
            <span className="hidden items-center rounded-md border border-wrong-border/40 bg-wrong-bg px-2 py-1 text-[10px] text-wrong-text sm:inline-flex">
              仅错题
            </span>
          ) : null}
          {!isExam ? (
            <button
              type="button"
              aria-label={starred ? '取消收藏' : '收藏'}
              title={starred ? '取消收藏' : '收藏'}
              onClick={() => void toggleStar()}
              className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                starred
                  ? 'border-gold/40 bg-gold/[0.1] text-gold'
                  : 'border-white/10 bg-white/[0.03] text-ink-300 hover:text-ink-100'
              }`}
            >
              <Star size={15} fill={starred ? 'currentColor' : 'none'} />
            </button>
          ) : null}
          <button
            type="button"
            aria-label="从我的题库删除"
            title="从我的题库删除"
            disabled={submitting || grading || submittingExam || removing}
            onClick={() => setRemoveOpen(true)}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-ink-300 transition-colors hover:border-red-300/40 hover:text-red-300 disabled:opacity-40"
          >
            <Trash2 size={15} />
          </button>
          <button
            type="button"
            aria-label="打开笔记"
            title="笔记"
            onClick={() => setNoteOpen(true)}
            className="relative flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-ink-300 transition-colors hover:text-gold"
          >
            <NotebookPen size={15} />
            {current.note?.trim() ? (
              <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-gold" aria-hidden />
            ) : null}
          </button>
          <button
            type="button"
            aria-label={fullscreen ? '退出全屏' : '全屏'}
            title={fullscreen ? '退出全屏' : '全屏'}
            onClick={() => void toggleFullscreen()}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-ink-300 transition-colors hover:border-gold/30 hover:text-gold"
          >
            {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        </div>
      </header>
      </div>

      <div
        ref={mainRef}
        className="no-scrollbar mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2 [overflow-anchor:none] short:!mt-2 lg:flex lg:items-start lg:justify-center lg:gap-8"
      >

        <div className="min-w-0 flex-1 lg:max-w-3xl">
          <div className="glass-dense relative p-3 short:!p-2.5 compact:!p-3 sm:p-6 lg:min-h-[430px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-lg border border-gold/25 bg-gold/[0.06] px-2 py-1 text-[10px] text-gold">
                {isChoice ? (isMultiChoice ? '多选题' : '单选题') : typeLabel(question.type)}
              </span>
              {question.year_tag ? <span className="text-[10px] text-white/70">{question.year_tag}</span> : null}
              {record?.status === 'learning' && record.wrong_count > 0 ? (
                <span className="rounded-md border border-wrong-border/30 bg-wrong-bg px-1.5 py-0.5 text-[10px] text-wrong-text">
                  错 {record.wrong_count} 次
                </span>
              ) : null}
              {record?.status === 'mastered' ? (
                <span className="rounded-md border border-correct-border/30 bg-correct-bg px-1.5 py-0.5 text-[10px] text-correct-text">
                  已掌握
                </span>
              ) : null}
            </div>

            <div
              className="mt-4 whitespace-pre-wrap [text-wrap:pretty] text-[17px] font-normal leading-8 text-ink-100 short:!mt-2 short:!text-[15px] short:!leading-6 compact:!mt-2.5 compact:!text-[15px] compact:!leading-6 sm:text-[19px]"
              onTouchStart={onCardTouchStart}
              onTouchEnd={onCardTouchEnd}
            >
              {stripTypePrefix(question.question, question.type)}
            </div>

            {question.image_url ? (
              <div className="mt-4 overflow-hidden rounded-2xl border border-white/10 bg-black/20 p-2">
                <img src={question.image_url} alt="题目配图" className="mx-auto max-h-[420px] w-auto rounded-xl object-contain" loading="lazy" />
              </div>
            ) : null}

            {isChoice ? (
              <div className="mt-5 space-y-2.5 short:!mt-2.5 short:!space-y-1.5 compact:!mt-2.5 compact:!space-y-1.5">
                {options.map((option, optionIndex) => {
                  const key = optionLetter(optionIndex)
                  const selectedOption = isMultiChoice ? displayLetters.includes(key) : displaySelected === key
                  const correctOption = isMultiChoice ? correctLetters.includes(key) : correctLetter === key
                  let tone = 'border-white/10 bg-white/[0.03] hover:border-white/20 hover:bg-white/[0.055]'
                  if (!answered && selectedOption) tone = 'border-gold/60 bg-gold/[0.08]'
                  if (answered && correctOption) tone = 'border-correct-border bg-correct-bg text-correct-text'
                  else if (answered && selectedOption) tone = 'border-wrong-border bg-wrong-bg text-wrong-text'
                  else if (answered) tone = 'border-white/[0.06] bg-white/[0.02] text-ink-400'
                  return (
                    <motion.button
                      key={key}
                      type="button"
                      whileTap={answered && !isExam ? undefined : { scale: 0.988 }}
                      disabled={(answered && !isExam) || submitting}
                      onClick={() => void chooseOption(optionIndex)}
                      className={`flex min-h-[76px] w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-colors duration-200 short:!min-h-[58px] short:!gap-2 short:!px-3 short:!py-1.5 compact:!min-h-[56px] compact:!gap-2 compact:!px-3 compact:!py-1.5 ${tone}`}
                    >
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border text-[13px] font-medium tabular-nums short:!h-6 short:!w-6 short:!text-[11px] ${
                          answered && correctOption
                            ? 'border-correct-border text-correct-text'
                            : answered && selectedOption
                              ? 'border-wrong-border text-wrong-text'
                              : !answered && selectedOption
                                ? 'border-gold text-gold'
                                : 'border-white/[0.15] text-ink-300'
                        }`}
                      >
                        {key}
                      </span>
                      <span className="flex-1 text-[15px] leading-7 short:!text-[12px] short:!leading-[18px] compact:!text-[12.5px] compact:!leading-5 sm:text-[16px]">{stripOptionPrefix(option)}</span>
                      {answered && correctOption ? <Check size={17} className="mt-1 shrink-0 text-correct-text" /> : null}
                      {answered && selectedOption && !correctOption ? <X size={17} className="mt-1 shrink-0 text-wrong-text" /> : null}
                    </motion.button>
                  )
                })}
                {options.length === 0 ? <p className="text-[13px] text-wrong-text">该题缺少选项，请在上传校对页修正。</p> : null}
              </div>
            ) : null}

            {isJudge ? (
              <div className="mt-7 grid grid-cols-2 gap-3 short:!mt-3 short:!gap-2">
                {(['√', '×'] as const).map((value, judgeIndex) => {
                  const isSelected = displaySelected === value
                  const correctOption = correctJudge === value
                  let tone = 'border-white/10 bg-white/[0.03] hover:border-white/20 hover:bg-white/[0.055]'
                  if (!answered && isSelected) tone = 'border-gold/60 bg-gold/[0.08]'
                  if (answered && correctOption) tone = 'border-correct-border bg-correct-bg text-correct-text'
                  else if (answered && isSelected) tone = 'border-wrong-border bg-wrong-bg text-wrong-text'
                  else if (answered) tone = 'border-white/[0.06] bg-white/[0.02] text-ink-400'
                  return (
                    <motion.button
                      key={value}
                      type="button"
                      whileTap={answered && !isExam ? undefined : { scale: 0.985 }}
                      disabled={(answered && !isExam) || submitting}
                      onClick={() => void chooseJudge(value)}
                      className={`flex min-h-[112px] flex-col items-center justify-center gap-2 rounded-2xl border transition-colors duration-200 short:!min-h-[64px] ${tone}`}
                    >
                      <span className="text-3xl leading-none">{value}</span>
                      <span className="text-[13px] text-ink-300">{value === '√' ? '正确' : '错误'}</span>
                      <span className="sr-only">快捷键 {judgeIndex + 1}</span>
                    </motion.button>
                  )
                })}
              </div>
            ) : null}

            {isBlank ? (
              <div className="mt-7 short:!mt-3">
                <div className={blankCount > 1 ? 'space-y-2.5' : 'relative'}>
                  {Array.from({ length: blankCount }, (_, slot) => (
                    <div key={slot} className="relative">
                      {blankCount > 1 ? (
                        <span className="pointer-events-none absolute left-3 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-[11px] tabular-nums text-ink-400">
                          {slot + 1}
                        </span>
                      ) : null}
                      <input
                        ref={(element) => {
                          blankRefs.current[slot] = element
                        }}
                        value={blankInputs[slot] ?? ''}
                        onChange={(event) => updateBlank(slot, event.target.value)}
                        disabled={!isExam && answered}
                        placeholder={
                          blankCount > 1
                            ? `第 ${slot + 1} 空`
                            : isExam
                              ? '填写答案…（交卷后统一判分）'
                              : '输入答案…'
                        }
                        className={`input-dark h-14 text-[16px] short:!h-11 ${
                          blankCount > 1 ? 'pl-10 pr-3' : 'pr-16'
                        } ${
                          grade?.blanks?.[slot]
                            ? grade.blanks[slot].correct
                              ? '!border-correct-border/60'
                              : '!border-wrong-border/60'
                            : ''
                        }`}
                        autoComplete="off"
                        aria-label={blankCount > 1 ? `第 ${slot + 1} 空` : '填空答案'}
                        onKeyDown={(event) => {
                          if (event.key !== 'Enter') return
                          event.preventDefault()
                          if (isExam || answered) return
                          if (slot < blankCount - 1) {
                            blankRefs.current[slot + 1]?.focus()
                          } else if (blankFilled) {
                            void submitBlankAnswer()
                          }
                        }}
                      />
                      {blankCount === 1 && !isExam ? (
                        <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setRevealed((value) => !value)}
                            disabled={answered}
                            aria-label={revealed ? '收起答案' : '看答案'}
                            aria-pressed={revealed}
                            className={`rounded-xl border px-2.5 py-2.5 text-[11px] transition-colors ${
                              revealed
                                ? 'border-gold/40 bg-gold/[0.10] text-gold'
                                : 'border-white/10 bg-white/[0.04] text-ink-300 hover:text-ink-100'
                            }`}
                          >
                            {revealed ? <EyeOff size={15} /> : <Eye size={15} />}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
                {blankCount > 1 && !isExam ? (
                  <div className="mt-2 flex justify-end">
                    <button
                      type="button"
                      onClick={() => setRevealed((value) => !value)}
                      disabled={answered}
                      aria-pressed={revealed}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] transition-colors ${
                        revealed
                          ? 'border-gold/40 bg-gold/[0.10] text-gold'
                          : 'border-white/10 bg-white/[0.04] text-ink-300 hover:text-ink-100'
                      }`}
                    >
                      {revealed ? <EyeOff size={13} /> : <Eye size={13} />} {revealed ? '收起答案' : '看答案'}
                    </button>
                  </div>
                ) : null}
                {isExam ? (
                  <p className="mt-2 text-[11px] text-white/70">考场模式：答案仅暂存，交卷后统一判分。</p>
                ) : null}
                {showAnswer && !answered ? (
                  <div className="mt-4 rounded-2xl border border-gold/25 bg-gold/[0.06] px-4 py-3 text-sm">
                    <span className="text-[11px] text-gold">标准答案</span>
                    <p className="mt-1 text-[15px] text-ink-100">{answerText}</p>
                    <p className="mt-1 text-[11px] text-white/70">已看答案，仍可作答自测；提交后判分。</p>
                  </div>
                ) : null}

                {isExam ? null : gradeError ? (
                  <div className="mt-3 rounded-2xl border border-wrong-border/40 bg-wrong-bg px-4 py-3">
                    <p className="text-[12px] text-wrong-text">批改失败：{gradeError}</p>
                    <p className="mt-1 text-[11px] text-white/70">可以对照参考答案自评，再继续下一题。</p>
                    <div className="mt-2 flex gap-2">
                      <button type="button" className="btn-ghost !px-3 !py-1.5 text-[11px]" onClick={() => void selfGrade(true)}>
                        自评答对
                      </button>
                      <button type="button" className="btn-ghost !px-3 !py-1.5 text-[11px]" onClick={() => void selfGrade(false)}>
                        自评答错
                      </button>
                      <button type="button" className="btn-ghost !px-3 !py-1.5 text-[11px]" onClick={() => void submitBlankAnswer()}>
                        重试批改
                      </button>
                    </div>
                  </div>
                ) : grade ? (
                  <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                    <div className="flex flex-wrap items-center gap-3">
                      <span
                        className={`flex h-11 w-11 items-center justify-center rounded-2xl border font-display text-lg tabular-nums ${
                          grade.is_pass
                            ? 'border-correct-border/60 bg-correct-bg text-correct-text'
                            : 'border-wrong-border/60 bg-wrong-bg text-wrong-text'
                        }`}
                      >
                        {grade.score}
                      </span>
                      <div>
                        <p className={`text-[13px] ${grade.is_pass ? 'text-correct-text' : 'text-wrong-text'}`}>
                          {grade.is_pass
                            ? '全部空正确 · 继续下一题'
                            : `答对 ${(grade.blanks ?? []).filter((b) => b.correct).length}/${(grade.blanks ?? []).length} 空 · 已计入错题本`}
                        </p>
                        <p className="mt-0.5 text-[11px] text-white/70">AI 判分，同义表述算对，并列空允许换序</p>
                      </div>
                      {grade.is_pass ? <Trophy size={18} className="ml-auto text-gold" /> : <RotateCcw size={18} className="ml-auto text-wrong-text" />}
                    </div>
                    {(grade.blanks ?? []).length ? (
                      <div className="mt-3 space-y-1.5">
                        {(grade.blanks ?? []).map((b) => (
                          <div key={b.index} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-xl bg-black/15 px-3 py-2 text-[12px]">
                            <span className={b.correct ? 'text-correct-text' : 'text-wrong-text'}>
                              {b.correct ? '✓' : '✗'} 第 {b.index} 空
                            </span>
                            <span className="text-ink-200">{b.student || '（空）'}</span>
                            {b.correct ? null : <span className="text-white/60">应填：{b.expected}</span>}
                            {b.note ? <span className="text-white/45">{b.note}</span> : null}
                          </div>
                        ))}
                      </div>
                    ) : null}
                    {grade.feedback ? (
                      <p className="mt-3 rounded-xl bg-black/15 px-3 py-2 text-[12px] leading-relaxed text-white/70">{grade.feedback}</p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            {isSubjective ? (
              <div className="mt-5 short:!mt-3">
                <div className="relative">
                  {isEssay ? (
                    <LayeredAnswerBoxes
                      key={question.id}
                      value={isExam ? currentAnswer : essayAnswer}
                      onChange={updateEssay}
                      readOnly={!isExam && answered}
                      placeholder={
                        isExam
                          ? '考场模式：写下答案要点，交卷后统一 AI 批改…'
                          : '分点作答：先给结论，再写机制/过程，最后补意义。'
                      }
                    />
                  ) : (
                    <textarea
                      value={isExam ? currentAnswer : essayAnswer}
                      onChange={(event) => updateEssay(event.target.value)}
                      disabled={!isExam && answered}
                      rows={isTerm ? 5 : 8}
                      placeholder={
                        isExam
                          ? '考场模式：写下答案要点，交卷后统一 AI 批改…'
                          : '用自己的话写出定义，尽量覆盖核心关键词…'
                      }
                      className="input-dark min-h-[132px] resize-y pr-3 text-[15px] leading-7 short:!min-h-[96px]"
                    />
                  )}
                  <div className="mt-2 flex items-center justify-between gap-3">
                    <span className="text-[10px] text-white/70">
                      {isEssay
                        ? countLayeredTextChars(isExam ? currentAnswer : essayAnswer)
                        : (isExam ? currentAnswer : essayAnswer).length}{' '}
                      字
                    </span>
                    {!isExam && !answered ? (
                      <button
                        type="button"
                        onClick={() => setRevealed((value) => !value)}
                        aria-pressed={revealed}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] transition-colors ${
                          revealed
                            ? 'border-gold/40 bg-gold/[0.10] text-gold'
                            : 'border-white/10 bg-white/[0.04] text-ink-300 hover:text-ink-100'
                        }`}
                      >
                        {revealed ? <EyeOff size={13} /> : <Eye size={13} />} {revealed ? '收起参考答案' : '看参考答案'}
                      </button>
                    ) : null}
                  </div>
                </div>

                {!isExam && revealed && !answered ? (
                  <div className="mt-4 rounded-2xl border border-gold/25 bg-gold/[0.06] px-4 py-3 text-sm">
                    <span className="text-[11px] text-gold">标准参考答案</span>
                    <p className="mt-1 whitespace-pre-wrap text-[14px] leading-7 text-ink-100">{answerText}</p>
                    <p className="mt-1 text-[11px] text-white/70">可对照采分点自评，也可以继续提交 AI 批改。</p>
                  </div>
                ) : null}

                {!isExam && !answered ? (
                  <p className="mt-2 text-[10.5px] leading-relaxed text-ink-500">
                    {grading
                      ? 'AI 批改中，可能需要 30–60 秒；可先点「看参考答案」对照，出分后会自动显示。'
                      : '提交 AI 批改后可能需要 30–60 秒；可先对照参考答案。'}
                  </p>
                ) : null}

                {isExam ? (
                  <p className="mt-2 text-[11px] text-white/70">考场模式：主观题在交卷后统一 AI 批改。</p>
                ) : null}

                {gradeError ? (
                  <div className="mt-3 rounded-2xl border border-wrong-border/40 bg-wrong-bg px-4 py-3">
                    <p className="text-[12px] text-wrong-text">批改失败：{gradeError}</p>
                    <p className="mt-1 text-[11px] text-white/70">可以对照参考答案自评，再继续下一题。</p>
                    <div className="mt-2 flex gap-2">
                      <button type="button" className="btn-ghost !px-3 !py-1.5 text-[11px]" onClick={() => void selfGrade(true)}>
                        自评答对
                      </button>
                      <button type="button" className="btn-ghost !px-3 !py-1.5 text-[11px]" onClick={() => void selfGrade(false)}>
                        自评答错
                      </button>
                    </div>
                  </div>
                ) : null}

                {grade ? (
                  <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.035] p-4">
                    <div className="flex flex-wrap items-center gap-3">
                      <span
                        className={`flex h-12 w-12 items-center justify-center rounded-2xl border font-display text-xl tabular-nums ${
                          grade.is_pass
                            ? 'border-correct-border/60 bg-correct-bg text-correct-text'
                            : 'border-wrong-border/60 bg-wrong-bg text-wrong-text'
                        }`}
                      >
                        {grade.score}
                      </span>
                      <div>
                        <p className={`text-[13px] ${grade.is_pass ? 'text-correct-text' : 'text-wrong-text'}`}>
                          {grade.is_pass ? '通过 · 继续下一题' : '未达标 · 已计入错题本'}
                        </p>
                        <p className="mt-0.5 text-[11px] text-white/70">满分 100，70 分通过</p>
                      </div>
                      {grade.is_pass ? <Trophy size={18} className="ml-auto text-gold" /> : <RotateCcw size={18} className="ml-auto text-wrong-text" />}
                    </div>
                    {grade.matched_points.length ? (
                      <div className="mt-3">
                        <p className="text-[10px] text-correct-text">✓ 命中采分点</p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {grade.matched_points.map((point) => (
                            <span key={point} className="rounded-md border border-correct-border/30 bg-correct-bg px-2 py-1 text-[11px] text-correct-text">
                              {point}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : null}
                    {grade.missed_points.length ? (
                      <div className="mt-2.5">
                        <p className="text-[10px] text-wrong-text">✗ 遗漏关键词</p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {grade.missed_points.map((point) => (
                            <span key={point} className="rounded-md border border-wrong-border/30 bg-wrong-bg px-2 py-1 text-[11px] text-wrong-text">
                              {point}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : null}
                    {grade.feedback ? (
                      <p className="mt-3 rounded-xl bg-black/15 px-3 py-2 text-[12px] leading-relaxed text-white/70">{grade.feedback}</p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            {answered ? (
              <div ref={analysisRef} className="mt-4 compact:!mt-1.5">
                <div className="overflow-hidden rounded-2xl border border-white/10 bg-white/[0.025]">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 compact:!py-2.5">
                    <span className={`shrink-0 text-[12px] font-medium ${isCorrect ? 'text-correct-text' : 'text-wrong-text'}`}>
                      {isCorrect ? '✓ 回答正确' : '✗ 回答错误'}
                    </span>
                    <p className="min-w-0 flex-1 text-[12px] leading-5 text-ink-300">
                      <span className="text-ink-500">标准答案：</span>
                      {answerText}
                    </p>
                    {isBlank && !isCorrect ? (
                      <button
                        type="button"
                        className="shrink-0 text-[10.5px] text-ink-400 underline decoration-white/20 underline-offset-2 hover:text-ink-200"
                        onClick={() => void overrideCorrect()}
                      >
                        改判正确
                      </button>
                    ) : null}
                    <button
                      type="button"
                      aria-label={analysisOpen ? '收起解析' : '展开解析'}
                      className="shrink-0 rounded-lg p-1 text-ink-400 transition-colors hover:text-ink-200"
                      onClick={() => setAnalysisOpen((previous) => !previous)}
                    >
                      <ChevronDown size={15} className={`transition-transform ${analysisOpen ? 'rotate-180' : ''}`} />
                    </button>
                  </div>
                  <AnimatePresence initial={false}>
                    {analysisOpen ? (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.2 }}
                        className="overflow-hidden"
                      >
                        <div className="space-y-3 border-t border-white/[0.06] px-4 py-4 text-[13px] leading-7 text-white/70">
                          {question.analysis ? (
                            <div>
                              <p className="flex items-center gap-1 text-[10px] text-gold">
                                <Lightbulb size={10} /> 解析
                              </p>
                              <p className="mt-1 whitespace-pre-wrap">{question.analysis}</p>
                            </div>
                          ) : null}
                          {question.pitfall ? (
                            <div className="rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-[12px] leading-5 text-amber-100/90">
                              <p className="text-[10px] text-amber-300">易错点</p>
                              <p className="mt-0.5 whitespace-pre-wrap">{question.pitfall}</p>
                            </div>
                          ) : null}
                          <SourceCitation sourceRef={question.source_ref} />
                          {!question.analysis && !question.pitfall && !question.source_ref ? (
                            <p className="text-[12px] text-ink-500">本题暂无解析。</p>
                          ) : null}
                        </div>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                </div>
              </div>
            ) : null}
          </div>

          {/* 底部按钮跟随内容流，不做 fixed/吸底：软键盘弹起时不会顶在输入框上方遮挡视线 */}
          <div className="mt-4 pb-[calc(env(safe-area-inset-bottom,0px)+14px)] short:mt-3 short:pb-[calc(env(safe-area-inset-bottom,0px)+10px)]">
            <div className="quiz-action-bar mx-auto flex w-full max-w-2xl items-center justify-center gap-2.5">
              {renderActions(true)}
            </div>
          </div>
        </div>
      </div>

      <Modal
        open={noteOpen}
        onClose={() => setNoteOpen(false)}
        title={`我的笔记 · 第 ${index + 1} 题`}
        width="max-w-2xl"
      >
        <NotesPanel
          questionId={question.id}
          initialContent={current.note}
          onSaved={patchNote}
          context={{
            stem: question.question,
            answer: question.answer,
            analysis: question.analysis,
            pitfall: question.pitfall,
          }}
        />
      </Modal>

      <Modal open={removeOpen} onClose={() => { if (!removing) setRemoveOpen(false) }}
        title="从我的题库删除这道题？" width="max-w-sm" align="center">
        <p className="text-sm leading-6 text-ink-200">
          只对你生效，重置进度后也不会再出现。可在「更多 → 已删除的题目」中恢复。
        </p>
        <div className="mt-5 flex gap-3">
          <button type="button" className="btn-ghost flex-1" disabled={removing} onClick={() => setRemoveOpen(false)}>取消</button>
          <button type="button" className="btn-primary flex-1" disabled={removing} onClick={() => void removeCurrent()}>
            {removing ? '删除中…' : '确认删除'}
          </button>
        </div>
      </Modal>
      <Modal open={answerCardOpen} onClose={() => setAnswerCardOpen(false)} title="答题卡" width="max-w-2xl">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-500">
          <span>
            已答 <span className="text-gold">{answeredInExam}</span> / {total}
          </span>
          <span className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm bg-gold" /> 已答
            </span>
            <span className="flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm border border-white/20 bg-white/[0.04]" /> 未答
            </span>
            <span className="flex items-center gap-1">
              <Flag size={10} className="text-gold" /> 待复查
            </span>
          </span>
        </div>
        <div className="mt-3 grid grid-cols-7 gap-2 sm:grid-cols-10">
          {items.map((item, itemIndex) => {
            const isAnswered = (answers[item.question.id] ?? '').trim().length > 0
            const flagged = Boolean(reviewFlags[item.question.id])
            const active = itemIndex === index
            return (
              <button
                key={item.question.id}
                type="button"
                onClick={() => {
                  setIndex(itemIndex)
                  setAnswerCardOpen(false)
                }}
                className={`relative flex h-9 items-center justify-center rounded-lg border text-[12px] tabular-nums transition-colors ${
                  active
                    ? 'border-gold bg-gold/15 text-gold'
                    : isAnswered
                      ? 'border-gold/30 bg-gold/[0.06] text-ink-100'
                      : 'border-white/10 bg-white/[0.03] text-ink-400 hover:border-white/25'
                }`}
              >
                {itemIndex + 1}
                {flagged ? <Flag size={9} className="absolute right-1 top-1 text-gold" /> : null}
              </button>
            )
          })}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn-ghost !px-3.5 !py-2.5 text-[12px]" onClick={() => setAnswerCardOpen(false)}>
            继续作答
          </button>
          {isExam ? (
            <button
              type="button"
              className="btn-primary !px-4 !py-2.5 text-[12px]"
              onClick={() => {
                setAnswerCardOpen(false)
                setConfirmSubmitOpen(true)
              }}
            >
              <ClipboardCheck size={14} /> 交卷
            </button>
          ) : null}
        </div>
      </Modal>

      <Modal open={confirmSubmitOpen} onClose={() => setConfirmSubmitOpen(false)} title="确认交卷" width="max-w-sm">
        <p className="text-[12px] leading-6 text-ink-300">
          已答 <span className="text-gold">{answeredInExam}</span> / {total} 题，未答{' '}
          <span className="text-wrong-text">{Math.max(0, total - answeredInExam)}</span> 题。
        </p>
        <p className="mt-2 text-[11px] leading-5 text-ink-500">
          交卷后客观题立即判分；名词解释与简答逐题 AI 批改，可能需要 30 秒左右，请不要关闭页面。
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn-ghost !px-3.5 !py-2.5 text-[12px]" onClick={() => setConfirmSubmitOpen(false)}>
            继续作答
          </button>
          <button type="button" className="btn-primary !px-4 !py-2.5 text-[12px]" onClick={() => void submitExam()}>
            <ClipboardCheck size={14} /> 确认交卷
          </button>
        </div>
      </Modal>

      <Modal open={leaveConfirmOpen} onClose={() => setLeaveConfirmOpen(false)} title="退出练习" width="max-w-sm">
        <p className="text-[12px] leading-6 text-ink-300">
          当前组未完成的作答不会归档；已提交的题目成绩仍会保留。确定退出？
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn-ghost !px-3.5 !py-2.5 text-[12px]" onClick={() => setLeaveConfirmOpen(false)}>
            继续作答
          </button>
          <button
            type="button"
            className="btn-ghost !px-4 !py-2.5 text-[12px] text-wrong-text"
            onClick={() => {
              setLeaveConfirmOpen(false)
              onExit()
            }}
          >
            退出练习
          </button>
        </div>
      </Modal>

      <Modal open={confirmExitOpen} onClose={() => setConfirmExitOpen(false)} title="退出模拟" width="max-w-sm">
        <p className="text-[12px] leading-6 text-ink-300">
          已答 <span className="text-gold">{answeredInExam}</span> / {total} 题。退出后本场答案不会保存，也不会计入报告。
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn-ghost !px-3.5 !py-2.5 text-[12px]" onClick={() => setConfirmExitOpen(false)}>
            继续作答
          </button>
          <button
            type="button"
            className="btn-ghost !px-4 !py-2.5 text-[12px] text-wrong-text"
            onClick={() => {
              setConfirmExitOpen(false)
              onExit()
            }}
          >
            退出模拟
          </button>
        </div>
      </Modal>

      <AnimatePresence>
        {submittingExam ? (
          <motion.div
            className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 px-4 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <div className="glass-dense w-full max-w-sm p-6 text-center">
              <Loader2 size={26} className="mx-auto animate-spin text-gold" />
              <p className="mt-3 text-[14px] text-ink-100">正在交卷判分</p>
              <p className="mt-1 text-[12px] tabular-nums text-gold">
                {examProgress ? `${examProgress.done} / ${examProgress.total}` : '准备中…'}
              </p>
              <div className="mx-auto mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                <div
                  className="h-full rounded-full bg-gold transition-all duration-300"
                  style={{
                    width: `${examProgress && examProgress.total ? Math.round((examProgress.done / examProgress.total) * 100) : 8}%`,
                  }}
                />
              </div>
              <p className="mt-3 text-[10.5px] leading-5 text-white/60">
                客观题即时判分，主观题逐题 AI 批改；完成后自动展示全卷报告。
              </p>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}
