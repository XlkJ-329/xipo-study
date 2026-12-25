import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowLeft, CheckCircle2, Info, Loader2, X, XCircle } from 'lucide-react'

type ToastKind = 'success' | 'error' | 'info'
interface ToastItem {
  id: number
  message: string
  kind: ToastKind
}

interface ToastApi {
  notify: (message: string, kind?: ToastKind) => void
}
const ToastContext = createContext<ToastApi>({ notify: () => undefined })
let toastSeed = 0

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])

  const notify = useCallback((message: string, kind: ToastKind = 'info') => {
    const id = ++toastSeed
    setItems((prev) => [...prev.slice(-3), { id, message, kind }])
    window.setTimeout(() => {
      setItems((prev) => prev.filter((item) => item.id !== id))
    }, 2800)
  }, [])

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-[max(16px,env(safe-area-inset-top))] z-[70] flex flex-col items-center gap-2 px-4">
        <AnimatePresence initial={false}>
          {items.map((item) => (
            <motion.div
              key={item.id}
              initial={{ opacity: 0, y: -12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.97 }}
              transition={{ duration: 0.2 }}
              className={`flex max-w-[92vw] items-center gap-2.5 rounded-2xl border px-4 py-2.5 text-sm shadow-card backdrop-blur-md ${
                item.kind === 'success'
                  ? 'border-correct-border/60 bg-correct-bg/90 text-correct-text'
                  : item.kind === 'error'
                    ? 'border-wrong-border/60 bg-wrong-bg/90 text-wrong-text'
                    : 'border-white/10 bg-[#1C1E26]/95 text-ink-200'
              }`}
            >
              {item.kind === 'success' ? (
                <CheckCircle2 size={16} />
              ) : item.kind === 'error' ? (
                <XCircle size={16} />
              ) : (
                <Info size={16} />
              )}
              <span className="leading-snug">{item.message}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastApi {
  return useContext(ToastContext)
}

export function BackButton({ onClick, label = '返回' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" onClick={onClick} className="btn-ghost shrink-0 whitespace-nowrap !rounded-full !px-3.5 !py-2" aria-label={label}>
      <ArrowLeft size={16} />
      <span className="text-[13px]">{label}</span>
    </button>
  )
}

export function Spinner({ className = '' }: { className?: string }) {
  return <Loader2 className={`animate-spin ${className}`} size={18} />
}

export function LoadingBlock({ hint = '加载中…' }: { hint?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16 text-ink-400">
      <Spinner className="text-gold" />
      <span className="text-sm">{hint}</span>
    </div>
  )
}

export function ErrorBlock({
  message,
  onRetry,
}: {
  message: string
  onRetry?: () => void
}) {
  return (
    <div className="glass flex flex-col items-center gap-3 px-6 py-10 text-center">
      <XCircle className="text-wrong-text" size={26} />
      <p className="text-sm leading-relaxed text-ink-300">{message}</p>
      {onRetry ? (
        <button type="button" className="btn-ghost mt-1" onClick={onRetry}>
          重试
        </button>
      ) : null}
    </div>
  )
}

export function EmptyState({
  icon,
  title,
  hint,
  action,
}: {
  icon: ReactNode
  title: string
  hint?: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-gold">
        {icon}
      </div>
      <p className="font-display text-xl text-ink-100">{title}</p>
      {hint ? <p className="max-w-sm text-sm leading-relaxed text-ink-400">{hint}</p> : null}
      {action}
    </div>
  )
}

export function Modal({
  open,
  onClose,
  title,
  children,
  width = 'max-w-lg',
  panelClassName = '',
  align = 'bottom',
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  width?: string
  panelClassName?: string
  align?: 'bottom' | 'center' | 'top'
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className={`fixed inset-0 z-[60] flex justify-center bg-black/60 px-3 py-3 backdrop-blur-sm sm:p-4 ${align === 'center' ? 'items-center' : align === 'top' ? 'items-start' : 'items-end sm:items-center'}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
        >
          <motion.div
            className={`glass w-full ${width} max-h-[88vh] overflow-y-auto p-5 sm:p-6 ${panelClassName}`}
            initial={{ opacity: 0, y: align === 'top' ? -24 : 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: align === 'top' ? -16 : 16, scale: 0.985 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-display text-xl text-ink-100">{title}</h3>
              <button
                type="button"
                aria-label="关闭"
                className="rounded-full p-2 text-ink-400 transition-colors hover:bg-white/5 hover:text-ink-200"
                onClick={onClose}
              >
                <X size={18} />
              </button>
            </div>
            {children}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}

export function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (value: boolean) => void
  label: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-7 w-12 shrink-0 rounded-full border transition-colors duration-200 ${
        checked ? 'border-gold/60 bg-gold/80' : 'border-white/15 bg-white/[0.15]'
      }`}
    >
      <span
        className={`absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full bg-white shadow-sm transition-all duration-200 ${
          checked ? 'left-6' : 'left-1'
        }`}
      />
    </button>
  )
}
