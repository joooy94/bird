export type SpotType = 'migrant' | 'resident' | 'wetland'

export interface SpotSummary {
  id: string
  name: string
  province?: string
  lat: number
  lng: number
  type: SpotType
  color: string
  bird_count: number
}

export interface HeatmapPoint {
  spot_id: string
  name: string
  lat: number
  lng: number
  weight: number
  bird_count: number
}

export interface BirdLite {
  id: string
  name_zh: string
  name_latin: string
  category?: '猛禽' | '涉禽' | '鸣禽' | '游禽' | '走禽'
  rarity: 'common' | 'rare' | 'endangered'
  icon_url?: string | null
}

export interface SpotDetail {
  id: string
  name: string
  province: string
  lat?: number
  lng?: number
  coordinates: { lat: number; lng: number }
  type: SpotType
  elevation: number | null
  area_km2: number | null
  difficulty: '入门' | '中级' | '进阶'
  best_hours: string | null
  description: string | null
  tips: string[]
  images: string[]
  stats?: {
    species_total: number
    area: number | null
  }
  nearby?: {
    id: string
    name: string
    lat: number
    lng: number
    distance_km: number
    type: SpotType
  }[]
  bird_count_total: number
  bird_count_month: number
  sightings: {
    bird: BirdLite
    bird_id?: string
    name_zh?: string
    name_latin?: string
    category?: '猛禽' | '涉禽' | '鸣禽' | '游禽' | '走禽'
    rarity?: 'common' | 'rare' | 'endangered'
    emoji?: string
    probability: number
    notes: string | null
  }[]
}

export interface SpotRecentRecord {
  date: string
  bird_name_zh: string
  count: number
  source: 'ebird' | 'inaturalist'
  is_fallback?: boolean
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface ChatResponse {
  answer: string
  sources: { title: string; url: string; excerpt: string }[]
  related_spots?: { id: string; name: string }[]
}

export interface BirdPhotoPayload {
  bird_id: string
  name_zh: string
  name_latin: string
  url: string | null
  gallery?: {
    url: string
    attribution: string | null
    license: string | null
    observed_on: string | null
    location: string | null
  }[]
  attribution: string | null
  license: string | null
  observed_on: string | null
  location: string | null
  source: string
  cached: boolean
  stale?: boolean
  message?: string
}

export interface BirdAudioRecord {
  id: string
  scientific_name: string
  english_name?: string | null
  country?: string | null
  location?: string | null
  date?: string | null
  type?: string | null
  quality?: string | null
  length?: string | null
  recordist?: string | null
  license?: string | null
  file: string
  sono_small?: string | null
  sono_med?: string | null
  sono_large?: string | null
}

export interface BirdAudioPayload {
  bird_id: string
  name_zh: string
  name_latin: string
  source: string
  items: BirdAudioRecord[]
  total: number
  cached: boolean
  stale?: boolean
  message?: string
}

export interface BirdDistributionPayload {
  bird_id: string
  name_zh: string
  name_latin: string
  month?: number | null
  source: string
  points: {
    month: number
    lat: number
    lng: number
    count: number
  }[]
}

export interface BirdTaxonomyFamily {
  family_name_zh: string
  family_name_en: string | null
  bird_count: number
  birds: BirdLite[]
}

export interface BirdTaxonomyOrder {
  order_name_zh: string
  order_name_en: string | null
  family_count: number
  bird_count: number
  families: BirdTaxonomyFamily[]
}

export interface BirdInfoPayload {
  bird: {
    id: string
    name_zh: string
    name_latin: string
    category: '猛禽' | '涉禽' | '鸣禽' | '游禽' | '走禽'
    rarity: 'common' | 'rare' | 'endangered'
    icon_url: string | null
    description: string | null
  }
  taxonomy: {
    order_name_zh: string
    order_name_en: string | null
    family_name_zh: string
    family_name_en: string | null
  }
  morphology: {
    text: string
    source: string
  }
  introduction: {
    bird_id: string
    name_zh: string
    name_latin: string
    text: string
    source: string
    lang: string
    url?: string | null
    cached: boolean
    stale?: boolean
    message?: string
  }
  photo: BirdPhotoPayload
  audio: BirdAudioPayload
  distribution: BirdDistributionPayload & {
    summary: {
      total_points: number
      month_count: number
      month_totals: Record<string, number>
      max_point_count: number
      top_points: {
        month: number
        lat: number
        lng: number
        count: number
      }[]
    }
  }
  monthly_frequency: {
    month: number
    record_count: number
    peak_probability: number
    avg_probability: number
  }[]
  where_to_watch: {
    id: string
    name: string
    province: string
    type: SpotType
    lat: number
    lng: number
    active_months: number
    peak_probability: number
    score: number
  }[]
  availability: {
    has_photo: boolean
    has_audio: boolean
    has_distribution: boolean
  }
  partial: boolean
  degraded: { component: 'photo' | 'audio' | 'distribution' | 'introduction'; detail: string }[]
}
