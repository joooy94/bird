import AMapLoader from '@amap/amap-jsapi-loader'

let amapPromise: Promise<any> | null = null

function resolveAmapKey(): string {
  const key = (import.meta.env.VITE_AMAP_KEY as string | undefined)?.trim()
  if (!key) {
    throw new Error('VITE_AMAP_KEY 未配置')
  }
  return key
}

function applySecurityConfig(): void {
  const securityJsCode = (import.meta.env.VITE_AMAP_SECURITY_JS_CODE as string | undefined)?.trim()
  if (!securityJsCode) return
  ;(window as any)._AMapSecurityConfig = { securityJsCode }
}

export function loadAmap(): Promise<any> {
  if (amapPromise) return amapPromise

  const key = resolveAmapKey()
  applySecurityConfig()
  amapPromise = AMapLoader.load({
    key,
    version: '2.0',
    plugins: ['AMap.Scale', 'AMap.ToolBar']
  }).catch((err) => {
    amapPromise = null
    throw err
  })
  return amapPromise
}
