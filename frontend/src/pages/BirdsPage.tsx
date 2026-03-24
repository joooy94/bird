import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { getBirdInfo, getBirdPhoto, getBirdTaxonomy, listBirds } from '../api'
import { loadAmap } from '../lib/amap'
import type { BirdInfoPayload, BirdLite, BirdTaxonomyOrder } from '../types'

type BirdCategory = 'all' | '猛禽' | '涉禽' | '鸣禽' | '游禽' | '走禽'
type BirdRarityFilter = 'all' | 'common' | 'rare' | 'endangered'
type BirdSort = 'alpha' | 'rarity' | 'month_probability'

type TaxonomyBird = BirdLite & {
  order_name_zh: string
  family_name_zh: string
}

const MONTHS = Array.from({ length: 12 }, (_, idx) => idx + 1)
const CHINA_MAP_CENTER: [number, number] = [104.3, 35.8]

function rarityLabel(rarity: string): string {
  if (rarity === 'endangered') return '濒危'
  if (rarity === 'rare') return '稀有'
  return '常见'
}

function introSourceLabel(source: string): string {
  if (source === 'inaturalist_wikipedia') return 'iNaturalist / Wikipedia'
  if (source === 'wikipedia_zh') return 'Wikipedia 中文'
  if (source === 'wikipedia_en') return 'Wikipedia 英文'
  return '本地描述'
}

function flattenTaxonomy(rows: BirdTaxonomyOrder[]): TaxonomyBird[] {
  const birds: TaxonomyBird[] = []
  for (const order of rows) {
    for (const family of order.families) {
      for (const bird of family.birds) {
        birds.push({
          ...bird,
          order_name_zh: order.order_name_zh,
          family_name_zh: family.family_name_zh
        })
      }
    }
  }
  return birds
}

function locateBird(rows: BirdTaxonomyOrder[], birdId: string): { order: string; family: string } | null {
  for (const order of rows) {
    for (const family of order.families) {
      if (family.birds.some((bird) => bird.id === birdId)) {
        return {
          order: order.order_name_zh,
          family: family.family_name_zh
        }
      }
    }
  }
  return null
}

function dedupeGallery(payload: BirdInfoPayload | null): string[] {
  if (!payload) return []
  const urls = [
    ...(payload.photo.gallery?.map((item) => item.url) ?? []),
    payload.photo.url,
    payload.bird.icon_url
  ]
    .filter(Boolean)
    .map((item) => String(item))

  const seen = new Set<string>()
  const result: string[] = []
  for (const url of urls) {
    if (seen.has(url)) continue
    seen.add(url)
    result.push(url)
  }
  return result
}

