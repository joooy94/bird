import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { getSpotDetail, getSpotRecent } from '../api'
import { loadAmap } from '../lib/amap'
import type { SpotDetail, SpotRecentRecord } from '../types'

type TabKey = 'overview' | 'birds' | 'guide'
type BirdFilter = 'all' | '猛禽' | '涉禽' | '鸣禽' | '游禽' | '走禽'
type BirdSort = 'probability' | 'rarity' | 'alpha'

const MONTHS = Array.from({ length: 12 }, (_, idx) => idx + 1)

function rarityLabel(rarity: string): string {
  if (rarity === 'endangered') return '濒危'
  if (rarity === 'rare') return '稀有'
  return '常见'
}

export default function LocationPage() {
  const navigate = useNavigate()
  const params = useParams<{ id: string }>()
  const [searchParams, setSearchParams] = useSearchParams()
  const amapKey = (import.meta.env.VITE_AMAP_KEY as string | undefined)?.trim()
  const hasAmapKey = Boolean(amapKey)
  const mapContainerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<any>(null)
  const markerOverlaysRef = useRef<any[]>([])

  const [month, setMonth] = useState<number>(() => {
    const raw = Number(searchParams.get('month'))
    if (raw >= 1 && raw <= 12) return raw
    return new Date().getMonth() + 1
  })

  const [tab, setTab] = useState<TabKey>('overview')
  const [birdFilter, setBirdFilter] = useState<BirdFilter>('all')
  const [birdSort, setBirdSort] = useState<BirdSort>('probability')
  const [detail, setDetail] = useState<SpotDetail | null>(null)
  const [recent, setRecent] = useState<SpotRecentRecord[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const spotId = params.id

  useEffect(() => {
    const next = new URLSearchParams(searchParams)
    if (next.get('month') === String(month)) return
    next.set('month', String(month))
    setSearchParams(next, { replace: true })
  }, [month, searchParams, setSearchParams])

  useEffect(() => {
    if (!spotId) return

    let active = true
    setLoading(true)
    setError(null)

    Promise.all([getSpotDetail(spotId, month), getSpotRecent(spotId)])
      .then(([spotDetail, recentRows]) => {
        if (!active) return
        setDetail(spotDetail)
        setRecent(recentRows)
      })
      .catch((err) => {
        if (!active) return
        setError(err instanceof Error ? err.message : '加载失败')
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [spotId, month])

  useEffect(() => {
    if (tab !== 'overview' || !detail || !hasAmapKey || !mapContainerRef.current) return

    const lat = detail.lat ?? detail.coordinates.lat
    const lng = detail.lng ?? detail.coordinates.lng
    let cancelled = false

    loadAmap()
      .then((AMap) => {
        if (cancelled || !mapContainerRef.current) return

        if (mapRef.current && mapRef.current.getContainer?.() !== mapContainerRef.current) {
          mapRef.current.destroy()
          mapRef.current = null
          markerOverlaysRef.current = []
        }

        if (!mapRef.current) {
          const map = new AMap.Map(mapContainerRef.current, {
            center: [lng, lat],
            zoom: 9,
            minZoom: 3,
            maxZoom: 13
          })
          map.addControl(new AMap.Scale())
          map.addControl(new AMap.ToolBar({ position: 'RB' }))
          map.setLimitBounds(new AMap.Bounds([73, 18], [135, 54]))
          mapRef.current = map
        }

        const map = mapRef.current
        if (!map) return
        map.setZoomAndCenter(9, [lng, lat], false)

        markerOverlaysRef.current.forEach((overlay) => overlay.setMap?.(null))
        markerOverlaysRef.current = []

        const overlays: any[] = []
        const main = new AMap.CircleMarker({
          center: [lng, lat],
          radius: 10,
          strokeColor: '#b8672f',
          strokeWeight: 2,
          fillColor: '#d98c3f',
          fillOpacity: 0.86,
          zIndex: 140
        })
        main.setTitle(detail.name)
        main.setMap(map)
        overlays.push(main)

        for (const near of detail.nearby ?? []) {
          const marker = new AMap.CircleMarker({
            center: [near.lng, near.lat],
            radius: 6,
            strokeColor: '#4f7f67',
            strokeWeight: 1,
            fillColor: '#7cb39a',
            fillOpacity: 0.8,
            zIndex: 130
          })
          marker.setTitle(`${near.name} · ${near.distance_km}km`)
          marker.setMap(map)
          overlays.push(marker)
        }

        markerOverlaysRef.current = overlays
      })
      .catch((err) => {
        if (cancelled) return
        setError(`高德地图加载失败：${err instanceof Error ? err.message : '未知错误'}`)
      })

    return () => {
      cancelled = true
    }
  }, [detail, hasAmapKey, tab])

  useEffect(() => {
    return () => {
      markerOverlaysRef.current.forEach((overlay) => overlay.setMap?.(null))
      markerOverlaysRef.current = []
      if (mapRef.current) {
        mapRef.current.destroy()
        mapRef.current = null
      }
    }
  }, [])

  const birdRows = useMemo(() => {
    if (!detail) return []

    let rows = detail.sightings.map((item) => {
      const bird = item.bird
      return {
        id: item.bird_id ?? bird.id,
        name_zh: item.name_zh ?? bird.name_zh,
        name_latin: item.name_latin ?? bird.name_latin,
        category: item.category ?? bird.category ?? '鸣禽',
        rarity: item.rarity ?? bird.rarity,
        icon_url: bird.icon_url,
        probability: item.probability
      }
    })

    if (birdFilter !== 'all') {
      rows = rows.filter((row) => row.category === birdFilter)
    }

    if (birdSort === 'probability') {
      rows.sort((a, b) => b.probability - a.probability)
    } else if (birdSort === 'alpha') {
      rows.sort((a, b) => a.name_latin.localeCompare(b.name_latin))
    } else {
      const rank: Record<string, number> = { endangered: 0, rare: 1, common: 2 }
      rows.sort((a, b) => rank[a.rarity] - rank[b.rarity])
    }

    return rows
  }, [detail, birdFilter, birdSort])

  if (!spotId) {
    return <div className="page-shell"><div className="detail-card"><div className="empty">地点 ID 无效</div></div></div>
  }

  return (
    <div className="page-shell location-page-shell">
      <section className="detail-card location-page-card">
        <div className="location-page-head">
          <div>
            <button className="plain-link" onClick={() => navigate(-1)}>← 返回</button>
            <h1>{detail?.name ?? '地点详情'}</h1>
            <p className="muted">
              {detail?.province ?? '-'} · {detail?.type ?? '-'} · 难度 {detail?.difficulty ?? '-'}
            </p>
          </div>

          <div className="controls-wrap">
            <label className="field">
              <span>月份</span>
              <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
                {MONTHS.map((m) => (
                  <option key={m} value={m}>{m}月</option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <div className="location-tabs">
          <button className={tab === 'overview' ? 'active' : ''} onClick={() => setTab('overview')}>概览</button>
          <button className={tab === 'birds' ? 'active' : ''} onClick={() => setTab('birds')}>鸟种图鉴</button>
          <button className={tab === 'guide' ? 'active' : ''} onClick={() => setTab('guide')}>拍摄指南</button>
        </div>

        {error && <div className="toast">{error}</div>}
        {loading && <div className="empty">加载中...</div>}

        {!loading && detail && tab === 'overview' && (
          <div className="location-tab-content">
            <div className="location-overview-grid">
              <div>
                {hasAmapKey ? (
                  <div ref={mapContainerRef} className="location-mini-map" />
                ) : (
                  <div className="location-mini-map location-mini-map-empty">未配置高德 Key，无法显示地图。</div>
                )}
              </div>

              <div className="location-meta-panel">
                <div className="stats-grid">
                  <div><span>记录鸟种数</span><strong>{detail.stats?.species_total ?? detail.bird_count_total}</strong></div>
                  <div><span>本月鸟种数</span><strong>{detail.bird_count_month}</strong></div>
                  <div><span>保护面积</span><strong>{detail.stats?.area ?? detail.area_km2 ?? '-'}</strong></div>
                  <div><span>最佳时段</span><strong>{detail.best_hours ?? '-'}</strong></div>
                </div>

                <h3>周边热点（50km）</h3>
                <ul className="tips-list">
                  {(detail.nearby ?? []).map((near) => (
                    <li key={near.id}>
                      <Link to={`/location/${near.id}?month=${month}`}>{near.name}</Link>
                      <span className="muted"> · {near.distance_km} km</span>
                    </li>
                  ))}
                  {(detail.nearby ?? []).length === 0 && <li>暂无周边热点</li>}
                </ul>

                <h3>最近目击（近30条）</h3>
                <ul className="tips-list">
                  {recent.slice(0, 8).map((row, idx) => (
                    <li key={`${row.date}-${row.bird_name_zh}-${idx}`}>{row.date} · {row.bird_name_zh}</li>
                  ))}
                  {recent.length === 0 && <li>暂无最近记录</li>}
                </ul>
              </div>
            </div>
          </div>
        )}

        {!loading && detail && tab === 'birds' && (
          <div className="location-tab-content">
            <div className="location-birds-toolbar">
              <label className="field">
                <span>筛选</span>
                <select value={birdFilter} onChange={(e) => setBirdFilter(e.target.value as BirdFilter)}>
                  <option value="all">全部</option>
                  <option value="猛禽">猛禽</option>
                  <option value="涉禽">涉禽</option>
                  <option value="鸣禽">鸣禽</option>
                  <option value="游禽">游禽</option>
                  <option value="走禽">走禽</option>
                </select>
              </label>

              <label className="field">
                <span>排序</span>
                <select value={birdSort} onChange={(e) => setBirdSort(e.target.value as BirdSort)}>
                  <option value="probability">出现概率</option>
                  <option value="rarity">稀有度</option>
                  <option value="alpha">字母</option>
                </select>
              </label>
            </div>

            <div className="location-bird-grid">
              {birdRows.map((bird) => (
                <article key={bird.id} className="location-bird-card">
                  {bird.icon_url ? (
                    <img src={bird.icon_url} alt={bird.name_zh} loading="lazy" />
                  ) : (
                    <div className="bird-thumb bird-thumb-placeholder">鸟</div>
                  )}
                  <div className="body">
                    <strong>{bird.name_zh}</strong>
                    <small>{bird.name_latin}</small>
                    <div className="location-bird-foot">
                      <span className={`rarity ${bird.rarity}`}>{rarityLabel(bird.rarity)}</span>
                      <span>{Math.round(bird.probability * 100)}%</span>
                      <button
                        className="plain-link"
                        onClick={() => navigate(`/birds?bird=${encodeURIComponent(bird.id)}&month=${month}`)}
                      >
                        鸟种详情
                      </button>
                    </div>
                  </div>
                </article>
              ))}
              {birdRows.length === 0 && <div className="empty">当前条件下暂无鸟种</div>}
            </div>
          </div>
        )}

        {!loading && detail && tab === 'guide' && (
          <div className="location-tab-content">
            <div className="empty">
              拍摄指南（Tab3）将在下一包实现：时段热力图 / 机位示意 / 设备建议。
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
