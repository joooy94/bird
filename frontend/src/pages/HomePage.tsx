import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getChatSuggestions, getSpotDetail, getSpots, getSpotsHeatmap, sendChat } from '../api'
import { loadAmap } from '../lib/amap'
import type { ChatMessage, HeatmapPoint, SpotDetail, SpotSummary } from '../types'

type SpotFilter = 'all' | 'migrant' | 'resident' | 'wetland'

const MONTHS = Array.from({ length: 12 }, (_, idx) => idx + 1)
const TYPE_LABEL: Record<SpotFilter, string> = {
  all: '全部',
  migrant: '迁徙',
  resident: '留鸟',
  wetland: '湿地'
}

function seasonOf(month: number): string {
  if ([3, 4, 5].includes(month)) return '春季'
  if ([6, 7, 8].includes(month)) return '夏季'
  if ([9, 10, 11].includes(month)) return '秋季'
  return '冬季'
}

function rarityTag(rarity: string): string {
  if (rarity === 'endangered') return '濒危'
  if (rarity === 'rare') return '稀有'
  return '常见'
}

function markerHtml(spot: SpotSummary, active: boolean): string {
  return `
    <button type="button" class="bird-marker ${active ? 'active' : ''}" style="--spot-color:${spot.color};">
      <span>${spot.bird_count}</span>
    </button>
  `
}

function heatColor(weight: number, maxWeight: number): string {
  const ratio = maxWeight > 0 ? weight / maxWeight : 0
  if (ratio > 0.75) return '#c63f2f'
  if (ratio > 0.5) return '#d57f35'
  if (ratio > 0.3) return '#d6b04b'
  return '#5ea271'
}

