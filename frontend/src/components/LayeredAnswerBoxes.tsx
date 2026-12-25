import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ListChecks, Plus, X } from 'lucide-react'
import { Modal } from './ui'
import {
  blankLevel1,
  blankLevel2,
  blankLevel3,
  locateLayered,
  numberToken,
  parseLayered,
  removeLayeredNode,
  serializeLayered,
  updateLayeredContent,
  type LayeredLevel,
  type LayeredNode,
  type Level1Node,
} from '../lib/layeredAnswer'

interface LayeredAnswerBoxesProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  readOnly?: boolean
}

const CARD_STYLES: Record<LayeredLevel, string> = {
  1: 'border-white/[0.12] bg-white/[0.04]',
  2: 'border-white/[0.08] bg-white/[0.025]',
  3: 'border-white/[0.06] bg-white/[0.015]',
}

const TOKEN_STYLES: Record<LayeredLevel, string> = {
  1: 'text-gold',
  2: 'text-gold-soft/80',
  3: 'text-ink-300',
}

const TEXT_STYLES: Record<LayeredLevel, string> = {
  1: 'text-ink-100',
  2: 'text-ink-200',
  3: 'text-ink-300',
}

const GUIDE_STYLES: Record<LayeredLevel, string> = {
  1: 'border-gold/20',
  2: 'border-white/15',
  3: 'border-white/15',
}

/** 正文与镜像必须完全同款，否则折行位置对不上、撑高就会偏差。 */
const TEXT_BOX_CLASS =
  'whitespace-pre-wrap [overflow-wrap:anywhere] [word-break:break-word] p-0 text-[15px] leading-[1.5] md:leading-[1.55]'

function ensureRoots(roots: Level1Node[]): Level1Node[] {
  return roots.length > 0 ? roots : [blankLevel1()]
}

/** 手机端顶部的四个胶囊：窄屏没有左侧栏，工具条吸顶横排。 */
function ToolPill({
  label,
  title,
  disabled,
  onClick,
  icon,
}: {
  label: string
  title: string
  disabled?: boolean
  onClick: () => void
  icon?: ReactNode
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className="inline-flex h-8 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-white/10 bg-white/[0.04] px-2 text-[11.5px] leading-none text-ink-300 transition-colors active:bg-white/10 disabled:cursor-not-allowed disabled:opacity-35"
    >
      {icon ?? <Plus size={11} />}
      {label}
    </button>
  )
}

/** 桌面/平板的左侧竖排按钮。 */
function RailButton({
  label,
  title,
  disabled,
  onClick,
  icon,
}: {
  label: string
  title: string
  disabled?: boolean
  onClick: () => void
  icon?: ReactNode
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className="flex h-11 w-11 flex-col items-center justify-center gap-0.5 rounded-xl border border-white/10 bg-white/[0.04] text-[10.5px] leading-none text-ink-300 transition-colors hover:border-gold/40 hover:text-gold disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:border-white/10 disabled:hover:text-ink-300"
    >
      {icon ?? <Plus size={11} />}
      {label}
    </button>
  )
}

