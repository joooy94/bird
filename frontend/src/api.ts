import type {
  BirdAudioPayload,
  BirdDistributionPayload,
  BirdInfoPayload,
  BirdPhotoPayload,
  BirdTaxonomyOrder,
  ChatResponse,
  HeatmapPoint,
  SpotDetail,
  SpotRecentRecord,
  SpotSummary
} from './types'

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000'

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json'
    },
    ...init
  })

  if (!response.ok) {
    const text = await response.text()
    throw new Error(`请求失败（${response.status}）：${text}`)
  }

  return (await response.json()) as T
}

export function getSpots(
  month: number,
  type: 'all' | 'migrant' | 'resident' | 'wetland',
  bounds?: string,
  scope: 'china' | 'global' = 'china'
) {
  const params = new URLSearchParams({ month: String(month) })
  if (type !== 'all') {
    params.set('type', type)
  }
  if (bounds) {
    params.set('bounds', bounds)
  }
  if (scope === 'global') {
    params.set('scope', 'global')
  }
  return fetchJson<SpotSummary[]>(`/api/spots?${params.toString()}`)
}

export function getSpotDetail(spotId: string, month: number) {
  const params = new URLSearchParams({ month: String(month) })
  return fetchJson<SpotDetail>(`/api/spots/${spotId}?${params.toString()}`)
}

export function getSpotRecent(spotId: string) {
  return fetchJson<SpotRecentRecord[]>(`/api/spots/${spotId}/recent`)
}

export function getSpotsHeatmap(
  month: number,
  type?: 'migrant' | 'resident' | 'wetland',
  bounds?: string
) {
  const query = new URLSearchParams({ month: String(month) })
  if (type) query.set('type', type)
  if (bounds) query.set('bounds', bounds)
  return fetchJson<HeatmapPoint[]>(`/api/spots/heatmap?${query.toString()}`)
}

export function listBirds(params?: {
  search?: string
  category?: '猛禽' | '涉禽' | '鸣禽' | '游禽' | '走禽'
  month?: number
}) {
  const query = new URLSearchParams()
  if (params?.search) query.set('search', params.search)
  if (params?.category) query.set('category', params.category)
  if (params?.month) query.set('month', String(params.month))
  const suffix = query.toString()
  return fetchJson<
    {
      id: string
      name_zh: string
      name_latin: string
      rarity: 'common' | 'rare' | 'endangered'
      category: '猛禽' | '涉禽' | '鸣禽' | '游禽' | '走禽'
      icon_url?: string | null
      month_probability?: number
    }[]
  >(`/api/birds${suffix ? `?${suffix}` : ''}`)
}

export function getBirdPhoto(birdId: string) {
  return fetchJson<BirdPhotoPayload>(`/api/birds/${birdId}/photo`)
}

export function getBirdAudio(birdId: string) {
  return fetchJson<BirdAudioPayload>(`/api/birds/${birdId}/audio`)
}

export function getBirdDistribution(birdId: string, month?: number) {
  const query = new URLSearchParams()
  if (month) query.set('month', String(month))
  const suffix = query.toString()
  return fetchJson<BirdDistributionPayload>(`/api/birds/${birdId}/distribution${suffix ? `?${suffix}` : ''}`)
}

export function getBirdTaxonomy() {
  return fetchJson<BirdTaxonomyOrder[]>('/api/birds/taxonomy')
}

export function getBirdInfo(birdId: string, month?: number) {
  const query = new URLSearchParams()
  if (month) query.set('month', String(month))
  const suffix = query.toString()
  return fetchJson<BirdInfoPayload>(`/api/birds/${birdId}/info${suffix ? `?${suffix}` : ''}`)
}

export function getChatSuggestions(locationId?: string, month?: number) {
  const params = new URLSearchParams()
  if (locationId) params.set('location_id', locationId)
  if (month) params.set('month', String(month))
  const query = params.toString()
  const suffix = query ? `?${query}` : ''
  return fetchJson<{ question: string }[]>(`/api/chat/suggestions${suffix}`)
}

export function sendChat(message: string, context?: { month?: number; location_id?: string; location_name?: string }) {
  return fetchJson<ChatResponse>('/api/chat', {
    method: 'POST',
    body: JSON.stringify({ message, context })
  })
}
