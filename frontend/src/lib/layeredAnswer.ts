/** 大题分层作答：固定三层（一级 / 二级 / 三级）的嵌套结构，最多往下分两层。 */

export type LayeredLevel = 1 | 2 | 3

export interface Level3Node {
  id: string
  content: string
}

export interface Level2Node {
  id: string
  content: string
  children: Level3Node[]
}

export interface Level1Node {
  id: string
  content: string
  children: Level2Node[]
}

export type LayeredNode = Level1Node | Level2Node | Level3Node

const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩']

let idSeed = 0

export function newLayeredId(): string {
  idSeed += 1
  return `n${idSeed.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

export function blankLevel3(): Level3Node {
  return { id: newLayeredId(), content: '' }
}

export function blankLevel2(): Level2Node {
  return { id: newLayeredId(), content: '', children: [] }
}

export function blankLevel1(): Level1Node {
  return { id: newLayeredId(), content: '', children: [] }
}

export function numberToken(level: LayeredLevel, index: number): string {
  if (level === 1) return `${index}.`
  if (level === 2) return `(${index})`
  return index <= 10 ? CIRCLED[index - 1] : `${index})`
}

function isEmptySubtree(node: Level1Node | Level2Node | Level3Node): boolean {
  if (node.content.trim()) return false
  const children = (node as Level1Node | Level2Node).children
  return !children || children.every((child) => isEmptySubtree(child))
}

function formatLine(level: LayeredLevel, index: number, content: string): string {
  const pad = '  '.repeat(level - 1)
  const token = numberToken(level, index)
  return content ? `${pad}${token} ${content}` : `${pad}${token}`
}

/** 提交给 AI 的规范文本：一级无缩进、二级 2 空格、三级 4 空格，空节点整枝跳过。 */
export function serializeLayered(roots: Level1Node[]): string {
  const lines: string[] = []
  let index1 = 0
  for (const root of roots) {
    if (isEmptySubtree(root)) continue
    index1 += 1
    lines.push(formatLine(1, index1, root.content))
    let index2 = 0
    for (const mid of root.children) {
      if (isEmptySubtree(mid)) continue
      index2 += 1
      lines.push(formatLine(2, index2, mid.content))
      let index3 = 0
      for (const leaf of mid.children) {
        if (!leaf.content.trim()) continue
        index3 += 1
        lines.push(formatLine(3, index3, leaf.content))
      }
    }
  }
  return lines.join('\n')
}

const TOKEN_RE = /^(?:\d+\.|[(（]\d+[)）]|[①-⑳]|\d+\)|•)[ \t]*/

function indentWidth(line: string): number {
  let width = 0
  for (const ch of line) {
    if (ch === ' ') width += 1
    else if (ch === '\t') width += 2
    else break
  }
  return width
}

/** 纯文本 → 树。按行首缩进识别层级，行首编号（1. / (1) / ①）只作为标记剥掉。 */
export function parseLayered(text: string): Level1Node[] {
  const lines = (text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => line.trim().length > 0)
  if (lines.length === 0) return []

  const hasTokens = lines.some((line) => TOKEN_RE.test(line.slice(indentWidth(line))))
  const roots: Level1Node[] = []
  let current1: Level1Node | null = null
  let current2: Level2Node | null = null
  let last: LayeredNode | null = null

  for (const line of lines) {
    const indent = indentWidth(line)
    const body = line.slice(indent).trimEnd()
    let content = body
    let isNodeStart = !hasTokens

    if (hasTokens) {
      const match = body.match(TOKEN_RE)
      if (match) {
        content = body.slice(match[0].length)
        isNodeStart = true
      }
    }

    if (!isNodeStart) {
      if (last) last.content += `\n${body}`
      continue
    }

    let level: LayeredLevel = 1
    if (indent >= 2) level = 2
    if (indent >= 4) level = 3

    if (level === 1) {
      const node: Level1Node = { id: newLayeredId(), content, children: [] }
      roots.push(node)
      current1 = node
      current2 = null
      last = node
      continue
    }

    if (!current1) {
      current1 = { id: newLayeredId(), content: '', children: [] }
      roots.push(current1)
    }

    if (level === 2) {
      const node: Level2Node = { id: newLayeredId(), content, children: [] }
      current1.children.push(node)
      current2 = node
      last = node
      continue
    }

    if (!current2) {
      current2 = { id: newLayeredId(), content: '', children: [] }
      current1.children.push(current2)
    }
    const node: Level3Node = { id: newLayeredId(), content }
    current2.children.push(node)
    last = node
  }

  return roots
}

export function countLayeredChars(roots: Level1Node[]): number {
  let total = 0
  for (const root of roots) {
    total += root.content.length
    for (const mid of root.children) {
      total += mid.content.length
      for (const leaf of mid.children) total += leaf.content.length
    }
  }
  return total
}

export function countLayeredTextChars(text: string): number {
  return countLayeredChars(parseLayered(text))
}

export interface LayeredLocation {
  level: LayeredLevel
  node: LayeredNode
  root: Level1Node
  mid?: Level2Node
}

export function locateLayered(roots: Level1Node[], id: string): LayeredLocation | null {
  for (const root of roots) {
    if (root.id === id) return { level: 1, node: root, root }
    for (const mid of root.children) {
      if (mid.id === id) return { level: 2, node: mid, root, mid }
      for (const leaf of mid.children) {
        if (leaf.id === id) return { level: 3, node: leaf, root, mid }
      }
    }
  }
  return null
}

export function updateLayeredContent(roots: Level1Node[], id: string, content: string): Level1Node[] {
  return roots.map((root) => {
    if (root.id === id) return { ...root, content }
    let children = root.children
    let changed = false
    children = children.map((mid) => {
      if (mid.id === id) {
        changed = true
        return { ...mid, content }
      }
      let leaves = mid.children
      let leafChanged = false
      leaves = leaves.map((leaf) => {
        if (leaf.id !== id) return leaf
        leafChanged = true
        return { ...leaf, content }
      })
      if (!leafChanged) return mid
      changed = true
      return { ...mid, children: leaves }
    })
    if (!changed) return root
    return { ...root, children }
  })
}

export function removeLayeredNode(roots: Level1Node[], id: string): Level1Node[] {
  return roots
    .filter((root) => root.id !== id)
    .map((root) => {
      const children = root.children
        .filter((mid) => mid.id !== id)
        .map((mid) => {
          if (!mid.children.some((leaf) => leaf.id === id)) return mid
          return { ...mid, children: mid.children.filter((leaf) => leaf.id !== id) }
        })
      return { ...root, children }
    })
}
