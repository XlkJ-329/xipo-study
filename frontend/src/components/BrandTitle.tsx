import { motion } from 'framer-motion'
import { useSiteConfig } from '../context/SiteConfigContext'

export function BrandTitle({
  className = '',
  title,
}: {
  className?: string
  title?: string
}) {
  const { config } = useSiteConfig()
  const label = (title ?? config.site_name ?? '汐珀学习').trim() || '汐珀学习'
  const characters = Array.from(label)

  return (
    <h1 aria-label={label} className={`flex items-baseline justify-center ${className}`}>
      {characters.map((character, index) => (
        <motion.span
          key={`${character}-${index}`}
          aria-hidden
          initial={{ opacity: 0, y: 9, filter: 'blur(4px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          transition={{ duration: 0.6, delay: 0.08 + index * 0.075, ease: [0.22, 1, 0.36, 1] }}
          className="brand-sheen inline-block"
        >
          {character}
        </motion.span>
      ))}
    </h1>
  )
}
