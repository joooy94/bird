import { gsap } from 'gsap'
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { SpotSummary } from '../types'

export type GlobeView = 'globe' | 'flat'
export type GlobePreset = 'national' | 'east' | 'southwest' | 'northeast'
export type WeatherLayer = 'off' | 'clouds_new' | 'precipitation_new' | 'temp_new' | 'wind_new'

type GlobeMapProps = {
  month: number
  filter: 'all' | 'migrant' | 'resident' | 'wetland'
  spots: SpotSummary[]
  selectedSpotId?: string | null
  view: GlobeView
  weatherLayer?: WeatherLayer
  focusPreset?: GlobePreset
  focusSeq?: number
  onSpotSelect?: (spotId: string) => void
  onSpotDeselect?: () => void
  onViewChange?: (view: GlobeView) => void
}

type Runtime = {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  renderer: THREE.WebGLRenderer
  controls: OrbitControls
  planetGroup: THREE.Group
  globeMesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>
  rimMesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>
  oceanMesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>
  weatherMesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>
  rimMaterial: THREE.ShaderMaterial
  oceanMaterial: THREE.ShaderMaterial
  weatherMaterial: THREE.MeshBasicMaterial
  weatherTexture: THREE.Texture | null
  sunLight: THREE.DirectionalLight
  moonLight: THREE.DirectionalLight
  hotspotGroup: THREE.Group
  routeGroup: THREE.Group
  seasonGlowGroup: THREE.Group
  dustGroup: THREE.Group
  birdFlockGroup: THREE.Group
  starField: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>
  spaceDome: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>
  routeMaterials: THREE.ShaderMaterial[]
  raycaster: THREE.Raycaster
  pointer: THREE.Vector2
  container: HTMLDivElement
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() || 'http://localhost:8000'
const WEATHER_TILE_ZOOM = 2
const WEATHER_TILE_SIZE = 256
const WEATHER_LAYER_OPACITY: Record<Exclude<WeatherLayer, 'off'>, number> = {
  clouds_new: 0.46,
  precipitation_new: 0.56,
  temp_new: 0.42,
  wind_new: 0.38
}
// Keep weather shell clearly above displaced terrain surface.
const WEATHER_SHELL_RADIUS = 1.19

const TYPE_COLOR: Record<'migrant' | 'resident' | 'wetland', { base: string; glow: string }> = {
  migrant: { base: '#5A7A4A', glow: '#90EE90' },
  resident: { base: '#C07820', glow: '#FFD700' },
  wetland: { base: '#3D7A72', glow: '#40E0D0' }
}

const PRESET_LOOK_AT: Record<GlobePreset, { lng: number; lat: number; distance: number; targetFactor: number }> = {
  national: { lng: 104, lat: 35, distance: 1.95, targetFactor: 0.82 },
  east: { lng: 121, lat: 31.5, distance: 1.55, targetFactor: 0.9 },
  southwest: { lng: 101.5, lat: 27.5, distance: 1.62, targetFactor: 0.9 },
  northeast: { lng: 126, lat: 46, distance: 1.6, targetFactor: 0.9 }
}

type MigrationRouteTemplate = {
  id: string
  color: string
  speed: number
  months: number[]
  points: Array<[number, number]>
}

const MIGRATION_ROUTES: MigrationRouteTemplate[] = [
  {
    id: 'spring-east',
    color: '#8ef2cb',
    speed: 0.36,
    months: [2, 3, 4, 5],
    points: [
      [111.8, 21.5],
      [116.6, 26.7],
      [121.4, 33.2],
      [123.7, 39.3],
      [127.5, 46.3]
    ]
  },
  {
    id: 'spring-west',
    color: '#9cdab0',
    speed: 0.31,
    months: [2, 3, 4, 5],
    points: [
      [98.2, 23.8],
      [101.6, 28.2],
      [103.8, 33.4],
      [109.5, 39.8],
      [117.6, 44.2]
    ]
  },
  {
    id: 'autumn-east',
    color: '#f4c37e',
    speed: 0.38,
    months: [8, 9, 10, 11],
    points: [
      [127.5, 46.3],
      [123.8, 41.8],
      [120.5, 36.9],
      [116.2, 30.9],
      [111.8, 21.5]
    ]
  },
  {
    id: 'autumn-west',
    color: '#efaa6a',
    speed: 0.32,
    months: [8, 9, 10, 11],
    points: [
      [118, 44.5],
      [111.5, 39.5],
      [105, 34.2],
      [102.4, 29.1],
      [98.2, 23.8]
    ]
  }
]

const SEASON_GLOW_BY_MONTH: Record<number, Array<{ lng: number; lat: number; size: number; color: string; opacity: number }>> = {
  1: [{ lng: 112, lat: 23.8, size: 0.42, color: '#7dc9ff', opacity: 0.22 }],
  2: [{ lng: 114, lat: 26.5, size: 0.48, color: '#84e7c5', opacity: 0.28 }],
  3: [
    { lng: 119, lat: 30.5, size: 0.58, color: '#9ae9bf', opacity: 0.32 },
    { lng: 113, lat: 25.5, size: 0.44, color: '#91dbaf', opacity: 0.26 }
  ],
  4: [
    { lng: 121.5, lat: 33.2, size: 0.62, color: '#9ff0bf', opacity: 0.36 },
    { lng: 116.5, lat: 28.5, size: 0.48, color: '#89dfb1', opacity: 0.28 }
  ],
  5: [{ lng: 124, lat: 40.5, size: 0.58, color: '#9cd7ff', opacity: 0.3 }],
  6: [{ lng: 124.5, lat: 45.2, size: 0.52, color: '#88cfff', opacity: 0.28 }],
  7: [{ lng: 117, lat: 39, size: 0.36, color: '#8dd9ff', opacity: 0.2 }],
  8: [{ lng: 121, lat: 42, size: 0.52, color: '#f0cc86', opacity: 0.28 }],
  9: [
    { lng: 125, lat: 46.5, size: 0.58, color: '#f4c88f', opacity: 0.34 },
    { lng: 119, lat: 39, size: 0.45, color: '#efb779', opacity: 0.25 }
  ],
  10: [
    { lng: 116, lat: 33, size: 0.5, color: '#f1b678', opacity: 0.3 },
    { lng: 110, lat: 26, size: 0.42, color: '#e59b62', opacity: 0.24 }
  ],
  11: [{ lng: 107, lat: 24.5, size: 0.45, color: '#dca06b', opacity: 0.23 }],
  12: [{ lng: 112, lat: 22.5, size: 0.4, color: '#7dbbe8', opacity: 0.2 }]
}

function wrapMonthDistance(a: number, b: number): number {
  const d = Math.abs(a - b)
  return Math.min(d, 12 - d)
}

function routeIntensity(month: number, activeMonths: number[]): number {
  if (activeMonths.includes(month)) return 1
  let best = 12
  for (const active of activeMonths) {
    best = Math.min(best, wrapMonthDistance(month, active))
  }
  if (best === 1) return 0.35
  if (best === 2) return 0.14
  return 0
}

function createGlowSpriteTexture(color: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const g = ctx.createRadialGradient(128, 128, 10, 128, 128, 120)
    g.addColorStop(0, `${color}cc`)
    g.addColorStop(0.45, `${color}66`)
    g.addColorStop(1, `${color}00`)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 256, 256)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

function createStarDotTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 26)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(0.5, 'rgba(240,248,255,0.82)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 64, 64)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

function createBirdSpriteTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = 'rgba(30, 48, 44, 0.95)'
    ctx.beginPath()
    ctx.moveTo(8, 40)
    ctx.quadraticCurveTo(24, 20, 46, 34)
    ctx.quadraticCurveTo(64, 46, 82, 34)
    ctx.quadraticCurveTo(104, 20, 120, 40)
    ctx.quadraticCurveTo(96, 32, 78, 42)
    ctx.quadraticCurveTo(64, 48, 50, 42)
    ctx.quadraticCurveTo(30, 31, 8, 40)
    ctx.closePath()
    ctx.fill()
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.needsUpdate = true
  return texture
}

function createSpaceDomeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 2048
  canvas.height = 1024
  const ctx = canvas.getContext('2d')
  if (!ctx) return new THREE.CanvasTexture(canvas)

  const bg = ctx.createLinearGradient(0, 0, 0, canvas.height)
  bg.addColorStop(0, '#132f3e')
  bg.addColorStop(0.46, '#1b4251')
  bg.addColorStop(0.78, '#254f4f')
  bg.addColorStop(1, '#2e5949')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  const hazePalette = ['rgba(122,198,177,0.16)', 'rgba(191,215,166,0.14)', 'rgba(241,196,129,0.12)']
  for (let i = 0; i < 20; i += 1) {
    const x = Math.random() * canvas.width
    const y = Math.random() * canvas.height
    const radius = 140 + Math.random() * 360
    const g = ctx.createRadialGradient(x, y, 0, x, y, radius)
    const color = hazePalette[i % hazePalette.length]
    g.addColorStop(0, color)
    g.addColorStop(0.5, color.replace(/0\.\d+\)/, '0.08)'))
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = g
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2)
  }

  const horizon = ctx.createLinearGradient(0, canvas.height * 0.58, 0, canvas.height * 0.96)
  horizon.addColorStop(0, 'rgba(251, 221, 166, 0.04)')
  horizon.addColorStop(1, 'rgba(251, 221, 166, 0.22)')
  ctx.fillStyle = horizon
  ctx.fillRect(0, canvas.height * 0.52, canvas.width, canvas.height * 0.48)

  const band = ctx.createLinearGradient(0, canvas.height * 0.4, canvas.width, canvas.height * 0.64)
  band.addColorStop(0, 'rgba(164,224,197,0.06)')
  band.addColorStop(0.45, 'rgba(214,235,187,0.12)')
  band.addColorStop(1, 'rgba(246,197,133,0.08)')
  ctx.strokeStyle = band
  ctx.lineWidth = 130
  ctx.beginPath()
  ctx.moveTo(-40, canvas.height * 0.34)
  ctx.bezierCurveTo(
    canvas.width * 0.28,
    canvas.height * 0.56,
    canvas.width * 0.62,
    canvas.height * 0.48,
    canvas.width + 30,
    canvas.height * 0.68
  )
  ctx.stroke()

  for (let i = 0; i < 2400; i += 1) {
    const x = Math.random() * canvas.width
    const y = Math.random() * canvas.height
    const alpha = 0.05 + Math.random() * 0.22
    const size = Math.random() < 0.12 ? 1.6 : 1
    ctx.fillStyle = `rgba(228,245,233,${alpha})`
    ctx.fillRect(x, y, size, size)
  }

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.needsUpdate = true
  return texture
}

