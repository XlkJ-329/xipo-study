import type { Visibility } from '../types'

export interface VisibilityTone {
  text: string
  border: string
  borderStrong: string
  bg: string
}

/**
 * 三种书籍状态的专用色：灰蓝 / 蓝 / 紫。
 * 刻意避开绿色、红色、黄色（黄色留给全站强调色，不再表示状态）。
 */
export const VISIBILITY_TONES: Record<Visibility, VisibilityTone> = {
  private: {
    text: 'text-[#9AA4B2]',
    border: 'border-[#9AA4B2]/30',
    borderStrong: 'border-[#9AA4B2]/60',
    bg: 'bg-[#9AA4B2]/10',
  },
  group: {
    text: 'text-[#7FB5FF]',
    border: 'border-[#7FB5FF]/30',
    borderStrong: 'border-[#7FB5FF]/60',
    bg: 'bg-[#7FB5FF]/10',
  },
  shared: {
    text: 'text-[#C4A7FF]',
    border: 'border-[#C4A7FF]/30',
    borderStrong: 'border-[#C4A7FF]/60',
    bg: 'bg-[#C4A7FF]/10',
  },
}
