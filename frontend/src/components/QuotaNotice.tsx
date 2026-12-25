import { useEffect, useState } from 'react'
import { QUOTA_EVENT, QUOTA_NOTICE_MUTE_KEY } from '../lib/api'
import { Modal } from './ui'

interface QuotaDetail {
  message?: string
}

/**
 * 只处理“AI 额度已达上限”这一类错误：真正调用 AI 被拦截时引导一次，
 * 并允许用户勾选后永久关闭弹窗。首页不展示额度公告。
 */
export function QuotaNotice() {
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('今日 AI 使用已达上限。')
  const [muted, setMuted] = useState(false)

  useEffect(() => {
    const onQuota = (event: Event) => {
      if (localStorage.getItem(QUOTA_NOTICE_MUTE_KEY) === '1') return
      const detail = (event as CustomEvent<QuotaDetail>).detail
      setMessage(detail?.message || '今日 AI 使用已达上限。')
      setMuted(false)
      setOpen(true)
    }
    window.addEventListener(QUOTA_EVENT, onQuota)
    return () => window.removeEventListener(QUOTA_EVENT, onQuota)
  }, [])

  function close() {
    if (muted) localStorage.setItem(QUOTA_NOTICE_MUTE_KEY, '1')
    setOpen(false)
  }

  return (
    <Modal open={open} onClose={close} title="今日 AI 额度已用完" width="max-w-sm" align="center">
      <p className="text-[13px] leading-relaxed text-ink-200">{message}</p>
      <p className="mt-2 text-[11.5px] leading-relaxed text-ink-500">
        返回首页，点左上角头像 → 我的 API，添加或切换到自己的 API，即可继续使用，且不受每日限额。
      </p>
      <div className="mt-5 flex items-end justify-between gap-3">
        <label className="flex cursor-pointer items-start gap-2 text-[10.5px] leading-4 text-white/45">
          <input
            type="checkbox"
            checked={muted}
            onChange={(event) => setMuted(event.target.checked)}
            className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#D4AF37]"
          />
          <span>勾选以后不再弹出此框</span>
        </label>
        <button type="button" onClick={close} className="btn-primary shrink-0 !rounded-full !px-4 !py-2 text-[12px]">
          知道了
        </button>
      </div>
    </Modal>
  )
}