function disposeGroup(group: THREE.Group) {
  for (const child of group.children) {
    child.traverse((obj: THREE.Object3D) => {
      const mesh = obj as THREE.Mesh
      if (mesh.geometry) mesh.geometry.dispose?.()
      const material = (mesh.material as THREE.Material | THREE.Material[] | undefined)
      if (Array.isArray(material)) {
        material.forEach((m) => {
          const maybeMap = m as THREE.Material & { map?: THREE.Texture }
          maybeMap.map?.dispose?.()
          m.dispose?.()
        })
      } else {
        const maybeMap = material as (THREE.Material & { map?: THREE.Texture }) | undefined
        maybeMap?.map?.dispose?.()
        material?.dispose?.()
      }
    })
  }
  group.clear()
}

function mercatorVFromLat(lat: number): number {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat))
  const rad = (clamped * Math.PI) / 180
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2
}

async function fetchWeatherTileBitmap(
  layer: Exclude<WeatherLayer, 'off'>,
  z: number,
  x: number,
  y: number,
  signal: AbortSignal
): Promise<ImageBitmap | null> {
  const url = `${API_BASE}/api/weather/tiles/${layer}/${z}/${x}/${y}.png`
  const response = await fetch(url, { signal })
  if (!response.ok) return null
  const blob = await response.blob()
  if (!blob.size) return null
  return createImageBitmap(blob)
}

async function buildWeatherTexture(
  layer: Exclude<WeatherLayer, 'off'>,
  signal: AbortSignal
): Promise<THREE.CanvasTexture | null> {
  const zoom = WEATHER_TILE_ZOOM
  const tileCount = 2 ** zoom
  const sourceCanvas = document.createElement('canvas')
  sourceCanvas.width = WEATHER_TILE_SIZE * tileCount
  sourceCanvas.height = WEATHER_TILE_SIZE * tileCount
  const srcCtx = sourceCanvas.getContext('2d')
  if (!srcCtx) return null

  const jobs: Array<Promise<void>> = []
  for (let x = 0; x < tileCount; x += 1) {
    for (let y = 0; y < tileCount; y += 1) {
      jobs.push(
        (async () => {
          const bitmap = await fetchWeatherTileBitmap(layer, zoom, x, y, signal)
          if (!bitmap || signal.aborted) return
          srcCtx.drawImage(bitmap, x * WEATHER_TILE_SIZE, y * WEATHER_TILE_SIZE, WEATHER_TILE_SIZE, WEATHER_TILE_SIZE)
          bitmap.close()
        })()
      )
    }
  }
  await Promise.all(jobs)
  if (signal.aborted) return null

  const weatherCanvas = document.createElement('canvas')
  weatherCanvas.width = 2048
  weatherCanvas.height = 1024
  const weatherCtx = weatherCanvas.getContext('2d')
  if (!weatherCtx) return null

  // Reproject from WebMercator tile mosaic to equirectangular texture for sphere mapping.
  for (let y = 0; y < weatherCanvas.height; y += 1) {
    const v = y / weatherCanvas.height
    const lat = 90 - v * 180
    const sourceV = mercatorVFromLat(lat)
    const srcY = Math.max(0, Math.min(sourceCanvas.height - 1, Math.floor(sourceV * sourceCanvas.height)))
    weatherCtx.drawImage(
      sourceCanvas,
      0,
      srcY,
      sourceCanvas.width,
      1,
      0,
      y,
      weatherCanvas.width,
      1
    )
  }

  const texture = new THREE.CanvasTexture(weatherCanvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.repeat.set(1, 1)
  texture.needsUpdate = true
  return texture
}

function lngLatToVector3(lng: number, lat: number, radius = 1): THREE.Vector3 {
  const phi = (90 - lat) * (Math.PI / 180)
  const theta = (lng + 180) * (Math.PI / 180)
  const x = radius * Math.sin(phi) * Math.cos(theta)
  const y = radius * Math.cos(phi)
  const z = -radius * Math.sin(phi) * Math.sin(theta)
  return new THREE.Vector3(x, y, z)
}

function lngLatToFlat(lng: number, lat: number): THREE.Vector3 {
  const x = (lng - 103.5) / 35
  const y = (lat - 35) / 20
  return new THREE.Vector3(x, y, 0)
}

type GeoPosition = [number, number]
type GeoRing = GeoPosition[]
type GeoPolygon = GeoRing[]

type GeoGeometry =
  | { type: 'Polygon'; coordinates: GeoPolygon }
  | { type: 'MultiPolygon'; coordinates: GeoPolygon[] }

type GeoFeature = {
  type: 'Feature'
  properties?: { name?: string }
  geometry: GeoGeometry
}

type GeoFeatureCollection = {
  type: 'FeatureCollection'
  features: GeoFeature[]
}

type ChinaFeatureCollection = GeoFeatureCollection

const FALLBACK_CHINA_POINTS: Array<[number, number]> = [
  [0.24, 0.56],
  [0.28, 0.49],
  [0.35, 0.44],
  [0.42, 0.39],
  [0.49, 0.36],
  [0.58, 0.33],
  [0.66, 0.35],
  [0.73, 0.4],
  [0.79, 0.47],
  [0.82, 0.55],
  [0.8, 0.61],
  [0.75, 0.64],
  [0.7, 0.69],
  [0.63, 0.71],
  [0.57, 0.76],
  [0.5, 0.77],
  [0.43, 0.73],
  [0.37, 0.75],
  [0.31, 0.69],
  [0.27, 0.64]
]

function lngLatToTextureXY(lng: number, lat: number, width: number, height: number) {
  return {
    x: ((lng + 180) / 360) * width,
    y: ((90 - lat) / 180) * height
  }
}

function traceFallbackChinaPath(ctx: CanvasRenderingContext2D, width: number, height: number) {
  ctx.beginPath()
  for (let i = 0; i < FALLBACK_CHINA_POINTS.length; i += 1) {
    const [nx, ny] = FALLBACK_CHINA_POINTS[i]
    const x = nx * width
    const y = ny * height
    if (i === 0) {
      ctx.moveTo(x, y)
    } else {
      ctx.lineTo(x, y)
    }
  }
  ctx.closePath()
}

function isGeoPosition(value: unknown): value is GeoPosition {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  )
}

function isGeoFeatureCollection(value: unknown): value is GeoFeatureCollection {
  if (!value || typeof value !== 'object') return false
  const data = value as { type?: unknown; features?: unknown }
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) return false
  return data.features.every((feature) => {
    if (!feature || typeof feature !== 'object') return false
    const f = feature as { type?: unknown; geometry?: unknown }
    if (f.type !== 'Feature' || !f.geometry || typeof f.geometry !== 'object') return false
    const geometry = f.geometry as { type?: unknown; coordinates?: unknown }
    if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') return false
    return Array.isArray(geometry.coordinates)
  })
}

function traceGeoRing(ctx: CanvasRenderingContext2D, ring: GeoRing, width: number, height: number) {
  if (!ring.length) return
  for (let i = 0; i < ring.length; i += 1) {
    const point = ring[i]
    if (!isGeoPosition(point)) continue
    const { x, y } = lngLatToTextureXY(point[0], point[1], width, height)
    if (i === 0) {
      ctx.moveTo(x, y)
    } else {
      ctx.lineTo(x, y)
    }
  }
  ctx.closePath()
}

function traceGeoPolygon(ctx: CanvasRenderingContext2D, polygon: GeoPolygon, width: number, height: number) {
  for (const ring of polygon) {
    traceGeoRing(ctx, ring, width, height)
  }
}

function traceChinaGeoPath(
  ctx: CanvasRenderingContext2D,
  geo: GeoFeatureCollection,
  width: number,
  height: number
) {
  ctx.beginPath()
  for (const feature of geo.features) {
    if (feature.geometry.type === 'Polygon') {
      traceGeoPolygon(ctx, feature.geometry.coordinates, width, height)
      continue
    }
    for (const polygon of feature.geometry.coordinates) {
      traceGeoPolygon(ctx, polygon, width, height)
    }
  }
}

function fillLngLatRect(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  west: number,
  east: number,
  south: number,
  north: number
) {
  const topLeft = lngLatToTextureXY(west, north, width, height)
  const bottomRight = lngLatToTextureXY(east, south, width, height)
  const x = Math.min(topLeft.x, bottomRight.x)
  const y = Math.min(topLeft.y, bottomRight.y)
  const w = Math.abs(bottomRight.x - topLeft.x)
  const h = Math.abs(bottomRight.y - topLeft.y)
  ctx.fillRect(x, y, w, h)
}

function createHatchPattern(stroke = '#9f8a69', bg = '#d4c89a'): CanvasPattern | null {
  const pCanvas = document.createElement('canvas')
  pCanvas.width = 32
  pCanvas.height = 32
  const pCtx = pCanvas.getContext('2d')
  if (!pCtx) return null
  pCtx.fillStyle = bg
  pCtx.fillRect(0, 0, 32, 32)
  pCtx.strokeStyle = stroke
  pCtx.lineWidth = 1.2
  pCtx.beginPath()
  pCtx.moveTo(-4, 28)
  pCtx.lineTo(28, -4)
  pCtx.moveTo(4, 36)
  pCtx.lineTo(36, 4)
  pCtx.stroke()
  return pCtx.createPattern(pCanvas, 'repeat')
}

