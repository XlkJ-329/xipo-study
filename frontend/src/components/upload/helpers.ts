import { ApiError } from '../../lib/api'
import type { SourceRef, UploadStage, UploadStatus } from '../../types'

export const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'bmp'])
export const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z'])
export const DOC_EXTS = new Set(['pdf', 'docx', 'txt', 'md', 'markdown'])

export const STATUS_LABEL: Record<UploadStatus, string> = {
  queued: '排队中',
  extracting: '解压解析中',
  processing: 'AI 处理中',
  review_ready: '待审核',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

export const STAGE_LABEL: Record<UploadStage, string> = {
  queued: '排队等待资源',
  extracting: '解压与提取文档',
  transcribing: '逐页识别/提取文本',
  slicing: '分块切题整理',
  generating: '按知识点智能出题',
  enriching: '补全答案与解析',
  verifying: 'AI 独立交叉复核',
  review_ready: '处理完成，待审核入库',
  completed: '已入库',
  failed: '任务失败',
  cancelled: '已取消',
}

export function extensionOf(name: string): string {
  const index = name.lastIndexOf('.')
  return index >= 0 ? name.slice(index + 1).toLowerCase() : ''
}

export function isArchive(file: File): boolean {
  return ARCHIVE_EXTS.has(extensionOf(file.name))
}

export function isImage(file: File): boolean {
  return IMAGE_EXTS.has(extensionOf(file.name))
}

export function isDoc(file: File): boolean {
  return DOC_EXTS.has(extensionOf(file.name))
}

export function isPageSource(file: File): boolean {
  return isImage(file) || isDoc(file)
}

export function fileKey(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}

export function formatCountdown(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

export function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error && error.message) return error.message
  return '操作失败，请稍后重试'
}

/** 解析页码区间（如 "1-30" 或 "1-15,20-35"），返回有效去重页数或错误提示。 */
export function parsePageRange(
  raw: string,
  totalPages: number,
): { valid: boolean; count: number; error?: string } {
  const text = raw.trim()
  if (!text) return { valid: true, count: totalPages }
  const pages = new Set<number>()
  const parts = text.split(/[,，]/).map((part) => part.trim()).filter(Boolean)
  if (!parts.length) return { valid: true, count: totalPages }
  for (const part of parts) {
    const range = part.match(/^(\d+)\s*[-~–—]\s*(\d+)$/)
    if (range) {
      const start = Number(range[1])
      const end = Number(range[2])
      if (start < 1 || end < start || (totalPages > 0 && end > totalPages)) {
        return {
          valid: false,
          count: 0,
          error: `页码范围「${part}」无效（总页数 ${totalPages}）`,
        }
      }
      if (end - start > 500) {
        return { valid: false, count: 0, error: `单段区间「${part}」过大，请分批处理` }
      }
      for (let p = start; p <= end; p += 1) pages.add(p)
      continue
    }
    if (/^\d+$/.test(part)) {
      const page = Number(part)
      if (page < 1 || (totalPages > 0 && page > totalPages)) {
        return { valid: false, count: 0, error: `页码「${part}」超出范围（1~${totalPages}）` }
      }
      pages.add(page)
      continue
    }
    return { valid: false, count: 0, error: `无法解析页码格式「${part}」，示例：1-30 或 1-15,20-25` }
  }
  return { valid: true, count: pages.size }
}

export function parseSourceRef(raw: SourceRef | string | null | undefined): SourceRef | null {
  if (!raw) return null
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return null
    try {
      const parsed = JSON.parse(trimmed) as Partial<SourceRef>
      if (parsed && (Array.isArray(parsed.pages) || typeof parsed.excerpt === 'string')) {
        return {
          pages: Array.isArray(parsed.pages) ? parsed.pages.filter((n) => typeof n === 'number') : [],
          excerpt: typeof parsed.excerpt === 'string' ? parsed.excerpt.trim() : '',
        }
      }
    } catch {
      return { pages: [], excerpt: trimmed }
    }
    return null
  }
  const pages = Array.isArray(raw.pages) ? raw.pages.filter((n) => typeof n === 'number') : []
  const excerpt = typeof raw.excerpt === 'string' ? raw.excerpt.trim() : ''
  if (!pages.length && !excerpt) return null
  return { pages, excerpt }
}
