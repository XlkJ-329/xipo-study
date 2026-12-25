import { useEffect, useRef, useState } from 'react'
import { Check, Eraser, Lightbulb, Loader2, NotebookPen, Save } from 'lucide-react'
import { api } from '../lib/api'
import { useToast } from './ui'

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

export interface NoteContext {
  stem?: string
  answer?: string
  analysis?: string
  pitfall?: string
}

const QUICK_INSERTS: { label: string; key: keyof NoteContext; prefix: string }[] = [
  { label: '标准答案', key: 'answer', prefix: '标准答案：' },
  { label: '解析', key: 'analysis', prefix: '解析：' },
  { label: '易错点', key: 'pitfall', prefix: '易错点：' },
]

const TOOLS: { label: string; title: string; insert: string }[] = [
  { label: '• 列表', title: '插入列表项', insert: '• ' },
  { label: '① 编号', title: '插入编号项', insert: '① ' },
  { label: '★ 重点', title: '标记重点', insert: '★ ' },
  { label: '—— 分隔', title: '插入分隔线', insert: '\n——\n' },
]

export function NotesPanel({
  questionId,
  initialContent,
  hint = '写下考点联想、易混概念或记忆口诀。',
  onSaved,
  context,
}: {
  questionId: number
  initialContent: string
  hint?: string
  onSaved?: (content: string) => void
  context?: NoteContext
}) {
  const { notify } = useToast()
  const [content, setContent] = useState(initialContent)
  const [status, setStatus] = useState<SaveStatus>('idle')
  const [savedAt, setSavedAt] = useState('')
  const savedContent = useRef(initialContent)
  const latestContent = useRef(initialContent)
  const saving = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const questionIdRef = useRef(questionId)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    questionIdRef.current = questionId
  }, [questionId])

  useEffect(() => {
    latestContent.current = content
  }, [content])

  useEffect(() => {
    if (content === savedContent.current) return
    setStatus('idle')
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      void persist(content, true)
    }, 900)
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content])

  async function persist(value: string, quiet = false) {
    if (saving.current) return
    if (value === savedContent.current && status === 'saved') return
    saving.current = true
    setStatus('saving')
    try {
      const result = await api.saveNote(questionIdRef.current, value)
      savedContent.current = value
      onSaved?.(value)
      setStatus('saved')
      setSavedAt(new Date(result.updated_at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }))
      if (!quiet) notify('笔记已保存', 'success')
    } catch {
      setStatus('error')
      if (!quiet) notify('笔记保存失败，请重试', 'error')
    } finally {
      saving.current = false
    }
  }

  // 卸载/切题前尽力保存（fire-and-forget）
  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current)
      if (latestContent.current !== savedContent.current) {
        void api.saveNote(questionIdRef.current, latestContent.current).catch(() => undefined)
      }
    }
  }, [])

  /** 在光标处插入；插入后把光标放到末尾，方便继续打字。 */
  function insertAtCursor(text: string) {
    const el = textareaRef.current
    if (!el) {
      setContent((previous) => previous + text)
      return
    }
    const start = el.selectionStart ?? content.length
    const end = el.selectionEnd ?? start
    const next = content.slice(0, start) + text + content.slice(end)
    setContent(next)
    requestAnimationFrame(() => {
      el.focus()
      const caret = start + text.length
      el.setSelectionRange(caret, caret)
    })
  }

  function insertQuick(kind: (typeof QUICK_INSERTS)[number]) {
    const value = (context?.[kind.key] ?? '').trim()
    if (!value) {
      notify(`这道题没有${kind.label}，换个方式记吧`, 'info')
      return
    }
    const lead = content.trim().length === 0 || content.endsWith('\n') ? '' : '\n'
    insertAtCursor(`${lead}${kind.prefix}${value}\n`)
  }

  function clearAll() {
    if (!content.trim()) return
    if (!window.confirm('清空本题笔记？清空后会立即保存。')) return
    setContent('')
    void persist('', false)
  }

  const filled = content.trim().length > 0

  return (
    <div className="flex flex-col">
      {context?.stem ? (
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
          <p className="flex items-center gap-1.5 text-[10px] tracking-wide text-gold">
            <Lightbulb size={11} /> 本题
          </p>
          <p className="mt-1 line-clamp-2 text-[12px] leading-5 text-ink-200">{context.stem}</p>
          {context.answer ? (
            <p className="mt-1.5 text-[11px] text-ink-500">
              标准答案：<span className="text-ink-300">{context.answer}</span>
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <span className="text-[10px] text-ink-500">快捷插入</span>
        {QUICK_INSERTS.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => insertQuick(item)}
            className="rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-[11px] text-ink-300 transition-colors hover:border-gold/30 hover:text-gold"
          >
            + {item.label}
          </button>
        ))}
      </div>

      <div className="mt-2 overflow-hidden rounded-2xl border border-white/10 bg-[#0F1014]/80 transition-colors focus-within:border-gold/40">
        <div className="flex items-center gap-1 border-b border-white/[0.06] px-2 py-1.5">
          <NotebookPen size={13} className="mr-1 text-gold" />
          {TOOLS.map((tool) => (
            <button
              key={tool.label}
              type="button"
              title={tool.title}
              onClick={() => insertAtCursor(tool.insert)}
              className="rounded-md px-1.5 py-1 text-[10px] text-ink-400 transition-colors hover:bg-white/[0.05] hover:text-ink-100"
            >
              {tool.label}
            </button>
          ))}
          <span className="ml-auto text-[10px] tabular-nums text-ink-600">{content.length}</span>
        </div>
        <textarea
          ref={textareaRef}
          value={content}
          onChange={(event) => setContent(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault()
              void persist(content)
            }
          }}
          placeholder={hint}
          className="min-h-[220px] w-full resize-none bg-transparent px-4 py-3 text-[14px] leading-7 text-ink-100 outline-none placeholder:text-ink-500"
          aria-label="本题笔记"
        />
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2 text-[11px] text-ink-400">
          {status === 'saving' ? (
            <>
              <Loader2 size={12} className="animate-spin" /> 保存中…
            </>
          ) : status === 'saved' ? (
            <>
              <Check size={12} className="text-correct-text" /> 已自动保存 {savedAt}
            </>
          ) : status === 'error' ? (
            <span className="text-wrong-text">保存失败</span>
          ) : filled ? (
            <span>编辑后 0.9 秒自动保存 · ⌘/Ctrl+Enter 立即保存</span>
          ) : (
            <span>随手记下易混点和口诀，下次刷到这道题会自动带出来</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={clearAll}
            disabled={!filled || status === 'saving'}
            className="btn-ghost !rounded-xl !px-2.5 !py-1.5 text-[11px] disabled:opacity-40"
            title="清空笔记"
          >
            <Eraser size={12} /> 清空
          </button>
          <button
            type="button"
            onClick={() => void persist(content)}
            disabled={status === 'saving' || content === savedContent.current}
            className="btn-ghost !rounded-xl !px-3 !py-1.5 disabled:opacity-40"
          >
            <Save size={13} /> 保存
          </button>
        </div>
      </div>
    </div>
  )
}