export function LayeredAnswerBoxes({ value, onChange, placeholder = '', readOnly = false }: LayeredAnswerBoxesProps) {
  const [roots, setRoots] = useState<Level1Node[]>(() => ensureRoots(parseLayered(value)))
  const [activeId, setActiveId] = useState<string | null>(null)
  const [focusTick, setFocusTick] = useState(0)
  const [overviewOpen, setOverviewOpen] = useState(false)
  const lastValue = useRef(value)
  const refs = useRef(new Map<string, HTMLTextAreaElement>())
  const pendingFocus = useRef<{ id: string; caret: number | 'end' } | null>(null)

  useEffect(() => {
    if (value === lastValue.current) return
    setRoots(ensureRoots(parseLayered(value)))
    setActiveId(null)
    lastValue.current = value
  }, [value])

  const emit = (next: Level1Node[]) => {
    setRoots(next)
    const text = serializeLayered(next)
    lastValue.current = text
    onChange(text)
  }

  const requestFocus = (id: string, caret: number | 'end' = 'end') => {
    pendingFocus.current = { id, caret }
    setActiveId(id)
    setFocusTick((tick) => tick + 1)
  }

  useEffect(() => {
    const request = pendingFocus.current
    if (!request) return
    const element = refs.current.get(request.id)
    if (!element) return
    pendingFocus.current = null
    element.focus()
    const position = request.caret === 'end' ? element.value.length : Math.min(request.caret, element.value.length)
    element.setSelectionRange(position, position)
  }, [roots, focusTick])

  const active = activeId ? locateLayered(roots, activeId) : null
  const lastRoot = roots[roots.length - 1]
  const thirdParent = active
    ? active.level === 1
      ? active.root.children[active.root.children.length - 1]
      : active.mid
    : lastRoot?.children[lastRoot.children.length - 1]
  const canAddThird = Boolean(thirdParent)

  const addRoot = () => {
    const node = blankLevel1()
    const at = active ? roots.findIndex((root) => root.id === active.root.id) + 1 : roots.length
    const next = roots.slice()
    next.splice(Math.max(0, at), 0, node)
    emit(next)
    requestFocus(node.id)
  }

  const addSecond = () => {
    const root = active?.root ?? roots[roots.length - 1]
    if (!root) return
    const node = blankLevel2()
    emit(roots.map((item) => (item.id === root.id ? { ...item, children: [...item.children, node] } : item)))
    requestFocus(node.id)
  }

  const addThird = () => {
    const mid = thirdParent
    if (!mid) return
    const node = blankLevel3()
    emit(
      roots.map((root) => ({
        ...root,
        children: root.children.map((item) => (item.id === mid.id ? { ...item, children: [...item.children, node] } : item)),
      })),
    )
    requestFocus(node.id)
  }

  const remove = (id: string) => {
    const info = locateLayered(roots, id)
    let next = removeLayeredNode(roots, id)
    if (next.length === 0) next = [blankLevel1()]
    emit(next)
    let targetId: string | null = null
    if (info?.level === 3 && info.mid) targetId = info.mid.id
    else if (info?.level === 2 && info.root) targetId = info.root.id
    else if (info) {
      const index = roots.findIndex((root) => root.id === id)
      targetId = next[Math.max(0, Math.min(index - 1, next.length - 1))].id
    }
    if (targetId) requestFocus(targetId, 'end')
  }

  /** 只写状态，不做任何 DOM 测量/高度回写/滚动/焦点重置——撑高完全交给 CSS Grid 镜像。 */
  const changeContent = (id: string, content: string) => {
    emit(updateLayeredContent(roots, id, content))
  }

  const renderNode = (node: LayeredNode, level: LayeredLevel, token: string, children: ReactNode) => {
    const focused = activeId === node.id
    const firstBox = node.id === roots[0]?.id
    return (
      <div key={node.id}>
        <div
          className={`relative rounded-xl border transition-colors duration-150 ${
            focused ? 'border-gold/45 bg-white/[0.055]' : CARD_STYLES[level]
          }`}
        >
          {readOnly ? null : (
            <button
              type="button"
              title="删除这一层（含子级）"
              aria-label="删除这一层"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => remove(node.id)}
              className="absolute right-1 top-1 z-10 flex h-5 w-5 items-center justify-center rounded-md text-ink-500 transition-colors hover:bg-white/10 hover:text-ink-200 md:right-1.5 md:top-1.5"
            >
              <X size={12} />
            </button>
          )}
          <div className="flex items-start gap-1.5 py-1.5 pl-2 pr-7 md:py-2 md:pl-2.5 md:pr-8">
            <span
              className={`w-[17px] shrink-0 select-none pt-[1px] text-right text-[12.5px] leading-[1.5] tabular-nums md:text-[13px] ${TOKEN_STYLES[level]}`}
            >
              {token}
            </span>
            {/* Grid 镜像撑高：镜像只负责把行高撑到正文实际高度，textarea 叠在同一个格子里，由 CSS 同步 */}
            <div className="grid min-w-0 flex-1">
              <div
                aria-hidden
                className={`col-start-1 row-start-1 min-h-[23px] invisible md:min-h-[25px] ${TEXT_BOX_CLASS}`}
              >
                {`${node.content}\u200b`}
              </div>
              <textarea
                ref={(element) => {
                  if (element) refs.current.set(node.id, element)
                  else refs.current.delete(node.id)
                }}
                value={node.content}
                rows={1}
                readOnly={readOnly}
                placeholder={firstBox ? placeholder : ''}
                onChange={(event) => changeContent(node.id, event.target.value)}
                onFocus={() => setActiveId(node.id)}
                spellCheck={false}
                autoComplete="off"
                className={`col-start-1 row-start-1 min-h-[23px] w-full resize-none overflow-hidden border-0 bg-transparent shadow-none outline-none ring-0 focus:outline-none focus:ring-0 md:min-h-[25px] ${TEXT_BOX_CLASS} ${TEXT_STYLES[level]}`}
                style={{ outline: 'none' }}
              />
            </div>
          </div>
        </div>
        {children}
      </div>
    )
  }

  const renderRoots = () =>
    roots.map((root, index1) =>
      renderNode(
        root,
        1,
        `${index1 + 1}.`,
        root.children.length > 0 ? (
          <div className={`mt-1.5 space-y-1.5 border-l pl-3 md:mt-2 md:pl-6 ${GUIDE_STYLES[1]}`}>
            {root.children.map((mid, index2) =>
              renderNode(
                mid,
                2,
                `(${index2 + 1})`,
                mid.children.length > 0 ? (
                  <div className={`mt-1.5 space-y-1.5 border-l pl-3 md:mt-2 md:pl-6 ${GUIDE_STYLES[2]}`}>
                    {mid.children.map((leaf, index3) => renderNode(leaf, 3, numberToken(3, index3 + 1), null))}
                  </div>
                ) : null,
              ),
            )}
          </div>
        ) : null,
      ),
    )

  return (
    <div className="md:flex md:items-start md:gap-2.5">
      {readOnly ? null : (
        <div className="sticky top-0 z-20 -mt-1 mb-1.5 flex items-stretch gap-1 border-b border-white/10 bg-[#14151A]/90 px-0.5 py-1 backdrop-blur-md md:hidden">
          <ToolPill label="一级" title="新增一级要点" onClick={addRoot} />
          <ToolPill label="二级" title="在当前一级下新增二级要点" onClick={addSecond} />
          <ToolPill label="三级" title="在当前二级下新增三级要点" disabled={!canAddThird} onClick={addThird} />
          <ToolPill label="总览" title="查看全部要点" icon={<ListChecks size={11} />} onClick={() => setOverviewOpen(true)} />
        </div>
      )}

      {readOnly ? null : (
        <div className="sticky top-2 hidden w-11 shrink-0 flex-col gap-1 md:flex">
          <RailButton label="一级" title="新增一级要点" onClick={addRoot} />
          <RailButton label="二级" title="在当前一级下新增二级要点" onClick={addSecond} />
          <RailButton label="三级" title="在当前二级下新增三级要点" disabled={!canAddThird} onClick={addThird} />
          <RailButton label="总览" title="查看全部要点" icon={<ListChecks size={11} />} onClick={() => setOverviewOpen(true)} />
        </div>
      )}

      <div className="min-w-0 flex-1 rounded-xl bg-[#0F1014]/40 p-1 md:min-h-[132px] md:p-2">
        <div className="space-y-1.5">{renderRoots()}</div>
      </div>

      <Modal open={overviewOpen} onClose={() => setOverviewOpen(false)} title="要点总览" align="center" width="max-w-xl">
        {serializeLayered(roots).trim() ? (
          <p className="max-h-[60dvh] overflow-y-auto whitespace-pre-wrap text-[13.5px] leading-relaxed text-ink-200">
            {serializeLayered(roots)}
          </p>
        ) : (
          <p className="text-[12px] text-ink-500">还没有写要点。点「一级 / 二级 / 三级」可以分层加框。</p>
        )}
        <div className="mt-4 flex justify-end">
          <button type="button" className="btn-ghost !px-3.5 !py-2 text-[12px]" onClick={() => setOverviewOpen(false)}>
            收起
          </button>
        </div>
      </Modal>
    </div>
  )
}
