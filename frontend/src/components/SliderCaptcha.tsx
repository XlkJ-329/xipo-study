import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import GoCaptcha from 'go-captcha-react'
import 'go-captcha-react/dist/go-captcha-react.cjs.development.css'
import {
  CheckCircle2,
  ChevronRight,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react'
import { api, ApiError, type CaptchaTracePoint } from '../lib/api'

type Challenge = {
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

type SlidePoint = { x: number; y: number }

function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error && error.message) return error.message
  return '人机验证失败，请重试'
}

export function SliderCaptcha({
  onVerified,
}: {
  onVerified: (token: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [challenge, setChallenge] = useState<Challenge | null>(null)
  const [loading, setLoading] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [verified, setVerified] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const traceRef = useRef<CaptchaTracePoint[]>([])

  const loadChallenge = useCallback(async () => {
    setLoading(true)
    setError(null)
    setChallenge(null)
    traceRef.current = []
    try {
      const next = await api.captchaChallenge()
      setChallenge(next)
    } catch (caught) {
      setError(messageOf(caught))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open])

  function showModal() {
    if (verified) return
    setOpen(true)
    setError(null)
    traceRef.current = []
    void loadChallenge()
  }

  const recordMove = useCallback((x: number, y: number) => {
    const points = traceRef.current
    const point = { x, y, t: performance.now() }
    if (points.length >= 238) {
      points[points.length - 1] = point
    } else {
      points.push(point)
    }
  }, [])

  const confirm = useCallback(
    (point: SlidePoint, reset: () => void) => {
      if (!challenge || verifying || verified) return
      setVerifying(true)
      setError(null)
      api
        .verifyCaptcha(
          challenge.key,
          point.x,
          point.y,
          [...traceRef.current, { x: point.x, y: point.y, t: performance.now() }].slice(-240),
        )
        .then((result) => {
          setVerified(true)
          setOpen(false)
          traceRef.current = []
          onVerified(result.captcha_token)
        })
        .catch((caught) => {
          setError(messageOf(caught))
          reset()
          void loadChallenge()
        })
        .finally(() => setVerifying(false))
    },
    [challenge, loadChallenge, onVerified, verified, verifying],
  )

  return (
    <>
      {verified ? (
        <motion.div
          initial={{ opacity: 0, y: 5 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
          className="captcha-pass-row mt-3 flex w-full items-center justify-between rounded-2xl border border-correct-border/25 bg-correct-bg/25 px-4 py-3"
        >
          <span className="flex items-center gap-2 text-[12px] text-ink-300">
            <ShieldCheck size={15} className="text-gold/80" />
            安全验证
          </span>
          <motion.span
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.08, type: 'spring', stiffness: 380, damping: 22 }}
            className="flex items-center gap-1 text-[11px] text-correct-text"
          >
            <CheckCircle2 size={13} className="captcha-check" />
            已通过
          </motion.span>
        </motion.div>
      ) : (
        <button
          type="button"
          onClick={showModal}
          className="mt-3 flex w-full items-center justify-between rounded-2xl border border-white/10 bg-black/25 px-4 py-3 text-left transition-colors hover:border-gold/30 hover:bg-black/35"
        >
          <span className="flex items-center gap-2 text-[12px] text-ink-300">
            <ShieldCheck size={15} className="text-gold/80" />
            安全验证
          </span>
          <span className="flex items-center gap-1 text-[11px] text-ink-500">
            拖动滑块完成验证
            <ChevronRight size={13} />
          </span>
        </button>
      )}

      {createPortal(
        <AnimatePresence>
          {open ? (
            <motion.div
              key="captcha-dialog"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.22 }}
              className="fixed inset-0 z-[120] flex items-center justify-center px-3 py-4"
              role="dialog"
              aria-modal="true"
              aria-label="安全验证"
            >
              <button
                type="button"
                aria-label="关闭安全验证"
                onClick={() => setOpen(false)}
                className="absolute inset-0 bg-black/65 backdrop-blur-sm"
              />
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.98, y: 6 }}
                transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                className="captcha-modal-card relative z-10 w-full max-w-[354px] overflow-y-auto rounded-[24px] border border-white/15 border-t-white/20 bg-[#15120d]/95 p-4 shadow-card backdrop-blur-md"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[11px] tracking-wide text-ink-400">
                    <ShieldCheck size={13} className="text-gold/80" />
                    安全验证
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void loadChallenge()}
                      disabled={loading || verifying}
                      className="flex items-center gap-1 text-[10.5px] text-ink-500 transition-colors hover:text-ink-300 disabled:opacity-50"
                    >
                      <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
                      换一张
                    </button>
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      aria-label="关闭"
                      className="flex h-7 w-7 items-center justify-center rounded-full text-ink-500 transition-colors hover:bg-white/[0.06] hover:text-ink-200"
                    >
                      <X size={15} />
                    </button>
                  </div>
                </div>

                {loading ? (
                  <div className="captcha-placeholder flex items-center justify-center gap-2 text-[11px] text-ink-400">
                    <Loader2 size={14} className="animate-spin" /> 正在加载验证图
                  </div>
                ) : challenge ? (
                  <div className="captcha-shell relative mx-auto w-[300px] max-w-full">
                    <GoCaptcha.Slide
                      key={challenge.key}
                      data={{
                        thumbX: challenge.thumb_x,
                        thumbY: challenge.thumb_y,
                        thumbWidth: challenge.thumb_width,
                        thumbHeight: challenge.thumb_height,
                        image: challenge.image,
                        thumb: challenge.thumb,
                      }}
                      config={{
                        width: challenge.width,
                        height: challenge.height,
                        verticalPadding: 0,
                        horizontalPadding: 0,
                        showTheme: false,
                        title: '拖动滑块完成拼图',
                        iconSize: 16,
                      }}
                      events={{ move: recordMove, confirm }}
                    />
                    {verifying ? (
                      <div className="captcha-overlay">
                        <Loader2 size={18} className="animate-spin" />
                        正在校验
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => void loadChallenge()}
                    className="captcha-placeholder flex w-full items-center justify-center gap-2 text-[11px] text-wrong-text"
                  >
                    <RefreshCw size={13} /> {error || '验证图加载失败，点此重试'}
                  </button>
                )}

                {error && challenge ? (
                  <p className="mt-1.5 text-[10.5px] text-wrong-text">{error}</p>
                ) : null}
                <p className="mt-1.5 text-center text-[10px] text-ink-500">
                  拖动滑块，让拼图对准缺口
                </p>
                {verified ? (
                  <p className="mt-1 flex items-center justify-center gap-1 text-[10.5px] text-correct-text">
                    <CheckCircle2 size={12} /> 验证通过
                  </p>
                ) : null}
              </motion.div>
            </motion.div>
          ) : null}
        </AnimatePresence>,
        document.body,
      )}
    </>
  )
}