function createDotPattern(dot = '#7ca06f', bg = '#c8d2a2'): CanvasPattern | null {
  const pCanvas = document.createElement('canvas')
  pCanvas.width = 26
  pCanvas.height = 26
  const pCtx = pCanvas.getContext('2d')
  if (!pCtx) return null
  pCtx.fillStyle = bg
  pCtx.fillRect(0, 0, 26, 26)
  pCtx.fillStyle = dot
  pCtx.beginPath()
  pCtx.arc(6, 7, 2, 0, Math.PI * 2)
  pCtx.arc(16, 15, 2.2, 0, Math.PI * 2)
  pCtx.arc(11, 22, 1.8, 0, Math.PI * 2)
  pCtx.fill()
  return pCtx.createPattern(pCanvas, 'repeat')
}

function createWavePattern(line = '#6f9fb0', bg = '#b6cfd8'): CanvasPattern | null {
  const pCanvas = document.createElement('canvas')
  pCanvas.width = 40
  pCanvas.height = 20
  const pCtx = pCanvas.getContext('2d')
  if (!pCtx) return null
  pCtx.fillStyle = bg
  pCtx.fillRect(0, 0, 40, 20)
  pCtx.strokeStyle = line
  pCtx.lineWidth = 1
  for (let y = 5; y <= 15; y += 7) {
    pCtx.beginPath()
    pCtx.moveTo(0, y)
    pCtx.quadraticCurveTo(5, y - 3, 10, y)
    pCtx.quadraticCurveTo(15, y + 3, 20, y)
    pCtx.quadraticCurveTo(25, y - 3, 30, y)
    pCtx.quadraticCurveTo(35, y + 3, 40, y)
    pCtx.stroke()
  }
  return pCtx.createPattern(pCanvas, 'repeat')
}

function createStripePattern(line = '#b39666', bg = '#ceb889'): CanvasPattern | null {
  const pCanvas = document.createElement('canvas')
  pCanvas.width = 24
  pCanvas.height = 24
  const pCtx = pCanvas.getContext('2d')
  if (!pCtx) return null
  pCtx.fillStyle = bg
  pCtx.fillRect(0, 0, 24, 24)
  pCtx.strokeStyle = line
  pCtx.lineWidth = 1.4
  pCtx.beginPath()
  pCtx.moveTo(2, 0)
  pCtx.lineTo(2, 24)
  pCtx.moveTo(12, 0)
  pCtx.lineTo(12, 24)
  pCtx.moveTo(22, 0)
  pCtx.lineTo(22, 24)
  pCtx.stroke()
  return pCtx.createPattern(pCanvas, 'repeat')
}

function paintOceanBackground(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const g = ctx.createLinearGradient(0, 0, 0, height)
  g.addColorStop(0, '#d8e8ed')
  g.addColorStop(1, '#c8dfe8')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, width, height)

  // Ocean graticule and tiny noise keep the sea from looking flat.
  ctx.strokeStyle = 'rgba(89, 130, 146, 0.22)'
  ctx.lineWidth = 1
  for (let x = 0; x <= width; x += 120) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, height)
    ctx.stroke()
  }
  for (let y = 0; y <= height; y += 90) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(width, y)
    ctx.stroke()
  }
  ctx.fillStyle = 'rgba(255,255,255,0.04)'
  for (let i = 0; i < 8000; i += 1) {
    const x = Math.random() * width
    const y = Math.random() * height
    const s = Math.random() * 1.1
    ctx.fillRect(x, y, s, s)
  }
}

function paintFallbackLand(ctx: CanvasRenderingContext2D, width: number, height: number) {
  ctx.save()
  ctx.translate(14, 12)
  ctx.fillStyle = 'rgba(44, 52, 44, 0.22)'
  traceFallbackChinaPath(ctx, width, height)
  ctx.fill()
  ctx.restore()

  ctx.save()
  traceFallbackChinaPath(ctx, width, height)
  ctx.fillStyle = '#d4c89a'
  ctx.fill()
  ctx.clip()

  const hatch = createHatchPattern() ?? '#c8b898'
  const dots = createDotPattern() ?? '#b8d0a0'
  const waves = createWavePattern() ?? '#a8c8d0'
  const stripes = createStripePattern() ?? '#d1bc8e'

  ctx.fillStyle = hatch
  ctx.fillRect(width * 0.2, height * 0.28, width * 0.36, height * 0.45)
  ctx.fillStyle = stripes
  ctx.fillRect(width * 0.34, height * 0.33, width * 0.3, height * 0.14)
  ctx.fillStyle = dots
  ctx.fillRect(width * 0.53, height * 0.39, width * 0.26, height * 0.27)
  ctx.fillStyle = waves
  ctx.fillRect(width * 0.58, height * 0.56, width * 0.2, height * 0.2)

  ctx.strokeStyle = 'rgba(122, 103, 73, 0.42)'
  ctx.lineWidth = 1.4
  for (let i = 0; i < 7; i += 1) {
    const y = height * (0.4 + i * 0.05)
    ctx.beginPath()
    ctx.moveTo(width * 0.3, y)
    ctx.bezierCurveTo(
      width * 0.42,
      y - height * 0.03,
      width * 0.58,
      y + height * 0.03,
      width * 0.73,
      y - height * 0.01
    )
    ctx.stroke()
  }
  ctx.restore()
}

function createColorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 4096
  canvas.height = 2048
  const ctx = canvas.getContext('2d')
  if (ctx) {
    paintOceanBackground(ctx, canvas.width, canvas.height)
    paintFallbackLand(ctx, canvas.width, canvas.height)
  }

  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = THREE.ClampToEdgeWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  return texture
}

function pickLandBaseColor(lng: number, lat: number): string {
  const absLat = Math.abs(lat)
  if (absLat < 18) return lng > -25 && lng < 65 ? '#d2bc86' : '#b9c998'
  if (absLat < 33) return lng > -120 && lng < -90 ? '#ccb289' : '#c9c09a'
  if (absLat < 52) return '#c8bf9f'
  return '#c3c2b4'
}

function estimateFeatureCenter(feature: GeoFeature): { lng: number; lat: number } {
  let lngTotal = 0
  let latTotal = 0
  let count = 0
  const sampleRing = (ring: GeoRing) => {
    for (const point of ring) {
      if (!isGeoPosition(point)) continue
      lngTotal += point[0]
      latTotal += point[1]
      count += 1
    }
  }

  if (feature.geometry.type === 'Polygon') {
    sampleRing(feature.geometry.coordinates[0] ?? [])
  } else {
    sampleRing(feature.geometry.coordinates[0]?.[0] ?? [])
  }

  if (count === 0) return { lng: 0, lat: 0 }
  return { lng: lngTotal / count, lat: latTotal / count }
}

function applyWorldColorTexture(texture: THREE.CanvasTexture, geo: GeoFeatureCollection) {
  if (!(texture.image instanceof HTMLCanvasElement)) return
  const canvas = texture.image
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  paintOceanBackground(ctx, canvas.width, canvas.height)

  geo.features.forEach((feature) => {
    const center = estimateFeatureCenter(feature)
    ctx.save()
    ctx.beginPath()
    if (feature.geometry.type === 'Polygon') {
      traceGeoPolygon(ctx, feature.geometry.coordinates, canvas.width, canvas.height)
    } else {
      for (const polygon of feature.geometry.coordinates) {
        traceGeoPolygon(ctx, polygon, canvas.width, canvas.height)
      }
    }
    ctx.fillStyle = pickLandBaseColor(center.lng, center.lat)
    ctx.fill('evenodd')
    ctx.restore()
  })

  const hatch = createHatchPattern('#917f61', '#ceb98f') ?? '#ccb892'
  const dots = createDotPattern('#739566', '#bece9a') ?? '#bfd09c'
  const waves = createWavePattern('#7aa5b5', '#b5ced5') ?? '#b5ced5'
  const stripes = createStripePattern('#b08f5e', '#ccae7d') ?? '#cfb382'

  ctx.save()
  traceChinaGeoPath(ctx, geo, canvas.width, canvas.height)
  ctx.clip('evenodd')

  const latWash = ctx.createLinearGradient(0, 0, 0, canvas.height)
  latWash.addColorStop(0, '#d4d2c4')
  latWash.addColorStop(0.3, '#c3bfaa')
  latWash.addColorStop(0.52, '#bdc79b')
  latWash.addColorStop(0.72, '#c8bf9f')
  latWash.addColorStop(1, '#d1cec3')
  ctx.globalAlpha = 0.42
  ctx.fillStyle = latWash
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  ctx.globalAlpha = 0.14
  ctx.fillStyle = hatch
  fillLngLatRect(ctx, canvas.width, canvas.height, -180, 180, 38, 82)
  fillLngLatRect(ctx, canvas.width, canvas.height, -180, 180, -82, -42)

  ctx.globalAlpha = 0.11
  ctx.fillStyle = dots
  fillLngLatRect(ctx, canvas.width, canvas.height, -180, 180, -18, 18)

  ctx.globalAlpha = 0.18
  ctx.fillStyle = stripes
  fillLngLatRect(ctx, canvas.width, canvas.height, -20, 65, 9, 35)
  fillLngLatRect(ctx, canvas.width, canvas.height, 64, 118, 32, 52)
  fillLngLatRect(ctx, canvas.width, canvas.height, -122, -99, 26, 42)
  fillLngLatRect(ctx, canvas.width, canvas.height, 114, 146, -32, -18)

  ctx.globalAlpha = 0.1
  ctx.fillStyle = waves
  fillLngLatRect(ctx, canvas.width, canvas.height, -95, -50, -9, 9)
  fillLngLatRect(ctx, canvas.width, canvas.height, 90, 130, -10, 14)

  ctx.globalAlpha = 0.08
  ctx.fillStyle = 'rgba(255,255,255,0.6)'
  for (let i = 0; i < 14000; i += 1) {
    const x = Math.random() * canvas.width
    const y = Math.random() * canvas.height
    const s = 0.4 + Math.random() * 1.1
    ctx.fillRect(x, y, s, s)
  }

  ctx.globalAlpha = 1
  ctx.restore()

  ctx.strokeStyle = 'rgba(87, 75, 54, 0.36)'
  ctx.lineWidth = 1.05
  traceChinaGeoPath(ctx, geo, canvas.width, canvas.height)
  ctx.stroke()

  ctx.strokeStyle = 'rgba(255, 244, 225, 0.35)'
  ctx.lineWidth = 0.55
  traceChinaGeoPath(ctx, geo, canvas.width, canvas.height)
  ctx.stroke()

  texture.needsUpdate = true
}