export default function BirdsPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const amapKey = (import.meta.env.VITE_AMAP_KEY as string | undefined)?.trim()
  const hasAmapKey = Boolean(amapKey)
  const miniMapContainerRef = useRef<HTMLDivElement | null>(null)
  const miniMapRef = useRef<any>(null)
  const miniMapOverlayRef = useRef<any[]>([])

  const [month, setMonth] = useState<number>(() => {
    const raw = Number(searchParams.get('month'))
    if (raw >= 1 && raw <= 12) return raw
    return new Date().getMonth() + 1
  })
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState<BirdCategory>('all')
  const [rarityFilter, setRarityFilter] = useState<BirdRarityFilter>('all')
  const [sortBy, setSortBy] = useState<BirdSort>('alpha')

  const [taxonomy, setTaxonomy] = useState<BirdTaxonomyOrder[]>([])
  const [loadingTaxonomy, setLoadingTaxonomy] = useState(false)

  const [selectedOrder, setSelectedOrder] = useState<string | null>(null)
  const [selectedFamily, setSelectedFamily] = useState<string | null>(null)
  const [selectedBirdId, setSelectedBirdId] = useState<string | null>(null)

  const [openOrders, setOpenOrders] = useState<Set<string>>(new Set())
  const [openFamilies, setOpenFamilies] = useState<Set<string>>(new Set())

  const [info, setInfo] = useState<BirdInfoPayload | null>(null)
  const [loadingInfo, setLoadingInfo] = useState(false)
  const [activeAudioUrl, setActiveAudioUrl] = useState<string | null>(null)
  const [previewPhotos, setPreviewPhotos] = useState<Record<string, string>>({})
  const [monthProbabilityByBird, setMonthProbabilityByBird] = useState<Record<string, number>>({})
  const [favorites, setFavorites] = useState<Set<string>>(new Set())
  const [photoIndex, setPhotoIndex] = useState(0)
  const [error, setError] = useState<string | null>(null)

  const allBirds = useMemo(() => flattenTaxonomy(taxonomy), [taxonomy])

  useEffect(() => {
    let active = true
    setLoadingTaxonomy(true)
    setError(null)

    getBirdTaxonomy()
      .then((rows) => {
        if (!active) return
        setTaxonomy(rows)

        const initialOpenOrders = new Set<string>(rows.slice(0, 2).map((item) => item.order_name_zh))
        setOpenOrders(initialOpenOrders)

        const queryBirdId = searchParams.get('bird')
        const flattened = flattenTaxonomy(rows)
        const initialBird = queryBirdId && flattened.some((bird) => bird.id === queryBirdId)
          ? queryBirdId
          : flattened[0]?.id ?? null

        if (initialBird) {
          setSelectedBirdId(initialBird)
          const located = locateBird(rows, initialBird)
          if (located) {
            setSelectedOrder(located.order)
            setSelectedFamily(located.family)
            setOpenOrders(new Set([located.order]))
            setOpenFamilies(new Set([`${located.order}::${located.family}`]))
          }
        }
      })
      .catch((err) => {
        if (!active) return
        setTaxonomy([])
        setError(err instanceof Error ? err.message : '鸟类分类加载失败')
      })
      .finally(() => {
        if (active) setLoadingTaxonomy(false)
      })

    return () => {
      active = false
    }
  }, [searchParams])

  useEffect(() => {
    let active = true
    listBirds({ month })
      .then((rows) => {
        if (!active) return
        const map: Record<string, number> = {}
        rows.forEach((row) => {
          map[row.id] = Number(row.month_probability ?? 0)
        })
        setMonthProbabilityByBird(map)
      })
      .catch(() => {
        if (!active) return
        setMonthProbabilityByBird({})
      })

    return () => {
      active = false
    }
  }, [month])

  useEffect(() => {
    if (!selectedBirdId) {
      setInfo(null)
      setActiveAudioUrl(null)
      return
    }

    let active = true
    setLoadingInfo(true)

    getBirdInfo(selectedBirdId, month)
      .then((payload) => {
        if (!active) return
        setInfo(payload)
        if (payload.audio.items.length > 0) {
          setActiveAudioUrl((prev) => (
            prev && payload.audio.items.some((item) => item.file === prev) ? prev : payload.audio.items[0].file
          ))
        } else {
          setActiveAudioUrl(null)
        }
      })
      .catch((err) => {
        if (!active) return
        setInfo(null)
        setError(err instanceof Error ? err.message : '鸟种详情加载失败')
      })
      .finally(() => {
        if (active) setLoadingInfo(false)
      })

    return () => {
      active = false
    }
  }, [selectedBirdId, month])

  useEffect(() => {
    setPhotoIndex(0)
  }, [info?.bird.id])

  const filteredBirds = useMemo(() => {
    let rows = allBirds

    if (selectedFamily) {
      rows = rows.filter((bird) => bird.family_name_zh === selectedFamily)
    } else if (selectedOrder) {
      rows = rows.filter((bird) => bird.order_name_zh === selectedOrder)
    }

    if (category !== 'all') {
      rows = rows.filter((bird) => bird.category === category)
    }

    if (rarityFilter !== 'all') {
      rows = rows.filter((bird) => bird.rarity === rarityFilter)
    }

    const keyword = search.trim().toLowerCase()
    if (keyword) {
      rows = rows.filter((bird) => {
        const zh = bird.name_zh.toLowerCase()
        const latin = bird.name_latin.toLowerCase()
        return zh.includes(keyword) || latin.includes(keyword)
      })
    }

    const rarityRank: Record<string, number> = { endangered: 0, rare: 1, common: 2 }
    rows = [...rows].sort((a, b) => {
      if (sortBy === 'rarity') {
        return (rarityRank[a.rarity] ?? 9) - (rarityRank[b.rarity] ?? 9)
      }
      if (sortBy === 'month_probability') {
        const pa = monthProbabilityByBird[a.id] ?? 0
        const pb = monthProbabilityByBird[b.id] ?? 0
        if (pb !== pa) return pb - pa
        return a.name_zh.localeCompare(b.name_zh, 'zh-Hans-CN')
      }
      return a.name_zh.localeCompare(b.name_zh, 'zh-Hans-CN')
    })

    return rows
  }, [allBirds, selectedOrder, selectedFamily, category, rarityFilter, search, sortBy, monthProbabilityByBird])

  useEffect(() => {
    const targets = filteredBirds
      .filter((bird) => !bird.icon_url && !previewPhotos[bird.id])
      .slice(0, 12)
    if (targets.length === 0) return

    let active = true
    Promise.all(
      targets.map(async (bird) => {
        try {
          const row = await getBirdPhoto(bird.id)
          return { id: bird.id, url: row.url || '' }
        } catch {
          return { id: bird.id, url: '' }
        }
      })
    ).then((rows) => {
      if (!active) return
      setPreviewPhotos((prev) => {
        const next = { ...prev }
        rows.forEach((row) => {
          if (row.url && !next[row.id]) next[row.id] = row.url
        })
        return next
      })
    })

    return () => {
      active = false
    }
  }, [filteredBirds, previewPhotos])

  const gallery = useMemo(() => dedupeGallery(info), [info])

  const monthChart = useMemo(() => {
    const map: Record<number, number> = {}
    info?.monthly_frequency.forEach((row) => {
      map[row.month] = row.record_count
    })
    return MONTHS.map((m) => ({
      month: m,
      value: map[m] ?? 0
    }))
  }, [info])

  const maxMonthValue = useMemo(() => {
    const max = Math.max(...monthChart.map((item) => item.value), 0)
    return max > 0 ? max : 1
  }, [monthChart])

  const distributionPoints = useMemo(() => {
    const rows = info?.distribution.points ?? []
    return rows
      .map((item) => ({
        ...item,
        lat: Number(item.lat),
        lng: Number(item.lng),
        count: Number(item.count) || 0
      }))
      .filter((item) => Number.isFinite(item.lat) && Number.isFinite(item.lng))
      .slice(0, 420)
  }, [info])

  const activePhotoIndex = useMemo(() => {
    if (gallery.length === 0) return 0
    return Math.min(photoIndex, gallery.length - 1)
  }, [gallery, photoIndex])

  const activePhoto = gallery[activePhotoIndex] ?? null

  const selectedBird = useMemo(
    () => allBirds.find((bird) => bird.id === selectedBirdId) ?? null,
    [allBirds, selectedBirdId]
  )

  useEffect(() => {
    if (gallery.length === 0 && photoIndex !== 0) {
      setPhotoIndex(0)
      return
    }
    if (gallery.length > 0 && photoIndex > gallery.length - 1) {
      setPhotoIndex(gallery.length - 1)
    }
  }, [gallery.length, photoIndex])

  useEffect(() => {
    if (!info || !hasAmapKey || !miniMapContainerRef.current) return

    if (miniMapRef.current && miniMapRef.current.getContainer() !== miniMapContainerRef.current) {
      miniMapRef.current.destroy()
      miniMapRef.current = null
      miniMapOverlayRef.current = []
    }

    let cancelled = false
    loadAmap()
      .then((AMap) => {
        if (cancelled || !miniMapContainerRef.current) return

        if (!miniMapRef.current) {
          const map = new AMap.Map(miniMapContainerRef.current, {
            center: CHINA_MAP_CENTER,
            zoom: 4,
            minZoom: 3,
            maxZoom: 7,
            zoomEnable: true,
            dragEnable: true,
            scrollWheel: false,
            doubleClickZoom: false,
            keyboardEnable: false
          })
          map.addControl(new AMap.Scale())
          map.setLimitBounds(new AMap.Bounds([73, 18], [135, 54]))
          miniMapRef.current = map
        }

        const map = miniMapRef.current
        if (!map) return

        miniMapOverlayRef.current.forEach((overlay) => overlay.setMap?.(null))
        miniMapOverlayRef.current = []

        const maxCount = distributionPoints.reduce((max, item) => Math.max(max, Number(item.count) || 0), 0)
        const overlays: any[] = []

        distributionPoints.forEach((point) => {
          const count = Number(point.count) || 1
          const radius = Math.max(4, Math.min(14, 4 + Math.sqrt(count)))
          const ratio = maxCount > 0 ? count / maxCount : 0
          const marker = new AMap.CircleMarker({
            center: [point.lng, point.lat],
            radius,
            strokeColor: '#b02f1f',
            strokeWeight: 1,
            fillColor: ratio > 0.6 ? '#c43326' : '#df6b3e',
            fillOpacity: 0.65,
            zIndex: 130
          })
          marker.setTitle(`${point.month}月 · 历史记录 ${count}`)
          marker.setMap(map)
          overlays.push(marker)
        })

        miniMapOverlayRef.current = overlays
        if (overlays.length > 0) {
          map.setFitView(overlays, false, [24, 24, 24, 24], 6)
        } else {
          map.setZoomAndCenter(4, CHINA_MAP_CENTER, false)
        }
      })
      .catch(() => {
        // degraded text is rendered in panel; keep map area stable
      })

    return () => {
      cancelled = true
    }
  }, [distributionPoints, hasAmapKey, info])

  useEffect(() => {
    return () => {
      miniMapOverlayRef.current.forEach((overlay) => overlay.setMap?.(null))
      miniMapOverlayRef.current = []
      if (miniMapRef.current) {
        miniMapRef.current.destroy()
        miniMapRef.current = null
      }
    }
  }, [])

  const setScopeToOrder = (orderName: string) => {
    setSelectedOrder(orderName)
    setSelectedFamily(null)
  }

  const setScopeToFamily = (orderName: string, familyName: string) => {
    setSelectedOrder(orderName)
    setSelectedFamily(familyName)
  }

  const clearScope = () => {
    setSelectedOrder(null)
    setSelectedFamily(null)
  }

  return (
    <div className="page-shell birds-page-shell">
      <section className="detail-card birds-page-card birds-workbench-shell">
        <div className="location-page-head birds-page-head">
          <div>
            <h1>鸟种百科</h1>
            <p className="muted">按目/科/种浏览，并加载图片、音频、分布聚合信息。</p>
          </div>

          <div className="location-birds-toolbar birds-main-toolbar">
            <label className="field birds-search-field">
              <span>关键词</span>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索中文名或学名"
              />
            </label>

            <label className="field">
              <span>分类</span>
              <select value={category} onChange={(e) => setCategory(e.target.value as BirdCategory)}>
                <option value="all">全部</option>
                <option value="猛禽">猛禽</option>
                <option value="涉禽">涉禽</option>
                <option value="鸣禽">鸣禽</option>
                <option value="游禽">游禽</option>
                <option value="走禽">走禽</option>
              </select>
            </label>

            <label className="field">
              <span>稀有度</span>
              <select value={rarityFilter} onChange={(e) => setRarityFilter(e.target.value as BirdRarityFilter)}>
                <option value="all">全部</option>
                <option value="common">常见</option>
                <option value="rare">稀有</option>
                <option value="endangered">濒危</option>
              </select>
            </label>

            <label className="field">
              <span>排序</span>
              <select value={sortBy} onChange={(e) => setSortBy(e.target.value as BirdSort)}>
                <option value="alpha">按名称</option>
                <option value="rarity">按稀有度</option>
                <option value="month_probability">按本月概率</option>
              </select>
            </label>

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

        <div className="birds-workbench">
          <aside className="taxonomy-pane">
            <div className="taxonomy-head">
              <strong>分类树</strong>
              <button className="plain-link" onClick={clearScope}>清除筛选</button>
            </div>

            {loadingTaxonomy && <div className="empty birds-empty">加载分类中...</div>}
            {!loadingTaxonomy && taxonomy.length === 0 && <div className="empty birds-empty">暂无分类数据</div>}

            {!loadingTaxonomy && taxonomy.length > 0 && (
              <div className="taxonomy-tree">
                {taxonomy.map((order) => {
                  const orderOpen = openOrders.has(order.order_name_zh)
                  return (
                    <div className="taxonomy-order" key={order.order_name_zh}>
                      <div className="taxonomy-order-row">
                        <button
                          className="taxonomy-toggle"
                          onClick={() => {
                            setOpenOrders((prev) => {
                              if (prev.has(order.order_name_zh)) return new Set()
                              return new Set([order.order_name_zh])
                            })
                          }}
                        >
                          {orderOpen ? '▾' : '▸'}
                        </button>
                        <button
                          className={`taxonomy-scope-btn ${selectedOrder === order.order_name_zh && !selectedFamily ? 'active' : ''}`}
                          onClick={() => setScopeToOrder(order.order_name_zh)}
                        >
                          {order.order_name_zh} ({order.bird_count})
                        </button>
                      </div>

                      {orderOpen && (
                        <div className="taxonomy-family-list">
                          {order.families.map((family) => {
                            const familyKey = `${order.order_name_zh}::${family.family_name_zh}`
                            const familyOpen = openFamilies.has(familyKey)
                            return (
                              <div className="taxonomy-family" key={familyKey}>
                                <div className="taxonomy-family-row">
                                  <button
                                    className="taxonomy-toggle"
                                    onClick={() => {
                                      setOpenFamilies((prev) => {
                                        if (prev.has(familyKey)) return new Set()
                                        return new Set([familyKey])
                                      })
                                    }}
                                  >
                                    {familyOpen ? '▾' : '▸'}
                                  </button>
                                  <button
                                    className={`taxonomy-scope-btn ${selectedFamily === family.family_name_zh ? 'active' : ''}`}
                                    onClick={() => setScopeToFamily(order.order_name_zh, family.family_name_zh)}
                                  >
                                    {family.family_name_zh} ({family.bird_count})
                                  </button>
                                </div>

                                {familyOpen && (
                                  <div className="taxonomy-bird-list">
                                    {family.birds.map((bird) => (
                                      <button
                                        key={bird.id}
                                        className={`taxonomy-bird-btn ${selectedBirdId === bird.id ? 'active' : ''}`}
                                        onClick={() => setSelectedBirdId(bird.id)}
                                      >
                                        {bird.name_zh}
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </aside>

          <section className="bird-list-pane">
            <div className="bird-list-head">
              <strong>鸟种列表</strong>
              <span className="muted">共 {filteredBirds.length} 条</span>
            </div>

            <div className="bird-compact-grid">
              {filteredBirds.map((bird) => {
                const monthProb = Math.round((monthProbabilityByBird[bird.id] ?? 0) * 100)
                const favorite = favorites.has(bird.id)
                return (
                  <article
                    key={bird.id}
                    className={`bird-compact-card ${selectedBirdId === bird.id ? 'active' : ''}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedBirdId(bird.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setSelectedBirdId(bird.id)
                      }
                    }}
                  >
                    <button
                      type="button"
                      className={`favorite-chip ${favorite ? 'active' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        setFavorites((prev) => {
                          const next = new Set(prev)
                          if (next.has(bird.id)) next.delete(bird.id)
                          else next.add(bird.id)
                          return next
                        })
                      }}
                      title="收藏（占位）"
                    >
                      ♥
                    </button>

                    {(bird.icon_url || previewPhotos[bird.id]) ? (
                      <img src={bird.icon_url || previewPhotos[bird.id]} alt={bird.name_zh} loading="lazy" />
                    ) : (
                      <div className="bird-thumb bird-thumb-placeholder">鸟</div>
                    )}

                    <div className="body">
                      <strong>{bird.name_zh}</strong>
                      <small>{bird.name_latin}</small>
                      <div className="bird-compact-meta">
                        <span>{bird.order_name_zh} / {bird.family_name_zh}</span>
                        <span className={`rarity ${bird.rarity}`}>{rarityLabel(bird.rarity)}</span>
                      </div>
                      <div className="bird-month-prob">本月概率：{monthProb}%</div>
                    </div>
                  </article>
                )
              })}

              {filteredBirds.length === 0 && <div className="empty birds-empty">当前筛选没有结果</div>}
            </div>
          </section>

          <aside className="bird-info-pane">
            {!selectedBirdId && <div className="empty birds-empty">请先选择一个鸟种</div>}
            {selectedBirdId && loadingInfo && <div className="empty birds-empty">加载鸟种详情中...</div>}
            {selectedBirdId && !loadingInfo && !info && <div className="empty birds-empty">详情加载失败</div>}

            {selectedBirdId && !loadingInfo && info && (
              <div className="bird-info-content">
                <div className="bird-info-hero">
                  {activePhoto ? (
                    <img src={activePhoto} alt={info.bird.name_zh} loading="lazy" />
                  ) : (
                    <div className="bird-info-placeholder">暂无图片</div>
                  )}
                  {gallery.length > 1 && (
                    <div className="hero-carousel-controls">
                      <button
                        type="button"
                        onClick={() => setPhotoIndex((prev) => (prev - 1 + gallery.length) % gallery.length)}
                      >
                        ‹
                      </button>
                      <span>{activePhotoIndex + 1}/{gallery.length}</span>
                      <button
                        type="button"
                        onClick={() => setPhotoIndex((prev) => (prev + 1) % gallery.length)}
                      >
                        ›
                      </button>
                    </div>
                  )}
                  {gallery.length > 1 && (
                    <div className="hero-carousel-thumbs">
                      {gallery.map((url, idx) => (
                        <button
                          type="button"
                          key={`${url}-${idx}`}
                          className={`hero-carousel-thumb ${idx === activePhotoIndex ? 'active' : ''}`}
                          onClick={() => setPhotoIndex(idx)}
                          aria-label={`切换到第${idx + 1}张图片`}
                        >
                          <img src={url} alt={`${info.bird.name_zh} 第${idx + 1}张`} loading="lazy" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bird-info-head">
                  <h2>{info.bird.name_zh}</h2>
                  <p className="muted">{info.bird.name_latin}</p>
                  <div className="bird-info-tags">
                    <span className={`rarity ${info.bird.rarity}`}>{rarityLabel(info.bird.rarity)}</span>
                    <span>{info.taxonomy.order_name_zh}</span>
                    <span>{info.taxonomy.family_name_zh}</span>
                    {info.partial && <span className="degraded-pill">部分降级</span>}
                  </div>
                </div>

                <p className="bird-info-desc">{info.morphology.text || info.bird.description || '暂无形态描述'}</p>

                <section className="bird-section">
                  <h3>百科介绍</h3>
                  <p className="bird-info-desc">{info.introduction.text || '暂无百科介绍'}</p>
                  <div className="birds-mini-note muted">
                    来源：{introSourceLabel(info.introduction.source)}
                    {info.introduction.url && (
                      <>
                        {' · '}
                        <a href={info.introduction.url} target="_blank" rel="noreferrer">查看原文</a>
                      </>
                    )}
                  </div>
                </section>

                <div className="bird-info-availability">
                  <span className={info.availability.has_photo ? 'ok' : 'no'}>图片：{info.availability.has_photo ? '有' : '暂无'}</span>
                  <span className={info.availability.has_audio ? 'ok' : 'no'}>音频：{info.availability.has_audio ? '有' : '暂无'}</span>
                  <span className={info.availability.has_distribution ? 'ok' : 'no'}>分布：{info.availability.has_distribution ? '有' : '暂无'}</span>
                </div>

                <section className="bird-section">
                  <h3>中国分布（历史目击）</h3>
                  <div className="bird-mini-map-wrap">
                    <div ref={miniMapContainerRef} className="bird-mini-map" />
                    {!hasAmapKey && (
                      <div className="bird-mini-map-empty">未配置高德 Key，无法显示分布地图</div>
                    )}
                    {hasAmapKey && distributionPoints.length === 0 && (
                      <div className="bird-mini-map-empty">暂无中国历史目击点</div>
                    )}
                  </div>
                  {hasAmapKey && (
                    <div className="bird-mini-map-legend">
                      <span className="dot" />
                      点越大表示该位置历史目击记录更多（可拖拽查看）。
                    </div>
                  )}
                </section>

                <section className="bird-section">
                  <h3>月份出现频率</h3>
                  <div className="month-frequency-chart">
                    {monthChart.map((item) => {
                      const h = Math.max(6, Math.round((item.value / maxMonthValue) * 68))
                      return (
                        <div key={item.month} className="month-frequency-bar-wrap" title={`${item.month}月：${item.value}`}>
                          <div className="month-frequency-bar" style={{ height: `${h}px` }} />
                          <span>{item.month}</span>
                        </div>
                      )
                    })}
                  </div>
                </section>

                <section className="bird-section">
                  <h3>鸟鸣音频</h3>
                  {info.audio.items.length === 0 && (
                    <div className="birds-empty-line">暂无音频{info.audio.message ? `（${info.audio.message}）` : ''}</div>
                  )}

                  {info.audio.items.length > 0 && (
                    <>
                      <div className="audio-list">
                        {info.audio.items.map((item) => (
                          <button
                            key={item.id}
                            className={`audio-item ${activeAudioUrl === item.file ? 'active' : ''}`}
                            onClick={() => setActiveAudioUrl(item.file)}
                          >
                            <strong>{item.english_name || item.scientific_name}</strong>
                            <small>
                              {item.quality ? `质量 ${item.quality}` : '质量未知'}
                              {item.length ? ` · ${item.length}` : ''}
                            </small>
                          </button>
                        ))}
                      </div>

                      {activeAudioUrl && (
                        <audio className="single-audio-player" controls src={activeAudioUrl} preload="none" />
                      )}
                    </>
                  )}
                </section>

                <section className="bird-section">
                  <h3>去哪里拍（中国）</h3>
                  <div className="where-to-watch-list">
                    {info.where_to_watch.map((spot) => (
                      <button
                        key={spot.id}
                        className="where-to-watch-item"
                        onClick={() => navigate(`/location/${spot.id}?month=${month}`)}
                      >
                        <strong>{spot.name}</strong>
                        <small>{spot.province} · 峰值 {spot.peak_probability}% · 活跃 {spot.active_months} 月</small>
                      </button>
                    ))}
                    {info.where_to_watch.length === 0 && <div className="birds-empty-line">暂无推荐热点</div>}
                  </div>
                </section>

                {info.degraded.length > 0 && (
                  <section className="bird-section degraded-block">
                    <h3>降级说明</h3>
                    <ul className="tips-list">
                      {info.degraded.map((item) => (
                        <li key={`${item.component}-${item.detail}`}>
                          {item.component}：
                          {item.detail.includes('XENO_API_KEY')
                            ? '音频服务未配置（需要配置 XENO_API_KEY）'
                            : item.detail}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                <div className="detail-actions">
                  <button className="primary" onClick={() => navigate('/classic')}>
                    回到地图
                  </button>
                  <button
                    onClick={() => {
                      if (!selectedBird) return
                      navigate(`/classic?bird=${encodeURIComponent(selectedBird.id)}`)
                    }}
                  >
                    在地图继续查看
                  </button>
                </div>
              </div>
            )}
          </aside>
        </div>
      </section>

      {error && <div className="toast">{error}</div>}
    </div>
  )
}
