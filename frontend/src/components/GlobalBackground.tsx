import { useEffect, useRef, useState } from 'react'

// 本地静态图：不再依赖 Unsplash 网络，国内/断网时也不会只剩纯黑底色。
const BG_IMAGES = [
  '/bg/01.webp',
  '/bg/02.webp',
  '/bg/03.webp',
  '/bg/04.webp',
  '/bg/05.webp',
  '/bg/06.webp',
  '/bg/07.webp',
  '/bg/08.webp',
]

const LAST_KEY = 'bioquiz.background.last'

function pickIndex(exclude?: number): number {
  if (BG_IMAGES.length <= 1) return 0
  let index = Math.floor(Math.random() * BG_IMAGES.length)
  while (index === exclude) index = Math.floor(Math.random() * BG_IMAGES.length)
  return index
}

function readLastIndex(): number | undefined {
  try {
    const raw = window.sessionStorage.getItem(LAST_KEY)
    if (raw === null) return undefined
    const parsed = Number.parseInt(raw, 10)
    return Number.isInteger(parsed) && parsed >= 0 && parsed < BG_IMAGES.length ? parsed : undefined
  } catch {
    return undefined
  }
}

export function GlobalBackground() {
  const [index, setIndex] = useState(() => pickIndex(readLastIndex()))
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const failedRef = useRef<Set<number>>(new Set())

  useEffect(() => {
    setLoaded(false)
    try {
      window.sessionStorage.setItem(LAST_KEY, String(index))
    } catch {
      /* 浏览器禁用 sessionStorage 时只影响“不重复”记忆 */
    }
    const image = imgRef.current
    if (image?.complete && image.naturalWidth > 0) setLoaded(true)
  }, [index])

  function handleError() {
    failedRef.current.add(index)
    const remaining = BG_IMAGES.map((_, candidate) => candidate).filter((candidate) => !failedRef.current.has(candidate))
    if (!remaining.length) {
      setFailed(true)
      return
    }
    setIndex(remaining[Math.floor(Math.random() * remaining.length)])
  }

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#0B0E11]">
      {/* 图片解码前的占位：深蓝灰渐变，避免首屏/失败时呈现纯黑 */}
      <div className="absolute inset-0 bg-[linear-gradient(180deg,#1B2634_0%,#0E1319_55%,#0B0E11_100%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_25%,rgba(61,66,78,0.35),transparent_58%)]" />
      {!failed ? (
        <img
          key={index}
          ref={imgRef}
          src={BG_IMAGES[index]}
          alt=""
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={handleError}
          className={`h-full w-full object-cover brightness-[0.62] saturate-[0.85] transition-opacity duration-700 ${loaded ? 'opacity-100' : 'opacity-0'}`}
        />
      ) : null}
      <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-black/20 to-black/60" />
    </div>
  )
}
