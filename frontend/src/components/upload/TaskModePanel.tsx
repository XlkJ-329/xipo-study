import { BookOpenCheck, FileSpreadsheet, ShieldCheck } from 'lucide-react'
import { MODE_META, QUESTION_TYPES, type Difficulty, type QuestionType, type TaskMode } from '../../types'
import { Switch } from '../ui'

const DIFFICULTY_OPTIONS: Array<{ key: Difficulty; label: string }> = [
  { key: 'basic', label: '基础巩固' },
  { key: 'standard', label: '标准考试' },
  { key: 'hard', label: '拔高综合' },
]

export function TaskModePanel({
  taskMode,
  difficulty,
  targetCounts,
  enableVerify,
  onChangeTaskMode,
  onChangeDifficulty,
  onChangeTargetCounts,
  onChangeEnableVerify,
}: {
  taskMode: TaskMode
  difficulty: Difficulty
  targetCounts: Partial<Record<QuestionType, number>>
  enableVerify: boolean
  onChangeTaskMode: (mode: TaskMode) => void
  onChangeDifficulty: (difficulty: Difficulty) => void
  onChangeTargetCounts: (counts: Partial<Record<QuestionType, number>>) => void
  onChangeEnableVerify: (enabled: boolean) => void
}) {
  function setCount(type: QuestionType, raw: string) {
    const trimmed = raw.trim()
    const next = { ...targetCounts }
    if (!trimmed) {
      delete next[type]
      onChangeTargetCounts(next)
      return
    }
    const parsed = Math.max(0, Math.min(100, Number.parseInt(trimmed, 10) || 0))
    if (parsed === 0) {
      delete next[type]
    } else {
      next[type] = parsed
    }
    onChangeTargetCounts(next)
  }

  return (
    <section className="glass-dense p-4 sm:p-5">
      <div className="flex items-center gap-2 text-[10.5px] uppercase tracking-[0.22em] text-gold/70">
        <span className="h-px w-5 bg-gold/40" />
        处理模式与准确度控制
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          aria-pressed={taskMode === 'extract'}
          onClick={() => onChangeTaskMode('extract')}
          className={`flex items-start gap-3 rounded-2xl border px-3.5 py-3 text-left transition-colors ${
            taskMode === 'extract'
              ? 'border-gold/60 bg-gold/10'
              : 'border-white/10 bg-white/[0.02] hover:border-white/20'
          }`}
        >
          <span
            className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
              taskMode === 'extract' ? 'bg-gold/20 text-gold' : 'bg-white/[0.05] text-white/60'
            }`}
          >
            <FileSpreadsheet size={16} />
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block text-[12.5px] font-medium ${taskMode === 'extract' ? 'text-gold-soft' : 'text-ink-100'}`}>
              试卷 / 习题集提取
            </span>
            <span className="mt-0.5 block text-[10.5px] leading-4 text-white/60">
              忠实还原原题干与原答案，仅补全缺失解析，不编造题目。
            </span>
          </span>
        </button>

        <button
          type="button"
          aria-pressed={taskMode === 'generate'}
          onClick={() => onChangeTaskMode('generate')}
          className={`flex items-start gap-3 rounded-2xl border px-3.5 py-3 text-left transition-colors ${
            taskMode === 'generate'
              ? 'border-gold/60 bg-gold/10'
              : 'border-white/10 bg-white/[0.02] hover:border-white/20'
          }`}
        >
          <span
            className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
              taskMode === 'generate' ? 'bg-gold/20 text-gold' : 'bg-white/[0.05] text-white/60'
            }`}
          >
            <BookOpenCheck size={16} />
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block text-[12.5px] font-medium ${taskMode === 'generate' ? 'text-gold-soft' : 'text-ink-100'}`}>
              教材 / 讲义智能出题
            </span>
            <span className="mt-0.5 block text-[10.5px] leading-4 text-white/60">
              从电子书、PPT、笔记提炼考点命题，每题强制绑定原文页码依据。
            </span>
          </span>
        </button>
      </div>

      {taskMode === 'generate' ? (
        <div className="mt-3 space-y-3 rounded-2xl border border-white/[0.08] bg-black/25 p-3">
          <div>
            <p className="mb-1.5 text-[11px] text-white/70">命题难度</p>
            <div className="grid grid-cols-3 gap-1.5">
              {DIFFICULTY_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  aria-pressed={difficulty === opt.key}
                  onClick={() => onChangeDifficulty(opt.key)}
                  className={`rounded-full border px-2.5 py-1.5 text-[11px] transition-colors ${
                    difficulty === opt.key
                      ? 'border-gold/60 bg-gold/12 text-gold-soft'
                      : 'border-white/10 bg-white/[0.03] text-white/65 hover:border-white/20'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="mb-1.5 text-[11px] text-white/70">
              各题型目标数量（选填，留空由 AI 按知识密度自动分配）
            </p>
            <div className="grid grid-cols-5 gap-1.5">
              {QUESTION_TYPES.map((type) => (
                <label key={type} className="block">
                  <span className="mb-1 block text-center text-[10px] text-white/55">
                    {MODE_META[type].short}
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={targetCounts[type] ?? ''}
                    onChange={(event) => setCount(type, event.target.value)}
                    placeholder="自动"
                    aria-label={`${MODE_META[type].label}目标数量`}
                    className="w-full rounded-xl border border-white/10 bg-[#0F1014] px-2 py-1.5 text-center text-[12px] tabular-nums text-ink-100 outline-none placeholder:text-white/30 focus:border-gold/60"
                  />
                </label>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      <div className="mt-3 flex items-center justify-between gap-3 border-t border-white/[0.07] pt-3">
        <div className="flex items-start gap-2">
          <ShieldCheck size={15} className="mt-0.5 shrink-0 text-correct-text" />
          <div>
            <p className="text-[12px] text-ink-100">AI 独立交叉复核（推荐开启）</p>
            <p className="text-[10.5px] leading-4 text-white/55">
              生成后自动二次复检答案与原文依据，存疑题将在校对台自动置顶标黄。
            </p>
          </div>
        </div>
        <Switch
          checked={enableVerify}
          onChange={onChangeEnableVerify}
          label="开启 AI 独立交叉复核"
        />
      </div>
    </section>
  )
}
