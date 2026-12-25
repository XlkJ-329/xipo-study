import { useEffect, useState } from 'react'
import { ArrowLeft, RotateCcw } from 'lucide-react'
import { api, ApiError } from '../lib/api'
import type { UploadRules } from '../types'
import { Spinner, useToast } from './ui'

const FIELDS = [
  {
    key: 'transcribe',
    title: '① 识图转写',
    hint: '只把图上的字抄下来，不补答案',
  },
  {
    key: 'slice_rule',
    title: '② 切题',
    hint: '把转写稿整理成题目数组，不补知识点',
  },
  {
    key: 'enrich',
    title: '③ 补答案与解析',
    hint: '补答案、写考点和易错点',
  },
] as const

type FieldKey = (typeof FIELDS)[number]['key']

export function UploadRulesPage({ onBack }: { onBack: () => void }) {
  const { notify } = useToast()
  const [data, setData] = useState<UploadRules | null>(null)
  const [values, setValues] = useState<Record<FieldKey, string>>({
    transcribe: '',
    slice_rule: '',
    enrich: '',
  })
  const [blacklist, setBlacklist] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [open, setOpen] = useState<FieldKey | 'blacklist' | null>('transcribe')

  useEffect(() => {
    api
      .uploadRules()
      .then((result) => {
        setData(result)
        setValues({
          transcribe: result.rules.transcribe || result.defaults.transcribe,
          slice_rule: result.rules.slice_rule || result.defaults.slice_rule,
          enrich: result.rules.enrich || result.defaults.enrich,
        })
        setBlacklist(result.blacklist.join('\n'))
      })
      .catch(() => notify('规则加载失败', 'error'))
      .finally(() => setLoading(false))
  }, [notify])

  async function save() {
    if (!data) return
    setSaving(true)
    try {
      const normalized = (key: FieldKey) =>
        values[key].trim() === data.defaults[key].trim() ? '' : values[key]
      const words = blacklist
        .split('\n')
        .map((item) => item.trim())
        .filter(Boolean)
      const sameBlacklist =
        words.length === data.defaults.blacklist.length &&
        words.every((word, index) => word === data.defaults.blacklist[index])
      const result = await api.saveUploadRules({
        transcribe: normalized('transcribe'),
        slice_rule: normalized('slice_rule'),
        enrich: normalized('enrich'),
        blacklist: sameBlacklist ? [] : words,
      })
      setData(result)
      notify('上传规则已保存', 'success')
    } catch (error) {
      notify(error instanceof ApiError ? error.message : '保存失败', 'error')
    } finally {
      setSaving(false)
    }
  }

  function resetField(key: FieldKey) {
    if (!data) return
    setValues((current) => ({ ...current, [key]: data.defaults[key] }))
  }

  function resetBlacklist() {
    if (!data) return
    setBlacklist(data.defaults.blacklist.join('\n'))
  }

  return (
    <div className="mx-auto flex h-[100dvh] w-full max-w-3xl flex-col overflow-hidden px-4 pb-[calc(76px+env(safe-area-inset-bottom))] pt-7 sm:px-6">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="返回"
          className="rounded-full border border-white/15 bg-black/20 p-2 text-ink-300 transition-colors hover:text-gold"
        >
          <ArrowLeft size={16} />
        </button>
        <h1 className="font-display text-[26px] tracking-wide text-ink-100">上传规则</h1>
      </div>

      {loading ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner className="h-5 w-5" />
        </div>
      ) : (
        <>
          <div className="no-scrollbar mt-4 flex-1 overflow-y-auto pb-3">
            <p className="mb-2 text-[11px] leading-5 text-white/45">
              只影响你自己的上传；留空或不改就是当前默认。
            </p>

            {FIELDS.map((field) => (
              <div
                key={field.key}
                className="mb-2 overflow-hidden rounded-2xl border border-white/12 bg-[#121316]/60 backdrop-blur-md"
              >
                <button
                  type="button"
                  onClick={() => setOpen(open === field.key ? null : field.key)}
                  className="flex w-full items-center gap-2 px-3.5 py-3 text-left"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12.5px] text-ink-100">{field.title}</span>
                    <span className="mt-0.5 block text-[10px] text-white/40">{field.hint}</span>
                  </span>
                  <span className="shrink-0 text-[10px] text-white/40">
                    {open === field.key ? '收起' : '编辑'}
                  </span>
                </button>
                {open === field.key ? (
                  <div className="border-t border-white/10 px-2.5 pb-2.5 pt-2">
                    <textarea
                      value={values[field.key]}
                      onChange={(event) =>
                        setValues((current) => ({ ...current, [field.key]: event.target.value }))
                      }
                      spellCheck={false}
                      className="no-scrollbar h-[150px] w-full resize-y rounded-xl border border-white/12 bg-black/30 p-2.5 font-mono text-[10px] leading-5 text-white/75 outline-none focus:border-gold/40"
                    />
                    <div className="mt-1.5 flex justify-end">
                      <button
                        type="button"
                        onClick={() => resetField(field.key)}
                        className="flex items-center gap-1 text-[10px] text-white/45 hover:text-gold"
                      >
                        <RotateCcw size={10} /> 恢复默认
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            ))}

            <div className="overflow-hidden rounded-2xl border border-white/12 bg-[#121316]/60 backdrop-blur-md">
              <button
                type="button"
                onClick={() => setOpen(open === 'blacklist' ? null : 'blacklist')}
                className="flex w-full items-center gap-2 px-3.5 py-3 text-left"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[12.5px] text-ink-100">广告词黑名单</span>
                  <span className="mt-0.5 block text-[10px] text-white/40">
                    命中的行直接丢弃，一行一个词
                  </span>
                </span>
                <span className="shrink-0 text-[10px] text-white/40">
                  {open === 'blacklist' ? '收起' : '编辑'}
                </span>
              </button>
              {open === 'blacklist' ? (
                <div className="border-t border-white/10 px-2.5 pb-2.5 pt-2">
                  <textarea
                    value={blacklist}
                    onChange={(event) => setBlacklist(event.target.value)}
                    spellCheck={false}
                    className="no-scrollbar h-[140px] w-full resize-y rounded-xl border border-white/12 bg-black/30 p-2.5 font-mono text-[11px] leading-6 text-white/75 outline-none focus:border-gold/40"
                  />
                  <div className="mt-1.5 flex justify-end">
                    <button
                      type="button"
                      onClick={resetBlacklist}
                      className="flex items-center gap-1 text-[10px] text-white/45 hover:text-gold"
                    >
                      <RotateCcw size={10} /> 恢复默认
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="mb-1 flex items-center justify-center gap-2 rounded-full bg-gold py-3 text-[13px] font-medium text-[#17140A] disabled:opacity-60"
          >
            {saving ? <Spinner /> : null} 保存规则
          </button>
        </>
      )}
    </div>
  )
}