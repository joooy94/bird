import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import GlobeMap, { type GlobePreset, type GlobeView, type WeatherLayer } from '../components/GlobeMap'
import { getSpotDetail, getSpots } from '../api'
import type { SpotDetail, SpotSummary } from '../types'

type SpotFilter = 'all' | 'migrant' | 'resident' | 'wetland'

const MONTHS = Array.from({ length: 12 }, (_, idx) => idx + 1)
const TYPE_LABEL: Record<SpotFilter, string> = {
  all: '全部',
  migrant: '迁徙',
  resident: '留鸟',
  wetland: '湿地'
}
const WEATHER_LABEL: Record<WeatherLayer, string> = {
  off: '关闭',
  clouds_new: '云层',
  precipitation_new: '降水',
  temp_new: '温度',
  wind_new: '风场'
}

function rarityTag(rarity: string): string {
  if (rarity === 'endangered') return '濒危'
  if (rarity === 'rare') return '稀有'
  return '常见'
}

export default function GlobePage() {
  const navigate = useNavigate()
  const [month, setMonth] = useState<number>(new Date().getMonth() + 1)
  const [spotFilter, setSpotFilter] = useState<SpotFilter>('all')
  const [view, setView] = useState<GlobeView>('globe')
  const [weatherLayer, setWeatherLayer] = useState<WeatherLayer>('off')
  const [introCollapsed, setIntroCollapsed] = useState(true)
  const [focusPreset, setFocusPreset] = useState<GlobePreset>('national')
  const [focusSeq, setFocusSeq] = useState(0)
  const [spots, setSpots] = useState<SpotSummary[]>([])
  const [selectedSpotId, setSelectedSpotId] = useState<string | null>(null)
  const [spotDetail, setSpotDetail] = useState<SpotDetail | null>(null)
  const [loadingSpots, setLoadingSpots] = useState(false)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setLoadingSpots(true)
    setError(null)

    getSpots(month, spotFilter, undefined, 'global')
      .then((data) => {
        if (!active) return
        setSpots(data)
      })
      .catch((err) => {
        if (!active) return
        setError(err instanceof Error ? err.message : '热点加载失败')
        setSpots([])
      })
      .finally(() => {
        if (active) setLoadingSpots(false)
      })

    return () => {
      active = false
    }
  }, [month, spotFilter])

  useEffect(() => {
    if (selectedSpotId && !spots.some((spot) => spot.id === selectedSpotId)) {
      setSelectedSpotId(null)
      setSpotDetail(null)
    }
  }, [spots, selectedSpotId])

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
        setError(err instanceof Error ? err.message : '详情加载失败')
      })
      .finally(() => {
        if (active) setLoadingDetail(false)
      })

    return () => {
      active = false
    }
  }, [selectedSpotId, month])

  const selectedSpot = useMemo(
    () => spots.find((spot) => spot.id === selectedSpotId) ?? null,
    [spots, selectedSpotId]
  )

  const applyPreset = (preset: GlobePreset) => {
    setView('globe')
    setFocusPreset(preset)
    setFocusSeq((prev) => prev + 1)
  }

  return (
    <div className="page-shell">
      <div className="glow glow-1" />
      <div className="glow glow-2" />

      <header className="topbar">
        <div className="brand-wrap">
          <div className="brand-main-row">
            <div className="brand-main">羽·迹</div>
            <button
              type="button"
              className="brand-fold-btn"
              onClick={() => setIntroCollapsed((value) => !value)}
            >
              {introCollapsed ? '展开介绍' : '收起介绍'}
            </button>
          </div>
          {!introCollapsed && <div className="brand-sub">半球体地图 · 观鸟拍摄导航</div>}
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

          <label className="field">
            <span>天气层</span>
            <select value={weatherLayer} onChange={(e) => setWeatherLayer(e.target.value as WeatherLayer)}>
              {Object.entries(WEATHER_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>

          <button className="globe-view-switch" onClick={() => setView((v) => (v === 'globe' ? 'flat' : 'globe'))}>
            {view === 'globe' ? '切换平面' : '切换球体'}
          </button>
        </div>
      </header>

      <main className="layout globe-layout">
        <section className="map-card globe-map-card">
          <div className="map-head">
            <div className="map-title">
              <strong>{month}月</strong> · 全球观鸟热点半球视图
            </div>
            <div className="map-head-side">
              <div className="globe-preset-row">
                <button
                  className={focusPreset === 'east' ? 'active' : ''}
                  onClick={() => applyPreset('east')}
                >
                  华东沿海
                </button>
                <button
                  className={focusPreset === 'southwest' ? 'active' : ''}
                  onClick={() => applyPreset('southwest')}
                >
                  西南山地
                </button>
                <button
                  className={focusPreset === 'northeast' ? 'active' : ''}
                  onClick={() => applyPreset('northeast')}
                >
                  东北湿地
                </button>
                <button
                  className={focusPreset === 'national' ? 'active' : ''}
                  onClick={() => applyPreset('national')}
                >
                  全国总览
                </button>
              </div>
              <div className="legend">
                <span><i className="dot migrant" />迁徙</span>
                <span><i className="dot resident" />留鸟</span>
                <span><i className="dot wetland" />湿地</span>
              </div>
              <div className="terrain-legend">
                <span><i className="terrain-chip ocean" />海洋</span>
                <span><i className="terrain-chip forest" />森林带</span>
                <span><i className="terrain-chip desert" />干旱/沙漠</span>
                <span><i className="terrain-chip mountain" />山地</span>
                <span><i className="terrain-chip wetland" />湿地</span>
              </div>
            </div>
          </div>

          <div className="globe-stage">
            <GlobeMap
              month={month}
              filter={spotFilter}
              spots={spots}
              view={view}
              weatherLayer={weatherLayer}
              selectedSpotId={selectedSpotId}
              onSpotSelect={setSelectedSpotId}
              onSpotDeselect={() => setSelectedSpotId(null)}
              onViewChange={setView}
              focusPreset={focusPreset}
              focusSeq={focusSeq}
            />
            {loadingSpots && <div className="status">加载球体热点中...</div>}
            {!loadingSpots && spots.length === 0 && <div className="status">当前筛选条件暂无热点</div>}
          </div>
        </section>

        <aside className="detail-card">
          {!selectedSpotId && <div className="empty">点击球体热点后显示地点详情</div>}
          {loadingDetail && <div className="empty">加载详情中...</div>}
          {!loadingDetail && spotDetail && (
            <div className="detail-content">
              <h2>{spotDetail.name}</h2>
              <p className="muted">{spotDetail.province} · 难度 {spotDetail.difficulty}</p>
              <p>{spotDetail.description || '暂无地点简介'}</p>

              <div className="stats-grid">
                <div>
                  <span>记录鸟种数</span>
                  <strong>{spotDetail.stats?.species_total ?? spotDetail.bird_count_total}</strong>
                </div>
                <div>
                  <span>本月鸟种数</span>
                  <strong>{spotDetail.bird_count_month}</strong>
                </div>
                <div>
                  <span>保护面积</span>
                  <strong>{spotDetail.stats?.area ?? '-'}</strong>
                </div>
                <div>
                  <span>最佳时段</span>
                  <strong>{spotDetail.best_hours || '-'}</strong>
                </div>
              </div>

              <h3>本月鸟种（Top 8）</h3>
              <ul className="bird-list">
                {spotDetail.sightings.slice(0, 8).map((item) => (
                  <li key={item.bird_id ?? item.bird.id}>
                    <div className="bird-main">
                      {item.bird.icon_url ? (
                        <img src={item.bird.icon_url} alt={item.bird.name_zh} className="bird-thumb" loading="lazy" />
                      ) : (
                        <div className="bird-thumb bird-thumb-placeholder">鸟</div>
                      )}
                      <div className="bird-name">
                        <strong>{item.name_zh ?? item.bird.name_zh}</strong>
                        <small>{item.name_latin ?? item.bird.name_latin}</small>
                      </div>
                    </div>
                    <div className="bird-side">
                      <span className={`rarity ${item.rarity ?? item.bird.rarity}`}>
                        {rarityTag(item.rarity ?? item.bird.rarity)}
                      </span>
                      <span>{Math.round(item.probability * 100)}%</span>
                      <button
                        className="plain-link"
                        onClick={() => navigate(`/birds?bird=${encodeURIComponent(item.bird.id)}&month=${month}`)}
                      >
                        鸟种详情
                      </button>
                    </div>
                  </li>
                ))}
              </ul>

              <h3>周边热点（50km）</h3>
              <ul className="tips-list">
                {(spotDetail.nearby ?? []).slice(0, 6).map((near) => (
                  <li key={near.id}>
                    {near.name}
                    <span className="muted"> · {near.distance_km} km</span>
                  </li>
                ))}
                {(spotDetail.nearby ?? []).length === 0 && <li>暂无周边热点</li>}
              </ul>
            </div>
          )}
        </aside>
      </main>

      <div className="map-foot">
        <span>热点数量：{spots.length}</span>
        <span>{selectedSpot ? `已选中：${selectedSpot.name}` : '点击球体立柱查看详情'}</span>
      </div>

      {error && <div className="toast">{error}</div>}
    </div>
  )
}
