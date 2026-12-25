/** 填空题智能判分：宽松但不放水。仅用于决定 is_correct，不改变标准答案。 */

function stripParenthetical(input: string): string {
  // 反复剥离中英文括号内的补充说明（支持一层嵌套）
  let text = input
  for (let i = 0; i < 3; i += 1) {
    const next = text.replace(/[（(][^（）()]*[）)]/g, '')
    if (next === text) break
    text = next
  }
  return text
}

function normalizePart(input: string): string {
  let text = (input || '').normalize('NFKC')
  text = stripParenthetical(text)
  text = text.replace(/[\u200B-\u200D\uFEFF]/g, '')
  text = text.replace(/\s+/g, '')
  text = text.toLowerCase()
  // 统一引号、破折号与常见分隔噪声
  text = text.replace(/[“”"'′‘’·—–\-]/g, '')
  // 去掉首尾标点（不删中间小数点、连字符等语义字符）
  text = text.replace(/^[，,。.；;：:、!！?？]+/, '').replace(/[，,。.；;：:、!！?？]+$/, '')
  return text
}

function splitBlanks(input: string): string[] {
  // NFKC 会把全角；转成半角;，两种都接受
  return input.split(/[;；]/).map(normalizePart)
}

export function isAnswerMatch(userInput: string, standardAnswer: string): boolean {
  const expectedParts = splitBlanks(standardAnswer)
  const actualParts = splitBlanks(userInput)
  if (expectedParts.length > 1 || actualParts.length > 1) {
    if (expectedParts.length !== actualParts.length) {
      // 多空题若用户用空格/逗号分隔，再尝试整体比较一次
      return normalizePart(standardAnswer) === normalizePart(userInput)
    }
    return expectedParts.every((part, index) => part === actualParts[index])
  }
  return normalizePart(standardAnswer) === normalizePart(userInput)
}

export function optionLetter(index: number): string {
  return String.fromCharCode(65 + index)
}

export function stripOptionPrefix(option: string): string {
  return option.replace(/^\s*[A-Ha-h]\s*[.、．:：)\]]\s*/, '').trim()
}

export function answerLetters(answer: string): string[] {
  const matches = (answer || '').toUpperCase().match(/[A-H]/g) ?? []
  return Array.from(new Set(matches)).sort()
}

export function answerLetter(answer: string): string {
  return answerLetters(answer)[0] ?? (answer || '').trim()
}

export function isChoiceAnswerMatch(userInput: string, standardAnswer: string): boolean {
  const actual = answerLetters(userInput)
  const expected = answerLetters(standardAnswer)
  return actual.length === expected.length && actual.every((letter, index) => letter === expected[index])
}

export function toggleChoiceLetter(current: string, letter: string): string {
  const set = new Set(answerLetters(current))
  if (set.has(letter)) set.delete(letter)
  else set.add(letter)
  return Array.from(set).sort().join('')
}

const PINNED_OPTION_RE = /^(?:以上(?:都|均|全|皆)|上述(?:都|均|全|皆)|all of the above|none of the above)/i
const CROSS_REF_OPTION_RE = /(?:[A-H]\s*[和与及、,，/]\s*[A-H]|选\s*[A-H]|both\s+[A-H]\s+and\s+[A-H])/i

/** 随机打乱选择题选项顺序并同步重映射标准答案字母；含跨选项引用（如“A和B”）时保持原序，“以上均…”固定置底。 */
export function shuffleChoiceOptions(
  options: string[],
  answer: string,
): { options: string[]; answer: string } {
  if (options.length < 2) return { options, answer }
  const entries = options.map((opt, index) => ({
    origLetter: optionLetter(index),
    text: stripOptionPrefix(opt),
  }))
  if (entries.some((entry) => CROSS_REF_OPTION_RE.test(entry.text))) {
    return { options, answer }
  }
  const movable = entries.filter((entry) => !PINNED_OPTION_RE.test(entry.text))
  const pinned = entries.filter((entry) => PINNED_OPTION_RE.test(entry.text))
  if (movable.length < 2) return { options, answer }
  for (let i = movable.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[movable[i], movable[j]] = [movable[j], movable[i]]
  }
  const reordered = [...movable, ...pinned]
  const letterMap = new Map<string, string>()
  const nextOptions = reordered.map((entry, idx) => {
    const nextLetter = optionLetter(idx)
    letterMap.set(entry.origLetter, nextLetter)
    return `${nextLetter}. ${entry.text}`
  })
  const origLetters = answerLetters(answer)
  const nextAnswer =
    origLetters.length > 0
      ? origLetters
          .map((letter) => letterMap.get(letter) ?? letter)
          .sort()
          .join('')
      : answer
  return { options: nextOptions, answer: nextAnswer }
}
