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