export default function HomePage() {
  const navigate = useNavigate()
  const amapKey = (import.meta.env.VITE_AMAP_KEY as string | undefined)?.trim()
  const hasAmapKey = Boolean(amapKey)
  const amapEnabled = hasAmapKey

  const mapContainerRef = useRef<HTMLDivElement | null>(null)
  const amapMapRef = useRef<any>(null)
  const amapMarkersRef = useRef<any[]>([])
  const amapHeatRef = useRef<any[]>([])

  const [month, setMonth] = useState<number>(new Date().getMonth() + 1)
  const [spotFilter, setSpotFilter] = useState<SpotFilter>('all')
  const [spots, setSpots] = useState<SpotSummary[]>([])
  const [heatmap, setHeatmap] = useState<HeatmapPoint[]>([])
  const [heatmapEnabled, setHeatmapEnabled] = useState(true)
  const [selectedSpotId, setSelectedSpotId] = useState<string | null>(null)
  const [spotDetail, setSpotDetail] = useState<SpotDetail | null>(null)
  const [loadingSpots, setLoadingSpots] = useState(false)
  const [loadingHeatmap, setLoadingHeatmap] = useState(false)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [mapReady, setMapReady] = useState(false)
  const [mapBounds, setMapBounds] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)

  const [chatOpen, setChatOpen] = useState(false)
  const [chatInput, setChatInput] = useState('')
  const [chatLoading, setChatLoading] = useState(false)
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      content: '你好，我是羽迹助手。你可以先选月份和地点，我会基于当前数据给出拍摄建议。'
    }
  ])
  const [suggestions, setSuggestions] = useState<string[]>([])

  useEffect(() => {
    setMapReady(false)
    if (!amapEnabled) {
      setMapBounds(undefined)
    }
  }, [amapEnabled])

  useEffect(() => {
    if (!amapEnabled || !mapContainerRef.current || amapMapRef.current) {
      return
    }

    let cancelled = false
    const onBoundsChanged = () => {
      if (!amapMapRef.current) return
      const b = amapMapRef.current.getBounds?.()
      if (!b) return
      const sw = b.getSouthWest?.()
      const ne = b.getNorthEast?.()
      if (!sw || !ne) return
      setMapBounds(`${sw.lng},${sw.lat},${ne.lng},${ne.lat}`)
    }

    loadAmap()
      .then((AMap) => {
        if (cancelled || !mapContainerRef.current) return

        const map = new AMap.Map(mapContainerRef.current, {
          zoom: 4.4,
          center: [104.3, 35.8]
        })

        map.addControl(new AMap.Scale())
        map.addControl(new AMap.ToolBar({ position: 'RB' }))

        map.on('complete', () => {
          setMapReady(true)
          onBoundsChanged()
        })
        map.on('moveend', onBoundsChanged)
        map.on('zoomend', onBoundsChanged)

        amapMapRef.current = map
      })
      .catch((err) => {
        setError(`高德地图加载失败：${err instanceof Error ? err.message : '未知错误'}`)
      })

    return () => {
      cancelled = true
      amapMarkersRef.current.forEach((marker) => marker.setMap?.(null))
      amapMarkersRef.current = []
      amapHeatRef.current.forEach((overlay) => overlay.setMap?.(null))
      amapHeatRef.current = []

      if (amapMapRef.current) {
        amapMapRef.current.destroy()
        amapMapRef.current = null
      }
      setMapReady(false)
    }
  }, [amapEnabled])

  useEffect(() => {
    let active = true
    setLoadingSpots(true)
    setError(null)

    const queryBounds = amapEnabled ? mapBounds : undefined

    getSpots(month, spotFilter, queryBounds)
      .then((data) => {
        if (!active) return
        setSpots(data)
      })
      .catch((err) => {
        if (!active) return
        setError(err.message)
        setSpots([])
      })
      .finally(() => {
        if (active) setLoadingSpots(false)
      })

    return () => {
      active = false
    }
  }, [month, spotFilter, mapBounds, amapEnabled])

  useEffect(() => {
    if (!heatmapEnabled) {
      setHeatmap([])
      return
    }

    let active = true
    setLoadingHeatmap(true)

    const queryBounds = amapEnabled ? mapBounds : undefined
    getSpotsHeatmap(month, spotFilter === 'all' ? undefined : spotFilter, queryBounds)
      .then((rows) => {
        if (!active) return
        setHeatmap(rows)
      })
      .catch(() => {
        if (!active) return
        setHeatmap([])
      })
      .finally(() => {
        if (active) setLoadingHeatmap(false)
      })

    return () => {
      active = false
    }
  }, [month, spotFilter, mapBounds, amapEnabled, heatmapEnabled])

  useEffect(() => {
    if (selectedSpotId && !spots.some((spot) => spot.id === selectedSpotId)) {
      setSelectedSpotId(null)
      setSpotDetail(null)
    }
  }, [spots, selectedSpotId])

  useEffect(() => {
    if (amapEnabled && amapMapRef.current) {
      const AMap = (window as any).AMap
      if (AMap) {
        amapMarkersRef.current.forEach((marker) => marker.setMap?.(null))
        amapMarkersRef.current = spots.map((spot) => {
          const marker = new AMap.Marker({
            position: [spot.lng, spot.lat],
            anchor: 'center',
            content: markerHtml(spot, selectedSpotId === spot.id)
          })
          marker.setTitle(`${spot.name} (${spot.bird_count}种)`)
          marker.on('click', () => setSelectedSpotId(spot.id))
          marker.setMap(amapMapRef.current)
          return marker
        })
      }
    }
  }, [spots, selectedSpotId, amapEnabled])

  useEffect(() => {
    if (amapEnabled && amapMapRef.current) {
      const AMap = (window as any).AMap
      amapHeatRef.current.forEach((overlay) => overlay.setMap?.(null))
      amapHeatRef.current = []
      if (AMap && heatmapEnabled && heatmap.length > 0) {
        const maxWeight = Math.max(...heatmap.map((item) => item.weight), 1)
        amapHeatRef.current = heatmap.map((item) => {
          const circle = new AMap.Circle({
            center: [item.lng, item.lat],
            radius: Math.max(2000, Math.min(16000, item.weight * 110)),
            strokeWeight: 0,
            fillOpacity: 0.14 + Math.min(0.2, item.weight / (maxWeight * 5)),
            fillColor: heatColor(item.weight, maxWeight)
          })
          circle.setMap(amapMapRef.current)
          return circle
        })
      }
    }
  }, [amapEnabled, heatmapEnabled, heatmap])

  useEffect(() => {
    if (!selectedSpotId) {
      setSpotDetail(null)
      return
    }

    let active = true
    setLoadingDetail(true)

    getSpotDetail(selectedSpotId, month)
      .then((data) => {
        if (!active) return
        setSpotDetail(data)
      })
      .catch((err) => {
        if (!active) return
        setError(err.message)
      })
      .finally(() => {
        if (active) setLoadingDetail(false)
      })

    return () => {
      active = false
    }
  }, [selectedSpotId, month])

  useEffect(() => {
    let active = true
    getChatSuggestions(selectedSpotId ?? undefined, month)
      .then((data) => {
        if (!active) return
        setSuggestions(data.map((item) => item.question))
      })
      .catch(() => {
        if (!active) return
        setSuggestions([])
      })

    return () => {
      active = false
    }
  }, [selectedSpotId, month])

  const selectedSpot = spots.find((spot) => spot.id === selectedSpotId) ?? null

  const submitQuestion = async (content?: string) => {
    const message = (content ?? chatInput).trim()
    if (!message || chatLoading) return

    setChatInput('')
    setChatLoading(true)
    setChatMessages((prev) => [...prev, { role: 'user', content: message }])

    try {
      const resp = await sendChat(message, {
        month,
        location_id: selectedSpot?.id,
        location_name: selectedSpot?.name
      })

      setChatMessages((prev) => [...prev, { role: 'assistant', content: resp.answer }])
    } catch (err) {
      setChatMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: `请求失败：${err instanceof Error ? err.message : '未知错误'}`
        }
      ])
    } finally {
      setChatLoading(false)
    }
  }

  const normalizeDescription = (description: string | null) => {
    if (!description) return '暂无地点介绍'
    if (description.startsWith('Imported from eBird recent observations')) {
      return '该地点来自 eBird 最近观测记录导入。'
    }
    return description
  }

  return (
    <div className="page-shell">
      <div className="glow glow-1" />
      <div className="glow glow-2" />

      <header className="topbar">
        <div className="brand-wrap">
          <div className="brand-main">羽·迹</div>
          <div className="brand-sub">观鸟拍摄地图指南</div>
        </div>

        <div className="controls-wrap">
          <label className="field">
            <span>月份</span>
            <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTHS.map((m) => (
                <option key={m} value={m}>
                  {m}月
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>类型</span>
            <select value={spotFilter} onChange={(e) => setSpotFilter(e.target.value as SpotFilter)}>
              {Object.entries(TYPE_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>

      <main className="layout">
        <section className="map-card">
          <div className="map-head">
            <div className="map-title">
              <strong>{seasonOf(month)}</strong> · {month}月热点分布
            </div>

            <div className="map-head-side">
              <div className="map-layer-switch">
                <button
                  className={heatmapEnabled ? 'active' : ''}
                  onClick={() => setHeatmapEnabled((prev) => !prev)}
                >
                  热力层{heatmapEnabled ? '开' : '关'}
                </button>
                {loadingHeatmap && <span className="muted">热力加载中...</span>}
              </div>

              <div className="legend">
                <span><i className="dot migrant" />迁徙</span>
                <span><i className="dot resident" />留鸟</span>
                <span><i className="dot wetland" />湿地</span>
              </div>
            </div>
          </div>

          <div className="map-zone">
            {amapEnabled ? (
              <>
                <div
                  ref={mapContainerRef}
                  className="amap-container"
                />
                {!mapReady && <div className="status">地图初始化中...</div>}
              </>
            ) : (
              <div className="status">未配置高德 Key，地图不可用。</div>
            )}

            {loadingSpots && <div className="status">加载热点中...</div>}
            {!loadingSpots && spots.length === 0 && <div className="status">当前筛选条件暂无数据</div>}
          </div>

          <div className="map-foot">
            <span>热点数量：{spots.length}</span>
            <span>
              {selectedSpot
                ? `已选中：${selectedSpot.name}`
                : amapEnabled
                  ? '拖拽或缩放地图后，将按当前视野过滤热点'
                  : '请先配置高德 Key'}
            </span>
            <span>{heatmapEnabled ? `热力点：${heatmap.length}` : '热力层已关闭'}</span>
          </div>
        </section>

        <aside className="detail-card">
          {!selectedSpotId && <div className="empty">选择一个热点后显示地点详情</div>}
          {loadingDetail && <div className="empty">加载详情中...</div>}
          {!loadingDetail && spotDetail && (
            <div className="detail-content">
              <h2>{spotDetail.name}</h2>
              <p className="muted">{spotDetail.province} · 难度 {spotDetail.difficulty}</p>
              <p>{normalizeDescription(spotDetail.description)}</p>

              <div className="stats-grid">
                <div>
                  <span>全年鸟种</span>
                  <strong>{spotDetail.bird_count_total}</strong>
                </div>
                <div>
                  <span>本月鸟种</span>
                  <strong>{spotDetail.bird_count_month}</strong>
                </div>
                <div>
                  <span>最佳时段</span>
                  <strong>{spotDetail.best_hours || '-'}</strong>
                </div>
                <div>
                  <span>面积(km²)</span>
                  <strong>{spotDetail.area_km2 ?? '-'}</strong>
                </div>
              </div>

              <h3>本月鸟种列表</h3>
              <ul className="bird-list">
                {spotDetail.sightings.length === 0 && <li>当前月份暂无记录</li>}
                {spotDetail.sightings.map((item) => (
                  <li key={item.bird.id}>
                    <div className="bird-main">
                      {item.bird.icon_url ? (
                        <img src={item.bird.icon_url} alt={item.bird.name_zh} className="bird-thumb" loading="lazy" />
                      ) : (
                        <div className="bird-thumb bird-thumb-placeholder" aria-hidden>
                          鸟
                        </div>
                      )}
                      <div className="bird-name">
                        <strong>{item.bird.name_zh}</strong>
                        <small>{item.bird.name_latin}</small>
                      </div>
                    </div>
                    <div className="bird-side">
                      <span className={`rarity ${item.bird.rarity}`}>{rarityTag(item.bird.rarity)}</span>
                      <span>{Math.round(item.probability * 100)}%</span>
                      <button
                        className="plain-link"
                        onClick={() => navigate(`/birds?bird=${encodeURIComponent(item.bird.id)}&month=${month}`)}
                      >
                        查看鸟种详情
                      </button>
                    </div>
                  </li>
                ))}
              </ul>

              <h3>拍摄贴士</h3>
              <ul className="tips-list">
                {spotDetail.tips.map((tip, idx) => (
                  <li key={`${tip}-${idx}`}>{tip}</li>
                ))}
                {spotDetail.tips.length === 0 && <li>暂无贴士</li>}
              </ul>

              <div className="detail-actions">
                <button
                  className="primary"
                  onClick={() => navigate(`/location/${spotDetail.id}?month=${month}`)}
                >
                  查看完整详情
                </button>
                <button
                  onClick={() => {
                    setChatOpen(true)
                    submitQuestion(`${spotDetail.name}${month}月拍摄建议`)
                  }}
                >
                  向 AI 深入了解
                </button>
              </div>
            </div>
          )}
        </aside>
      </main>

      {error && <div className="toast">{error}</div>}

      <button className="chat-fab" onClick={() => setChatOpen((prev) => !prev)}>
        {chatOpen ? '收起问答' : '智能问答'}
      </button>

      {chatOpen && (
        <section className="chat-panel">
          <div className="chat-head">智能问答（当前为本地测试模式）</div>
          <div className="suggestions">
            {suggestions.map((question) => (
              <button key={question} onClick={() => submitQuestion(question)}>
                {question}
              </button>
            ))}
          </div>

          <div className="chat-log">
            {chatMessages.map((msg, idx) => (
              <div key={`${msg.role}-${idx}`} className={`msg ${msg.role}`}>
                {msg.content}
              </div>
            ))}
          </div>

          <div className="chat-input-wrap">
            <input
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="例如：北戴河4月有哪些猛禽？"
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitQuestion()
              }}
            />
            <button onClick={() => submitQuestion()} disabled={chatLoading}>
              {chatLoading ? '发送中' : '发送'}
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
