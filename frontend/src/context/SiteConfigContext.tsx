import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { api } from '../lib/api'
import type { PublicSiteConfig } from '../types'

const DEFAULT_CONFIG: PublicSiteConfig = {
  site_name: '汐珀学习',
  site_subtitle: '自托管多模态 AI 刷题与题库平台',
  site_home_url: '',
  site_home_label: '',
  captcha_enabled: false,
  invite_required: false,
  admin_enabled: true,
  upload_limits: {
    max_request_mb: 100,
    max_pages_per_task: 60,
    max_images_per_task: 50,
    recommended_chunk_pages: 15,
    supported_extensions: [
      '.pdf',
      '.docx',
      '.txt',
      '.md',
      '.jpg',
      '.jpeg',
      '.png',
      '.webp',
      '.bmp',
      '.zip',
      '.7z',
      '.rar',
    ],
  },
  version: '1.0.0',
}

interface SiteConfigContextValue {
  config: PublicSiteConfig
  loaded: boolean
  refreshConfig: () => Promise<void>
}

const SiteConfigContext = createContext<SiteConfigContextValue>({
  config: DEFAULT_CONFIG,
  loaded: false,
  refreshConfig: async () => undefined,
})

export function SiteConfigProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<PublicSiteConfig>(DEFAULT_CONFIG)
  const [loaded, setLoaded] = useState(false)

  const refreshConfig = async () => {
    try {
      const remote = await api.publicConfig()
      if (!remote) return
      const merged: PublicSiteConfig = {
        ...DEFAULT_CONFIG,
        ...remote,
        upload_limits: {
          ...DEFAULT_CONFIG.upload_limits,
          ...(remote.upload_limits ?? {}),
        },
      }
      setConfig(merged)
      if (merged.site_name) document.title = merged.site_name
    } catch {
      /* 后端未升级或离线时沿用默认开源配置 */
    }
  }

  useEffect(() => {
    let alive = true
    api
      .publicConfig()
      .then((remote) => {
        if (!alive || !remote) return
        const merged: PublicSiteConfig = {
          ...DEFAULT_CONFIG,
          ...remote,
          upload_limits: {
            ...DEFAULT_CONFIG.upload_limits,
            ...(remote.upload_limits ?? {}),
          },
        }
        setConfig(merged)
        if (merged.site_name) {
          document.title = merged.site_name
        }
      })
      .catch(() => {
        /* 后端未升级或离线时沿用默认开源配置 */
      })
      .finally(() => {
        if (alive) setLoaded(true)
      })
    return () => {
      alive = false
    }
  }, [])

  return (
    <SiteConfigContext.Provider value={{ config, loaded, refreshConfig }}>
      {children}
    </SiteConfigContext.Provider>
  )
}

export function useSiteConfig(): SiteConfigContextValue {
  return useContext(SiteConfigContext)
}