function applyChinaColorTexture(texture: THREE.CanvasTexture, geo: ChinaFeatureCollection, replaceBase = false) {
  if (!(texture.image instanceof HTMLCanvasElement)) return
  const canvas = texture.image
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  if (replaceBase) {
    paintOceanBackground(ctx, canvas.width, canvas.height)
  }

  // Soft drop shadow for sticker-like relief.
  ctx.save()
  ctx.translate(10, 10)
  ctx.fillStyle = 'rgba(25, 31, 25, 0.18)'
  traceChinaGeoPath(ctx, geo, canvas.width, canvas.height)
  ctx.fill('evenodd')
  ctx.restore()

  const provinceBase = ['#d9cb9c', '#d4c392', '#d0bf8f', '#decfa4', '#d8c79a']
  geo.features.forEach((feature, index) => {
    ctx.save()
    ctx.beginPath()
    if (feature.geometry.type === 'Polygon') {
      traceGeoPolygon(ctx, feature.geometry.coordinates, canvas.width, canvas.height)
    } else {
      for (const polygon of feature.geometry.coordinates) {
        traceGeoPolygon(ctx, polygon, canvas.width, canvas.height)
      }
    }
    ctx.fillStyle = provinceBase[index % provinceBase.length]
    ctx.fill('evenodd')
    ctx.restore()
  })

  const hatch = createHatchPattern() ?? '#c8b898'
  const dots = createDotPattern() ?? '#b8d0a0'
  const waves = createWavePattern() ?? '#a8c8d0'
  const stripes = createStripePattern() ?? '#d1bc8e'

  ctx.save()
  traceChinaGeoPath(ctx, geo, canvas.width, canvas.height)
  ctx.clip('evenodd')

  // Terrain style zones by geographic extent.
  ctx.fillStyle = hatch
  fillLngLatRect(ctx, canvas.width, canvas.height, 73, 101, 27, 42)

  ctx.fillStyle = stripes
  fillLngLatRect(ctx, canvas.width, canvas.height, 82, 112, 38, 49)

  ctx.fillStyle = dots
  fillLngLatRect(ctx, canvas.width, canvas.height, 106, 126, 28, 46)

  ctx.fillStyle = waves
  fillLngLatRect(ctx, canvas.width, canvas.height, 108, 124, 18, 31)

  ctx.strokeStyle = 'rgba(122, 103, 73, 0.35)'
  ctx.lineWidth = 1.1
  for (let i = 0; i < 9; i += 1) {
    const lat = 25 + i * 2.1
    const p1 = lngLatToTextureXY(77, lat, canvas.width, canvas.height)
    const p2 = lngLatToTextureXY(95, lat + 1.2, canvas.width, canvas.height)
    const p3 = lngLatToTextureXY(112, lat - 0.8, canvas.width, canvas.height)
    ctx.beginPath()
    ctx.moveTo(p1.x, p1.y)
    ctx.quadraticCurveTo(p2.x, p2.y, p3.x, p3.y)
    ctx.stroke()
  }
  ctx.restore()

  ctx.strokeStyle = '#6d5d44'
  ctx.lineWidth = 2.3
  traceChinaGeoPath(ctx, geo, canvas.width, canvas.height)
  ctx.stroke()

  ctx.strokeStyle = 'rgba(94, 80, 56, 0.45)'
  ctx.lineWidth = 1.2
  traceChinaGeoPath(ctx, geo, canvas.width, canvas.height)
  ctx.stroke()

  ctx.strokeStyle = 'rgba(255, 248, 230, 0.7)'
  ctx.lineWidth = 0.8
  traceChinaGeoPath(ctx, geo, canvas.width, canvas.height)
  ctx.stroke()

  ctx.fillStyle = 'rgba(255, 255, 255, 0.05)'
  for (let i = 0; i < 26000; i += 1) {
    const x = Math.random() * canvas.width
    const y = Math.random() * canvas.height
    const s = Math.random() * 1.5
    ctx.fillRect(x, y, s, s)
  }

  texture.needsUpdate = true
}

function createHeightTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 4096
  canvas.height = 2048
  const ctx = canvas.getContext('2d')
  if (!ctx) return new THREE.CanvasTexture(canvas)

  ctx.fillStyle = '#0e0e0e'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  // Base mainland height.
  traceFallbackChinaPath(ctx, canvas.width, canvas.height)
  ctx.fillStyle = 'rgb(70,70,70)'
  ctx.fill()

  ctx.save()
  traceFallbackChinaPath(ctx, canvas.width, canvas.height)
  ctx.clip()

  // East plain band (lower).
  const eastPlain = ctx.createLinearGradient(canvas.width * 0.52, 0, canvas.width * 0.83, 0)
  eastPlain.addColorStop(0, 'rgb(88,88,88)')
  eastPlain.addColorStop(1, 'rgb(52,52,52)')
  ctx.fillStyle = eastPlain
  ctx.fillRect(canvas.width * 0.50, canvas.height * 0.30, canvas.width * 0.35, canvas.height * 0.50)

  const mountains = [
    { x: 0.36, y: 0.39, r: 0.22, center: 'rgb(245,245,245)', edge: 'rgb(40,40,40)' }, // Tibetan plateau
    { x: 0.45, y: 0.43, r: 0.16, center: 'rgb(220,220,220)', edge: 'rgb(45,45,45)' },
    { x: 0.52, y: 0.47, r: 0.12, center: 'rgb(180,180,180)', edge: 'rgb(50,50,50)' },
    { x: 0.61, y: 0.50, r: 0.09, center: 'rgb(145,145,145)', edge: 'rgb(50,50,50)' }
  ]

  for (const m of mountains) {
    const rg = ctx.createRadialGradient(
      canvas.width * m.x,
      canvas.height * m.y,
      0,
      canvas.width * m.x,
      canvas.height * m.y,
      canvas.width * m.r
    )
    rg.addColorStop(0, m.center)
    rg.addColorStop(1, m.edge)
    ctx.fillStyle = rg
    ctx.beginPath()
    ctx.arc(canvas.width * m.x, canvas.height * m.y, canvas.width * m.r, 0, Math.PI * 2)
    ctx.fill()
  }

  // Highland ridges.
  ctx.strokeStyle = 'rgba(220,220,220,0.22)'
  ctx.lineWidth = 2
  for (let i = 0; i < 11; i += 1) {
    const y = canvas.height * (0.35 + i * 0.03)
    ctx.beginPath()
    ctx.moveTo(canvas.width * 0.24, y)
    ctx.bezierCurveTo(
      canvas.width * 0.32,
      y - canvas.height * 0.02,
      canvas.width * 0.46,
      y + canvas.height * 0.03,
      canvas.width * 0.60,
      y
    )
    ctx.stroke()
  }

  // Fine noise for terrain granularity.
  for (let i = 0; i < 30000; i += 1) {
    const x = canvas.width * (0.22 + Math.random() * 0.62)
    const y = canvas.height * (0.32 + Math.random() * 0.47)
    const value = 40 + Math.floor(Math.random() * 90)
    ctx.fillStyle = `rgba(${value},${value},${value},0.18)`
    ctx.fillRect(x, y, 1.2, 1.2)
  }

  ctx.restore()

  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = THREE.ClampToEdgeWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  return texture
}

function paintElevationBlob(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  lng: number,
  lat: number,
  radiusDeg: number,
  center: number,
  edge: number,
  opacity = 1
) {
  const centerPoint = lngLatToTextureXY(lng, lat, width, height)
  const edgePoint = lngLatToTextureXY(lng + radiusDeg, lat, width, height)
  const radius = Math.max(6, Math.abs(edgePoint.x - centerPoint.x))
  const radial = ctx.createRadialGradient(centerPoint.x, centerPoint.y, 0, centerPoint.x, centerPoint.y, radius)
  radial.addColorStop(0, `rgba(${center},${center},${center},${opacity})`)
  radial.addColorStop(1, `rgba(${edge},${edge},${edge},${opacity})`)
  ctx.fillStyle = radial
  ctx.beginPath()
  ctx.arc(centerPoint.x, centerPoint.y, radius, 0, Math.PI * 2)
  ctx.fill()
}

function applyWorldHeightTexture(texture: THREE.CanvasTexture, geo: GeoFeatureCollection) {
  if (!(texture.image instanceof HTMLCanvasElement)) return
  const canvas = texture.image
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.fillStyle = '#0f1215'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  traceChinaGeoPath(ctx, geo, canvas.width, canvas.height)
  const landGradient = ctx.createLinearGradient(0, 0, 0, canvas.height)
  landGradient.addColorStop(0, 'rgb(112,112,112)')
  landGradient.addColorStop(0.38, 'rgb(92,92,92)')
  landGradient.addColorStop(0.62, 'rgb(92,92,92)')
  landGradient.addColorStop(1, 'rgb(110,110,110)')
  ctx.fillStyle = landGradient
  ctx.fill('evenodd')

  ctx.save()
  traceChinaGeoPath(ctx, geo, canvas.width, canvas.height)
  ctx.clip('evenodd')

  const mountainBelts = [
    { lng: 86, lat: 33, radius: 14, center: 246, edge: 80 },
    { lng: 78, lat: 38, radius: 10, center: 220, edge: 86 },
    { lng: -72, lat: -22, radius: 12, center: 236, edge: 82 },
    { lng: -110, lat: 42, radius: 11, center: 210, edge: 88 },
    { lng: 10, lat: 46, radius: 8, center: 202, edge: 92 },
    { lng: 38, lat: 10, radius: 9, center: 188, edge: 90 }
  ]
  mountainBelts.forEach((belt) => {
    paintElevationBlob(
      ctx,
      canvas.width,
      canvas.height,
      belt.lng,
      belt.lat,
      belt.radius,
      belt.center,
      belt.edge,
      0.95
    )
  })

  for (let i = 0; i < 56000; i += 1) {
    const lng = -180 + Math.random() * 360
    const lat = -80 + Math.random() * 160
    const p = lngLatToTextureXY(lng, lat, canvas.width, canvas.height)
    const latFactor = 1 - Math.min(1, Math.abs(lat) / 90)
    const value = 55 + Math.floor(52 * latFactor + Math.random() * 40)
    ctx.fillStyle = `rgba(${value},${value},${value},0.11)`
    ctx.fillRect(p.x, p.y, 1.2, 1.2)
  }

  ctx.restore()

  ctx.strokeStyle = 'rgba(26,26,26,0.35)'
  ctx.lineWidth = 0.9
  traceChinaGeoPath(ctx, geo, canvas.width, canvas.height)
  ctx.stroke()

  texture.needsUpdate = true
}

function applyChinaHeightTexture(texture: THREE.CanvasTexture, geo: ChinaFeatureCollection, replaceBase = false) {
  if (!(texture.image instanceof HTMLCanvasElement)) return
  const canvas = texture.image
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  if (replaceBase) {
    ctx.fillStyle = '#101214'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }

  traceChinaGeoPath(ctx, geo, canvas.width, canvas.height)
  const baseElevation = ctx.createLinearGradient(0, 0, canvas.width, 0)
  baseElevation.addColorStop(0, 'rgb(170,170,170)')
  baseElevation.addColorStop(0.45, 'rgb(122,122,122)')
  baseElevation.addColorStop(1, 'rgb(70,70,70)')
  ctx.fillStyle = baseElevation
  ctx.fill('evenodd')

  ctx.save()
  traceChinaGeoPath(ctx, geo, canvas.width, canvas.height)
  ctx.clip('evenodd')

  const mountainCores = [
    { lng: 84, lat: 33, radiusDeg: 16, center: 245, edge: 75 },
    { lng: 92, lat: 30, radiusDeg: 13, center: 230, edge: 72 },
    { lng: 98, lat: 34, radiusDeg: 11, center: 208, edge: 70 },
    { lng: 104, lat: 31, radiusDeg: 9, center: 180, edge: 68 },
    { lng: 110, lat: 36, radiusDeg: 8, center: 150, edge: 64 }
  ]

  for (const mountain of mountainCores) {
    const center = lngLatToTextureXY(mountain.lng, mountain.lat, canvas.width, canvas.height)
    const edgeX = lngLatToTextureXY(
      mountain.lng + mountain.radiusDeg,
      mountain.lat,
      canvas.width,
      canvas.height
    ).x
    const radius = Math.max(6, Math.abs(edgeX - center.x))
    const radial = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, radius)
    radial.addColorStop(
      0,
      `rgb(${mountain.center},${mountain.center},${mountain.center})`
    )
    radial.addColorStop(1, `rgb(${mountain.edge},${mountain.edge},${mountain.edge})`)
    ctx.fillStyle = radial
    ctx.beginPath()
    ctx.arc(center.x, center.y, radius, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.strokeStyle = 'rgba(220,220,220,0.26)'
  ctx.lineWidth = 1.8
  for (let i = 0; i < 13; i += 1) {
    const lat = 24 + i * 1.8
    const p1 = lngLatToTextureXY(77, lat, canvas.width, canvas.height)
    const p2 = lngLatToTextureXY(90, lat + 1.4, canvas.width, canvas.height)
    const p3 = lngLatToTextureXY(106, lat - 0.7, canvas.width, canvas.height)
    const p4 = lngLatToTextureXY(116, lat - 0.3, canvas.width, canvas.height)
    ctx.beginPath()
    ctx.moveTo(p1.x, p1.y)
    ctx.bezierCurveTo(p2.x, p2.y, p3.x, p3.y, p4.x, p4.y)
    ctx.stroke()
  }

  for (let i = 0; i < 42000; i += 1) {
    const lng = 73 + Math.random() * 62
    const lat = 18 + Math.random() * 36
    const point = lngLatToTextureXY(lng, lat, canvas.width, canvas.height)
    const value = 60 + Math.floor(Math.random() * 80)
    ctx.fillStyle = `rgba(${value},${value},${value},0.16)`
    ctx.fillRect(point.x, point.y, 1.2, 1.2)
  }
  ctx.restore()

  ctx.strokeStyle = 'rgba(40,40,40,0.42)'
  ctx.lineWidth = 0.9
  traceChinaGeoPath(ctx, geo, canvas.width, canvas.height)
  ctx.stroke()

  texture.needsUpdate = true
}

async function loadChinaGeoTextureData(signal: AbortSignal): Promise<ChinaFeatureCollection | null> {
  try {
    const response = await fetch('/data/china_100000_full.json', { signal })
    if (!response.ok) return null
    const data: unknown = await response.json()
    return isGeoFeatureCollection(data) ? data : null
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null
    return null
  }
}

async function loadWorldGeoTextureData(signal: AbortSignal): Promise<GeoFeatureCollection | null> {
  try {
    const response = await fetch('/data/world.geojson', { signal })
    if (!response.ok) return null
    const data: unknown = await response.json()
    return isGeoFeatureCollection(data) ? data : null
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null
    return null
  }
}

export default function GlobeMap({
  month,
  filter,
  spots,
  selectedSpotId,
  view,
  weatherLayer = 'off',
  focusPreset = 'national',
  focusSeq = 0,
  onSpotSelect,
  onSpotDeselect,
  onViewChange
}: GlobeMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const runtimeRef = useRef<Runtime | null>(null)
  const hoveredSpotIdRef = useRef<string | null>(null)
  const selectedSpotIdRef = useRef<string | null>(selectedSpotId ?? null)
  const onSpotSelectRef = useRef(onSpotSelect)
  const onSpotDeselectRef = useRef(onSpotDeselect)
  const onViewChangeRef = useRef(onViewChange)
  const viewRef = useRef<GlobeView>(view)
  const monthRef = useRef(month)

  const zoomBy = (factor: number, anchor: THREE.Vector3 | null = null) => {
    const rt = runtimeRef.current
    if (!rt) return
    const offset = rt.camera.position.clone().sub(rt.controls.target)
    const currentDistance = offset.length()
    if (currentDistance <= 0.0001) return
    const nextDistance = THREE.MathUtils.clamp(
      currentDistance * factor,
      rt.controls.minDistance,
      rt.controls.maxDistance
    )
    if (Math.abs(nextDistance - currentDistance) < 0.0001) return
    const nextTarget = rt.controls.target.clone()
    if (anchor) {
      const pull = factor < 1 ? 0.34 : 0.2
      nextTarget.lerp(anchor, pull)
    }
    offset.setLength(nextDistance)
    rt.controls.target.copy(nextTarget)
    rt.camera.position.copy(nextTarget).add(offset)
    rt.controls.update()
  }

  const resetCamera = () => {
    const rt = runtimeRef.current
    if (!rt) return
    if (viewRef.current === 'globe') {
      gsap.to(rt.controls.target, { x: 0, y: 0, z: 0, duration: 0.8, ease: 'power2.out' })
      gsap.to(rt.camera.position, { x: 0, y: 0.24, z: 2.45, duration: 0.8, ease: 'power2.out' })
    } else {
      gsap.to(rt.controls.target, { x: 0, y: 0, z: 0, duration: 0.8, ease: 'power2.out' })
      gsap.to(rt.camera.position, { x: 0, y: 0.12, z: 2.35, duration: 0.8, ease: 'power2.out' })
    }
  }

  useEffect(() => {
    monthRef.current = month
  }, [month])

  useEffect(() => {
    selectedSpotIdRef.current = selectedSpotId ?? null
  }, [selectedSpotId])

  useEffect(() => {
    onSpotSelectRef.current = onSpotSelect
    onSpotDeselectRef.current = onSpotDeselect
    onViewChangeRef.current = onViewChange
  }, [onSpotSelect, onSpotDeselect, onViewChange])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#d2e4e8')

    const camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.1, 100)
    camera.position.set(0, 0.3, 2.8)
    camera.lookAt(0, 0, 0)

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(container.clientWidth, container.clientHeight)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.12
    renderer.outputColorSpace = THREE.SRGBColorSpace
    container.appendChild(renderer.domElement)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.05
    controls.autoRotate = true
    controls.autoRotateSpeed = 0.16
    controls.enableZoom = true
    controls.zoomSpeed = 1.45
    controls.enablePan = false
    controls.minDistance = 0.62
    controls.maxDistance = 8.5
    controls.minPolarAngle = Math.PI * 0.03
    controls.maxPolarAngle = Math.PI * 0.97
    controls.minAzimuthAngle = -Infinity
    controls.maxAzimuthAngle = Infinity
    ;(controls as OrbitControls & { zoomToCursor?: boolean }).zoomToCursor = true

    const seg = window.innerWidth < 900 ? 128 : 256
    const globeGeo = new THREE.SphereGeometry(1, seg, seg)
    const colorTexture = createColorTexture()
    const heightTexture = createHeightTexture()
    colorTexture.colorSpace = THREE.SRGBColorSpace
    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy()
    colorTexture.anisotropy = maxAnisotropy
    heightTexture.anisotropy = Math.min(maxAnisotropy, 8)

    const geoTextureAbortController = new AbortController()
    void (async () => {
      const [worldGeo, chinaGeo] = await Promise.all([
        loadWorldGeoTextureData(geoTextureAbortController.signal),
        loadChinaGeoTextureData(geoTextureAbortController.signal)
      ])
      if (geoTextureAbortController.signal.aborted) return
      if (worldGeo) {
        applyWorldColorTexture(colorTexture, worldGeo)
        applyWorldHeightTexture(heightTexture, worldGeo)
      }
      if (chinaGeo) {
        applyChinaColorTexture(colorTexture, chinaGeo, !worldGeo)
        applyChinaHeightTexture(heightTexture, chinaGeo, !worldGeo)
      }
    })()

    const globeMat = new THREE.MeshStandardMaterial({
      map: colorTexture,
      displacementMap: heightTexture,
      displacementScale: 0.16,
      normalMap: heightTexture,
      normalScale: new THREE.Vector2(2.2, 2.2),
      roughness: 0.8,
      metalness: 0,
      side: THREE.FrontSide
    })
    const planetGroup = new THREE.Group()
    scene.add(planetGroup)

    const globeMesh = new THREE.Mesh(globeGeo, globeMat)
    // Rotate globe to keep China in the default front view.
    globeMesh.rotation.y = Math.PI
    planetGroup.add(globeMesh)

    const rimGeo = new THREE.SphereGeometry(1.03, 128, 128)
    const rimMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        rimColor: { value: new THREE.Color('#6AADA4') }
      },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vView = normalize(cameraPosition - worldPos.xyz);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform vec3 rimColor;
        varying vec3 vNormal;
        varying vec3 vView;
        void main() {
          float rim = 1.0 - max(dot(vNormal, vView), 0.0);
          rim = pow(rim, 2.8);
          gl_FragColor = vec4(rimColor, rim * 0.45);
        }
      `
    })
    const rimMesh = new THREE.Mesh(rimGeo, rimMat)
    rimMesh.rotation.y = Math.PI
    planetGroup.add(rimMesh)

    const oceanMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 }
      },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vView;
        varying vec3 vPos;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vView = normalize(cameraPosition - worldPos.xyz);
          vPos = position;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        varying vec3 vNormal;
        varying vec3 vView;
        varying vec3 vPos;
        void main() {
          float fresnel = pow(1.0 - max(dot(vNormal, vView), 0.0), 2.2);
          float ripple = sin(vPos.x * 48.0 + uTime * 0.9) * sin(vPos.z * 54.0 - uTime * 1.1);
          ripple = smoothstep(0.66, 1.0, ripple);
          float alpha = (ripple * 0.09 + 0.03) * (0.45 + fresnel);
          gl_FragColor = vec4(0.74, 0.92, 0.98, alpha);
        }
      `
    })
    const oceanMesh = new THREE.Mesh(new THREE.SphereGeometry(1.005, 160, 160), oceanMat)
    oceanMesh.rotation.y = Math.PI
    planetGroup.add(oceanMesh)

    const weatherMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false,
      side: THREE.FrontSide,
      blending: THREE.NormalBlending
    })
    const weatherMesh = new THREE.Mesh(new THREE.SphereGeometry(WEATHER_SHELL_RADIUS, 160, 160), weatherMat)
    weatherMesh.rotation.y = Math.PI
    weatherMesh.renderOrder = 18
    planetGroup.add(weatherMesh)

    const spaceTexture = createSpaceDomeTexture()
    const spaceMat = new THREE.MeshBasicMaterial({
      map: spaceTexture,
      side: THREE.BackSide,
      transparent: true,
      opacity: 0,
      depthWrite: false
    })
    const spaceDome = new THREE.Mesh(new THREE.SphereGeometry(12, 96, 96), spaceMat)
    spaceDome.renderOrder = 0
    scene.add(spaceDome)

    scene.add(new THREE.AmbientLight('#f4efdc', 0.4))
    const sunLight = new THREE.DirectionalLight('#f9d8a7', 1.38)
    sunLight.position.set(-2.5, 2.8, 2.3)
    scene.add(sunLight)
    const moonLight = new THREE.DirectionalLight('#89bcd8', 0.3)
    moonLight.position.set(2.2, -1.6, -2.4)
    scene.add(moonLight)
    scene.add(new THREE.HemisphereLight('#a6d9c2', '#6b5b40', 0.22))

    const starTexture = createStarDotTexture()
    const starCount = 80
    const starPos = new Float32Array(starCount * 3)
    for (let i = 0; i < starCount; i += 1) {
      const u = Math.random()
      const v = Math.random()
      const theta = 2 * Math.PI * u
      const phi = Math.acos(2 * v - 1)
      const radius = 3.3 + Math.random() * 2.4
      const idx = i * 3
      starPos[idx] = radius * Math.sin(phi) * Math.cos(theta)
      starPos[idx + 1] = radius * Math.cos(phi)
      starPos[idx + 2] = radius * Math.sin(phi) * Math.sin(theta)
    }
    const starGeo = new THREE.BufferGeometry()
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3))
    const starMat = new THREE.PointsMaterial({
      map: starTexture,
      color: new THREE.Color('#d9efe4'),
      size: 0.03,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
    const starField = new THREE.Points(starGeo, starMat)
    starField.renderOrder = 1
    scene.add(starField)

    const dustGroup = new THREE.Group()
    const dustTexture = createGlowSpriteTexture('#d8ebca')
    for (let i = 0; i < 12; i += 1) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: dustTexture,
          color: new THREE.Color('#d7e6c8'),
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      )
      const radius = 1.18 + Math.random() * 0.58
      const lng = -180 + Math.random() * 360
      const lat = -70 + Math.random() * 140
      sprite.position.copy(lngLatToVector3(lng, lat, radius))
      const size = 0.09 + Math.random() * 0.16
      sprite.scale.set(size, size, 1)
      sprite.userData.phase = Math.random() * Math.PI * 2
      sprite.userData.baseOpacity = (sprite.material as THREE.SpriteMaterial).opacity
      dustGroup.add(sprite)
    }
    planetGroup.add(dustGroup)

    const birdFlockGroup = new THREE.Group()
    const birdTexture = createBirdSpriteTexture()
    for (let i = 0; i < 0; i += 1) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: birdTexture,
          color: new THREE.Color('#1f312d'),
          transparent: true,
          opacity: 0.14 + Math.random() * 0.16,
          depthWrite: false
        })
      )
      const radius = 1.28 + Math.random() * 0.46
      const lng = -180 + Math.random() * 360
      const lat = -48 + Math.random() * 104
      sprite.position.copy(lngLatToVector3(lng, lat, radius))
      const size = 0.08 + Math.random() * 0.12
      sprite.scale.set(size * 1.8, size, 1)
      ;(sprite.material as THREE.SpriteMaterial).rotation = (Math.random() - 0.5) * 0.36
      sprite.userData.phase = Math.random() * Math.PI * 2
      sprite.userData.baseOpacity = (sprite.material as THREE.SpriteMaterial).opacity
      sprite.userData.baseScaleX = sprite.scale.x
      sprite.userData.baseScaleY = sprite.scale.y
      birdFlockGroup.add(sprite)
    }
    planetGroup.add(birdFlockGroup)

    const hotspotGroup = new THREE.Group()
    const routeGroup = new THREE.Group()
    const seasonGlowGroup = new THREE.Group()
    planetGroup.add(hotspotGroup)
    planetGroup.add(routeGroup)
    planetGroup.add(seasonGlowGroup)

    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()

    runtimeRef.current = {
      scene,
      camera,
      renderer,
      controls,
      planetGroup,
      globeMesh,
      rimMesh,
      oceanMesh,
      weatherMesh,
      rimMaterial: rimMat,
      oceanMaterial: oceanMat,
      weatherMaterial: weatherMat,
      weatherTexture: null,
      sunLight,
      moonLight,
      hotspotGroup,
      routeGroup,
      seasonGlowGroup,
      dustGroup,
      birdFlockGroup,
      starField,
      spaceDome,
      routeMaterials: [],
      raycaster,
      pointer,
      container
    }

    const handleResize = () => {
      if (!runtimeRef.current) return
      const rt = runtimeRef.current
      const w = rt.container.clientWidth
      const h = rt.container.clientHeight
      rt.camera.aspect = w / h
      rt.camera.updateProjectionMatrix()
      rt.renderer.setSize(w, h)
    }

    const resolveSpotId = (obj: THREE.Object3D | null): string | null => {
      let cursor: THREE.Object3D | null = obj
      while (cursor) {
        const id = cursor.userData?.spotId
        if (typeof id === 'string') return id
        cursor = cursor.parent
      }
      return null
    }

    const updatePointer = (event: { clientX: number; clientY: number }) => {
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
    }

    const handlePointerMove = (event: PointerEvent) => {
      const rt = runtimeRef.current
      if (!rt) return
      updatePointer(event)
      rt.raycaster.setFromCamera(rt.pointer, rt.camera)
      const intersects = rt.raycaster.intersectObjects(rt.hotspotGroup.children, true)
      hoveredSpotIdRef.current = resolveSpotId(intersects[0]?.object ?? null)
      rt.container.style.cursor = hoveredSpotIdRef.current ? 'pointer' : 'default'
    }

    const handlePointerDown = (event: PointerEvent) => {
      const rt = runtimeRef.current
      if (!rt) return
      updatePointer(event)
      rt.raycaster.setFromCamera(rt.pointer, rt.camera)
      const intersects = rt.raycaster.intersectObjects(rt.hotspotGroup.children, true)
      const id = resolveSpotId(intersects[0]?.object ?? null)
      if (id) {
        onSpotSelectRef.current?.(id)
      } else {
        onSpotDeselectRef.current?.()
      }
    }

    const handleDoubleClick = (event: MouseEvent) => {
      event.preventDefault()
      const rt = runtimeRef.current
      if (!rt) return
      updatePointer(event)
      rt.raycaster.setFromCamera(rt.pointer, rt.camera)
      const intersects = rt.raycaster.intersectObjects(rt.hotspotGroup.children, true)
      const id = resolveSpotId(intersects[0]?.object ?? null)
      if (id) onSpotSelectRef.current?.(id)
      zoomBy(0.72)
    }

    const pickWheelAnchor = (): THREE.Vector3 | null => {
      const rt = runtimeRef.current
      if (!rt) return null
      rt.raycaster.setFromCamera(rt.pointer, rt.camera)
      const spotHits = rt.raycaster.intersectObjects(rt.hotspotGroup.children, true)
      if (spotHits[0]) return spotHits[0].point.clone()
      const globeHits = rt.raycaster.intersectObjects([rt.oceanMesh, rt.globeMesh], false)
      if (globeHits[0]) return globeHits[0].point.clone()
      return null
    }

    const handleWheelZoom = (event: WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      updatePointer(event)
      const delta = Math.min(260, Math.abs(event.deltaY))
      const factor =
        event.deltaY < 0
          ? Math.max(0.68, 1 - delta * 0.00135)
          : Math.min(1.45, 1 + delta * 0.00135)
      zoomBy(factor, pickWheelAnchor())
    }

    window.addEventListener('resize', handleResize)
    renderer.domElement.addEventListener('pointermove', handlePointerMove)
    renderer.domElement.addEventListener('pointerdown', handlePointerDown)
    renderer.domElement.addEventListener('dblclick', handleDoubleClick)
    renderer.domElement.addEventListener('wheel', handleWheelZoom, { passive: false, capture: true })

    const clock = new THREE.Clock()
    let raf = 0
    const animate = () => {
      raf = requestAnimationFrame(animate)
      if (!runtimeRef.current) return
      const rt = runtimeRef.current
      const elapsed = clock.getElapsedTime()
      rt.controls.update()

      const seasonalOffset = ((monthRef.current - 1) / 12) * Math.PI * 2
      const sunAngle = elapsed * 0.16 + seasonalOffset
      rt.sunLight.position.set(Math.cos(sunAngle) * 2.9, 2 + Math.sin(sunAngle * 0.4) * 0.55, Math.sin(sunAngle) * 2.4)
      rt.moonLight.position.copy(rt.sunLight.position).multiplyScalar(-0.88)
      const dayFactor = THREE.MathUtils.clamp((Math.sin(sunAngle) + 1) * 0.5, 0, 1)
      rt.sunLight.intensity = 0.72 + dayFactor * 0.92
      rt.moonLight.intensity = 0.2 + (1 - dayFactor) * 0.42
      rt.rimMaterial.uniforms.rimColor.value.setHSL(0.53, 0.52, 0.42 + dayFactor * 0.2)
      rt.oceanMaterial.uniforms.uTime.value = elapsed
      rt.weatherMesh.rotation.y = Math.PI + elapsed * 0.02
      rt.weatherMesh.rotation.z = Math.sin(elapsed * 0.08) * 0.015

      rt.controls.autoRotate = viewRef.current === 'globe' && !selectedSpotIdRef.current
      rt.controls.autoRotateSpeed = 0.12 + dayFactor * 0.08

      for (const child of rt.hotspotGroup.children) {
        const spotId = child.userData?.spotId as string | undefined
        const isHovered = hoveredSpotIdRef.current && spotId === hoveredSpotIdRef.current
        const isSelected = selectedSpotIdRef.current && spotId === selectedSpotIdRef.current
        const targetScale = isSelected ? 1.28 : isHovered ? 1.2 : 1
        child.scale.lerp(new THREE.Vector3(targetScale, targetScale, targetScale), 0.18)

        const pillar = child.userData?.pillar as THREE.Mesh | undefined
        const glow = child.userData?.glow as THREE.Mesh | undefined
        const baseHeight = child.userData?.baseHeight as number | undefined
        const phase = child.userData?.phase as number | undefined

        if (pillar && glow && baseHeight && phase !== undefined) {
          if (viewRef.current === 'globe') {
            const seasonalPulse = 0.06 + 0.05 * Math.max(0, Math.sin((monthRef.current / 12) * Math.PI * 2))
            const pulse = 1 + Math.sin(elapsed * 2 + phase) * seasonalPulse
            pillar.scale.y += (pulse - pillar.scale.y) * 0.14
            pillar.position.y = baseHeight * 0.5 * pillar.scale.y
            glow.position.y = baseHeight * pillar.scale.y
          } else {
            pillar.scale.y += (0.0001 - pillar.scale.y) * 0.2
            pillar.position.y = 0.001
            glow.position.y = 0.001
          }
        }

        const nonFocus = Boolean(selectedSpotIdRef.current) && !isSelected
        const opacity = nonFocus ? 0.24 : 1
        child.traverse((obj: THREE.Object3D) => {
          const mesh = obj as THREE.Mesh
          const material = mesh.material as THREE.Material | THREE.Material[] | undefined
          const mats = Array.isArray(material) ? material : material ? [material] : []
          mats.forEach((mat) => {
            const transparentMat = mat as THREE.Material & { opacity?: number; transparent?: boolean }
            if (typeof transparentMat.opacity === 'number') {
              if (!transparentMat.transparent) transparentMat.transparent = true
              transparentMat.opacity += (opacity - transparentMat.opacity) * 0.2
            }
          })
        })
      }

      for (const material of rt.routeMaterials) {
        if (!material.uniforms.uTime || !material.uniforms.uIntensity) continue
        material.uniforms.uTime.value = elapsed
        material.uniforms.uIntensity.value = (material.userData?.routeIntensity as number) ?? 0
      }

      for (const glow of rt.seasonGlowGroup.children) {
        const sprite = glow as THREE.Sprite
        const material = sprite.material as THREE.SpriteMaterial
        const baseOpacity = (sprite.userData?.baseOpacity as number) ?? 0.22
        material.opacity = baseOpacity * (0.78 + Math.sin(elapsed * 1.5 + (sprite.userData?.phase as number)) * 0.22)
      }

      rt.starField.rotation.y = elapsed * 0.015
      rt.starField.rotation.x = Math.sin(elapsed * 0.05) * 0.07
      rt.spaceDome.rotation.y = elapsed * 0.003
      rt.spaceDome.rotation.z = Math.sin(elapsed * 0.03) * 0.04
      rt.dustGroup.rotation.y = elapsed * 0.05
      rt.birdFlockGroup.rotation.y = -elapsed * 0.04
      rt.birdFlockGroup.children.forEach((child) => {
        const sprite = child as THREE.Sprite
        const material = sprite.material as THREE.SpriteMaterial
        const phase = (sprite.userData?.phase as number) ?? 0
        const baseOpacity = (sprite.userData?.baseOpacity as number) ?? 0.2
        const scaleX = (sprite.userData?.baseScaleX as number) ?? sprite.scale.x
        const scaleY = (sprite.userData?.baseScaleY as number) ?? sprite.scale.y
        const flap = 0.86 + Math.sin(elapsed * 3.2 + phase) * 0.12
        sprite.scale.set(scaleX * flap, scaleY * flap, 1)
        material.opacity = baseOpacity * (0.82 + Math.sin(elapsed * 1.8 + phase) * 0.18)
      })
      rt.dustGroup.children.forEach((child) => {
        const sprite = child as THREE.Sprite
        const material = sprite.material as THREE.SpriteMaterial
        const baseOpacity = (sprite.userData?.baseOpacity as number) ?? 0.08
        const phase = (sprite.userData?.phase as number) ?? 0
        material.opacity = baseOpacity * (0.78 + Math.sin(elapsed * 0.9 + phase) * 0.28)
      })

      rt.renderer.render(rt.scene, rt.camera)
    }
    animate()

    return () => {
      geoTextureAbortController.abort()
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', handleResize)
      renderer.domElement.removeEventListener('pointermove', handlePointerMove)
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown)
      renderer.domElement.removeEventListener('dblclick', handleDoubleClick)
      renderer.domElement.removeEventListener('wheel', handleWheelZoom, true)

      disposeGroup(hotspotGroup)
      disposeGroup(routeGroup)
      disposeGroup(seasonGlowGroup)
      disposeGroup(dustGroup)
      disposeGroup(birdFlockGroup)
      scene.remove(planetGroup)
      scene.remove(starField)
      scene.remove(spaceDome)

      controls.dispose()
      globeGeo.dispose()
      colorTexture.dispose()
      heightTexture.dispose()
      globeMat.dispose()
      oceanMesh.geometry.dispose()
      oceanMat.dispose()
      weatherMesh.geometry.dispose()
      runtimeRef.current?.weatherTexture?.dispose()
      weatherMat.dispose()
      starField.geometry.dispose()
      const starFieldMat = starField.material
      starFieldMat.map?.dispose()
      starFieldMat.dispose()
      spaceDome.geometry.dispose()
      spaceDome.material.map?.dispose()
      spaceDome.material.dispose()
      rimGeo.dispose()
      rimMat.dispose()
      renderer.dispose()
      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement)
      }
      runtimeRef.current = null
    }
  }, [])

  useEffect(() => {
    const rt = runtimeRef.current
    if (!rt) return

    disposeGroup(rt.hotspotGroup)

    for (const spot of spots) {
      if (filter !== 'all' && spot.type !== filter) continue

      const basePos = lngLatToVector3(spot.lng, spot.lat, 1.01)
      const flatPos = lngLatToFlat(spot.lng, spot.lat)
      const normal = basePos.clone().normalize()
      const pillarHeight = 0.02 + spot.bird_count * 0.004
      const color = TYPE_COLOR[spot.type]

      const group = new THREE.Group()
      group.userData.spotId = spot.id
      rt.hotspotGroup.add(group)

      const base = new THREE.Mesh(
        new THREE.CircleGeometry(0.012, 24),
        new THREE.MeshStandardMaterial({
          color: color.base,
          transparent: true,
          opacity: 0.55
        })
      )
      base.rotation.x = -Math.PI / 2
      group.add(base)

      const pillar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.004, 0.004, Math.max(pillarHeight, 0.001), 12),
        new THREE.MeshStandardMaterial({
          color: color.base,
          roughness: 0.4,
          metalness: 0,
          transparent: true,
          opacity: 1
        })
      )
      pillar.position.y = pillarHeight * 0.5
      group.add(pillar)

      const glow = new THREE.Mesh(
        new THREE.SphereGeometry(0.01, 16, 16),
        new THREE.MeshStandardMaterial({
          color: color.glow,
          emissive: new THREE.Color(color.glow),
          emissiveIntensity: 1.2,
          roughness: 0.2,
          transparent: true,
          opacity: 1
        })
      )
      glow.position.y = pillarHeight
      group.add(glow)
      group.userData.baseHeight = pillarHeight
      group.userData.phase = (spot.lng * 0.11 + spot.lat * 0.07) % (Math.PI * 2)
      group.userData.pillar = pillar
      group.userData.glow = glow

      if (view === 'globe') {
        group.position.copy(basePos)
        group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal)
        pillar.scale.y = 1
      } else {
        group.position.copy(flatPos)
        group.rotation.set(0, 0, 0)
        pillar.scale.y = 0.0001
        pillar.position.y = 0.001
        glow.position.y = 0.001
      }
    }
  }, [spots, month, filter, view])

  useEffect(() => {
    const rt = runtimeRef.current
    if (!rt) return

    disposeGroup(rt.routeGroup)
    rt.routeMaterials = []
    if (view !== 'globe') return

    for (const route of MIGRATION_ROUTES) {
      const intensity = routeIntensity(month, route.months)
      if (intensity <= 0.01) continue

      const points = route.points.map(([lng, lat]) => lngLatToVector3(lng, lat, 1.03))
      if (points.length < 2) continue
      const curve = new THREE.CatmullRomCurve3(points)
      const tube = new THREE.TubeGeometry(curve, 180, 0.0026, 10, false)
      const material = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uColor: { value: new THREE.Color(route.color) },
          uSpeed: { value: route.speed },
          uIntensity: { value: intensity },
          uPhase: { value: Math.random() }
        },
        vertexShader: `
          varying float vU;
          void main() {
            vU = uv.x;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform float uTime;
          uniform float uSpeed;
          uniform float uIntensity;
          uniform float uPhase;
          uniform vec3 uColor;
          varying float vU;
          void main() {
            float flow = fract(vU * 4.0 - uTime * uSpeed + uPhase);
            float head = pow(1.0 - flow, 6.0);
            float trail = smoothstep(1.0, 0.25, flow) * 0.25;
            float alpha = (head + trail) * uIntensity;
            if (alpha < 0.02) discard;
            gl_FragColor = vec4(uColor, alpha);
          }
        `
      })
      material.userData.routeIntensity = intensity
      const mesh = new THREE.Mesh(tube, material)
      mesh.renderOrder = 14
      rt.routeGroup.add(mesh)
      rt.routeMaterials.push(material)
    }
  }, [month, view])

  useEffect(() => {
    const rt = runtimeRef.current
    if (!rt) return

    disposeGroup(rt.seasonGlowGroup)
    if (view !== 'globe') return

    const glowDefs = SEASON_GLOW_BY_MONTH[month] ?? []
    glowDefs.forEach((glow, idx) => {
      const texture = createGlowSpriteTexture(glow.color)
      const material = new THREE.SpriteMaterial({
        map: texture,
        color: new THREE.Color(glow.color),
        transparent: true,
        opacity: glow.opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
      const sprite = new THREE.Sprite(material)
      sprite.position.copy(lngLatToVector3(glow.lng, glow.lat, 1.045))
      sprite.scale.set(glow.size, glow.size, 1)
      sprite.userData.baseOpacity = glow.opacity
      sprite.userData.phase = (idx * 1.37 + glow.lng * 0.05 + glow.lat * 0.02) % (Math.PI * 2)
      rt.seasonGlowGroup.add(sprite)
    })
  }, [month, view])

  useEffect(() => {
    const rt = runtimeRef.current
    if (!rt) return

    if (view !== 'globe' || weatherLayer === 'off') {
      rt.weatherMaterial.opacity = 0
      rt.weatherMaterial.map = null
      rt.weatherMaterial.needsUpdate = true
      rt.weatherTexture?.dispose()
      rt.weatherTexture = null
      return
    }

    const controller = new AbortController()
    let active = true
    const layer = weatherLayer as Exclude<WeatherLayer, 'off'>

    void (async () => {
      try {
        const texture = await buildWeatherTexture(layer, controller.signal)
        if (!texture || controller.signal.aborted || !active) return
        if (!runtimeRef.current) {
          texture.dispose()
          return
        }
        runtimeRef.current.weatherTexture?.dispose()
        runtimeRef.current.weatherTexture = texture
        runtimeRef.current.weatherMaterial.map = texture
        runtimeRef.current.weatherMaterial.opacity = WEATHER_LAYER_OPACITY[layer]
        runtimeRef.current.weatherMaterial.needsUpdate = true
      } catch {
        if (!runtimeRef.current) return
        runtimeRef.current.weatherMaterial.opacity = 0
      }
    })()

    return () => {
      active = false
      controller.abort()
    }
  }, [weatherLayer, view])

  useEffect(() => {
    const rt = runtimeRef.current
    if (!rt) return

    viewRef.current = view
    onViewChangeRef.current?.(view)

    if (view === 'globe') {
      rt.controls.enableRotate = true
      rt.controls.enablePan = false
      gsap.to(rt.globeMesh.scale, { y: 1, duration: 1.2, ease: 'power2.inOut' })
      gsap.to(rt.rimMesh.scale, { y: 1, duration: 1.2, ease: 'power2.inOut' })
      gsap.to(rt.oceanMesh.scale, { y: 1, duration: 1.2, ease: 'power2.inOut' })
      gsap.to(rt.weatherMesh.scale, { y: 1, duration: 1.2, ease: 'power2.inOut' })
      gsap.to(rt.dustGroup.scale, { y: 1, duration: 1.2, ease: 'power2.inOut' })
      gsap.to(rt.controls.target, { x: 0, y: 0, z: 0, duration: 1.2, ease: 'power2.inOut' })
      gsap.to(rt.camera.position, { x: 0, y: 0.24, z: 2.45, duration: 1.2, ease: 'power2.inOut' })
    } else {
      rt.controls.enableRotate = false
      rt.controls.enablePan = true
      gsap.to(rt.globeMesh.scale, { y: 0.18, duration: 1.2, ease: 'power2.inOut' })
      gsap.to(rt.rimMesh.scale, { y: 0.18, duration: 1.2, ease: 'power2.inOut' })
      gsap.to(rt.oceanMesh.scale, { y: 0.18, duration: 1.2, ease: 'power2.inOut' })
      gsap.to(rt.weatherMesh.scale, { y: 0.18, duration: 1.2, ease: 'power2.inOut' })
      gsap.to(rt.dustGroup.scale, { y: 0.18, duration: 1.2, ease: 'power2.inOut' })
      gsap.to(rt.camera.position, { x: 0, y: 0.12, z: 2.35, duration: 1.2, ease: 'power2.inOut' })
    }
  }, [view])

  useEffect(() => {
    const rt = runtimeRef.current
    if (!rt || view !== 'globe') return
    if (!selectedSpotId) return

    const targetSpot = spots.find((spot) => spot.id === selectedSpotId)
    if (!targetSpot) return

    const surfaceNormal = lngLatToVector3(targetSpot.lng, targetSpot.lat, 1).normalize()
    const desiredDistance = THREE.MathUtils.clamp(
      rt.camera.position.distanceTo(rt.controls.target),
      rt.controls.minDistance,
      rt.controls.maxDistance
    )
    const cameraTarget = surfaceNormal.clone().multiplyScalar(0.985)
    const cameraPos = cameraTarget.clone().add(surfaceNormal.clone().multiplyScalar(desiredDistance))

    gsap.to(rt.controls.target, {
      x: cameraTarget.x,
      y: cameraTarget.y,
      z: cameraTarget.z,
      duration: 1.05,
      ease: 'power3.out'
    })
    gsap.to(rt.camera.position, {
      x: cameraPos.x,
      y: cameraPos.y,
      z: cameraPos.z,
      duration: 1.05,
      ease: 'power3.out'
    })
  }, [selectedSpotId, spots, view])

  useEffect(() => {
    const rt = runtimeRef.current
    if (!rt) return
    if (view === 'globe') {
      if (selectedSpotId) {
        rt.controls.minDistance = 0.22
        rt.controls.maxDistance = 4.8
        rt.controls.zoomSpeed = 1.75
      } else {
        rt.controls.minDistance = 0.62
        rt.controls.maxDistance = 8.5
        rt.controls.zoomSpeed = 1.45
      }
      return
    }

    rt.controls.minDistance = 0.78
    rt.controls.maxDistance = 8.5
    rt.controls.zoomSpeed = 1.2
  }, [selectedSpotId, view])

  useEffect(() => {
    const rt = runtimeRef.current
    if (!rt || view !== 'globe') return

    const preset = PRESET_LOOK_AT[focusPreset]
    if (!preset) return

    const target = preset.targetFactor === 0
      ? new THREE.Vector3(0, 0, 0)
      : lngLatToVector3(preset.lng, preset.lat, 1.02).multiplyScalar(preset.targetFactor)
    const cameraPos = lngLatToVector3(preset.lng, preset.lat, preset.distance)
    cameraPos.y += 0.12

    gsap.to(rt.controls.target, {
      x: target.x,
      y: target.y,
      z: target.z,
      duration: 1.15,
      ease: 'power2.inOut'
    })
    gsap.to(rt.camera.position, {
      x: cameraPos.x,
      y: cameraPos.y,
      z: cameraPos.z,
      duration: 1.15,
      ease: 'power2.inOut'
    })
  }, [focusPreset, focusSeq, view])

  return (
    <div className="globe-map-shell">
      <div className="globe-map-canvas" ref={containerRef} />
      <div className="globe-zoom-controls" onPointerDown={(e) => e.stopPropagation()}>
        <button type="button" onClick={() => zoomBy(0.82)} aria-label="放大">
          +
        </button>
        <button type="button" onClick={() => zoomBy(1.2)} aria-label="缩小">
          -
        </button>
        <button type="button" onClick={resetCamera} className="reset" aria-label="重置视角">
          复位
        </button>
      </div>
      <div className="globe-interact-hint">滚轮按鼠标位置缩放，双击快速放大</div>
    </div>
  )
}
