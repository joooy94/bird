from collections import defaultdict
from datetime import date, datetime, timezone
from decimal import Decimal
import json
import math
from typing import Any, Optional
import urllib.parse
import urllib.request
from urllib.error import HTTPError, URLError

from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.db import get_conn, wait_for_db
from app.schemas import ChatRequest, ChatResponse


TYPE_COLOR = {
    "migrant": "#f59e0b",
    "resident": "#22c55e",
    "wetland": "#0ea5e9",
}

INAT_OBSERVATION_API = "https://api.inaturalist.org/v1/observations"
INAT_TAXA_API = "https://api.inaturalist.org/v1/taxa"
INAT_SOURCE = "inaturalist"
PHOTO_CACHE_TTL_SECONDS = 7 * 24 * 60 * 60
PHOTO_CACHE_TTL_SECONDS_ON_MISS = 12 * 60 * 60
XENO_RECORDING_API = "https://xeno-canto.org/api/3/recordings"
XENO_SOURCE = "xeno-canto"
AUDIO_CACHE_TTL_SECONDS = 30 * 24 * 60 * 60
AUDIO_CACHE_TTL_SECONDS_ON_MISS = 12 * 60 * 60
EBIRD_RECENT_API_BASE = "https://api.ebird.org/v2/data/obs"
EBIRD_SOURCE = "ebird"
WIKIPEDIA_SOURCE = "wikipedia"
CHINA_DISTRIBUTION_BOUNDS = {
    "min_lat": 18.0,
    "max_lat": 54.0,
    "min_lng": 73.0,
    "max_lng": 135.0,
}
GLOBAL_SPOT_GRID_DEG = 2.4
GLOBAL_SPOT_PAGE_LIMIT = 2
GLOBAL_SPOT_PER_PAGE = 200
GLOBAL_SPOT_LIMIT = 180
GLOBAL_SPOT_CACHE_TTL_SECONDS = 20 * 60
INTRO_CACHE_TTL_SECONDS = 30 * 24 * 60 * 60
INTRO_CACHE_TTL_SECONDS_ON_MISS = 3 * 24 * 60 * 60
GLOBAL_SPOT_ID_PREFIX = "inat_global_"
CHINA_SCOPE = "china"
GLOBAL_SCOPE = "global"
WETLAND_KEYWORDS = (
    "wetland",
    "marsh",
    "estuary",
    "coast",
    "beach",
    "delta",
    "lake",
    "river",
    "bay",
    "mangrove",
    "lagoon",
    "reservoir",
    "pond",
)

_global_spot_cache: dict[int, dict[str, Any]] = {}
OPENWEATHER_TILE_API_BASE = "https://tile.openweathermap.org/map"
OPENWEATHER_LAYERS = {"clouds_new", "precipitation_new", "temp_new", "wind_new"}


app = FastAPI(title=settings.APP_NAME)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup() -> None:
    wait_for_db()


def _parse_bounds(bounds: str) -> tuple[float, float, float, float]:
    parts = bounds.split(",")
    if len(parts) != 4:
        raise HTTPException(status_code=422, detail="bounds must be lng1,lat1,lng2,lat2")

    try:
        lng1, lat1, lng2, lat2 = [float(p.strip()) for p in parts]
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="bounds contains non-numeric values") from exc

    min_lng, max_lng = min(lng1, lng2), max(lng1, lng2)
    min_lat, max_lat = min(lat1, lat2), max(lat1, lat2)
    return min_lng, min_lat, max_lng, max_lat


def _in_bounds(lng: float, lat: float, bounds: Optional[tuple[float, float, float, float]]) -> bool:
    if not bounds:
        return True
    min_lng, min_lat, max_lng, max_lat = bounds
    return min_lng <= lng <= max_lng and min_lat <= lat <= max_lat


def _to_float(value):
    if isinstance(value, Decimal):
        return float(value)
    return value


def _today_iso() -> str:
    return date.today().isoformat()


def _build_inat_medium_url(url: Optional[str]) -> Optional[str]:
    if not url:
        return None
    if "/square." in url:
        return url.replace("/square.", "/medium.")
    return url


def _normalize_text(text: Optional[str], max_len: int = 1200) -> Optional[str]:
    if not text:
        return None
    compact = " ".join(str(text).replace("\n", " ").replace("\r", " ").split()).strip()
    if not compact:
        return None
    if len(compact) <= max_len:
        return compact
    return compact[:max_len].rstrip() + "..."


def _parse_place_country(place_guess: Optional[str]) -> str:
    if not place_guess:
        return "全球"
    parts = [part.strip() for part in str(place_guess).split(",") if part.strip()]
    if not parts:
        return "全球"
    country = parts[-1]
    return country[:40]


def _short_place_name(place_guess: Optional[str], fallback_lat: float, fallback_lng: float) -> str:
    if not place_guess:
        return f"全球热点 {fallback_lat:.1f}°, {fallback_lng:.1f}°"
    title = str(place_guess).split(",")[0].strip()
    if not title:
        return f"全球热点 {fallback_lat:.1f}°, {fallback_lng:.1f}°"
    return title[:48]


def _infer_global_spot_type(month: int, lat: float, place_guess: Optional[str]) -> str:
    text = str(place_guess or "").lower()
    if any(keyword in text for keyword in WETLAND_KEYWORDS):
        return "wetland"
    if month in (3, 4, 5, 9, 10, 11) and 15 <= abs(lat) <= 58:
        return "migrant"
    return "resident"


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lng2 - lng1)
    a = (
        math.sin(d_phi / 2) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2) ** 2
    )
    return 2 * r * math.asin(math.sqrt(a))


def _fetch_inat_global_observations(month: int, page: int) -> list[dict[str, Any]]:
    params = urllib.parse.urlencode(
        {
            "taxon_id": "3",  # Aves
            "month": str(month),
            "quality_grade": "research",
            "verifiable": "true",
            "order_by": "observed_on",
            "order": "desc",
            "per_page": str(GLOBAL_SPOT_PER_PAGE),
            "page": str(page),
            "locale": "zh-CN",
        }
    )
    url = f"{INAT_OBSERVATION_API}?{params}"
    req = urllib.request.Request(url, headers={"User-Agent": "birdmap-api/1.0"})
    with urllib.request.urlopen(req, timeout=25) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    rows = data.get("results") or []
    if not isinstance(rows, list):
        return []
    return rows


def _extract_global_spot_month(spot_id: str) -> Optional[int]:
    if not spot_id.startswith(GLOBAL_SPOT_ID_PREFIX):
        return None
    parts = spot_id.split("_")
    if len(parts) < 4:
        return None
    try:
        month = int(parts[2])
    except ValueError:
        return None
    if 1 <= month <= 12:
        return month
    return None


def _build_global_spot_cache(month: int) -> dict[str, Any]:
    observations: list[dict[str, Any]] = []
    for page in range(1, GLOBAL_SPOT_PAGE_LIMIT + 1):
        chunk = _fetch_inat_global_observations(month, page)
        if not chunk:
            break
        observations.extend(chunk)
        if len(chunk) < GLOBAL_SPOT_PER_PAGE:
            break

    clusters: dict[str, dict[str, Any]] = {}
    for obs in observations:
        geo = obs.get("geojson") or {}
        coordinates = geo.get("coordinates")
        if not isinstance(coordinates, list) or len(coordinates) < 2:
            continue
        try:
            lng = float(coordinates[0])
            lat = float(coordinates[1])
        except (TypeError, ValueError):
            continue
        if not (-180 <= lng <= 180 and -90 <= lat <= 90):
            continue

        grid_lng = round(lng / GLOBAL_SPOT_GRID_DEG) * GLOBAL_SPOT_GRID_DEG
        grid_lat = round(lat / GLOBAL_SPOT_GRID_DEG) * GLOBAL_SPOT_GRID_DEG
        cluster_key = f"{grid_lat:.2f}:{grid_lng:.2f}"
        cluster = clusters.setdefault(
            cluster_key,
            {
                "lat_sum": 0.0,
                "lng_sum": 0.0,
                "obs_count": 0,
                "place_counter": defaultdict(int),
                "species_counter": defaultdict(int),
                "species_meta": {},
            },
        )
        cluster["lat_sum"] += lat
        cluster["lng_sum"] += lng
        cluster["obs_count"] += 1

        place_guess = obs.get("place_guess")
        if place_guess:
            cluster["place_counter"][str(place_guess)] += 1

        taxon = obs.get("taxon") or {}
        taxon_id = taxon.get("id")
        taxon_key = str(taxon_id or taxon.get("name") or "unknown")
        cluster["species_counter"][taxon_key] += 1

        default_photo = taxon.get("default_photo") or {}
        cluster["species_meta"][taxon_key] = {
            "id": f"inat_taxon_{taxon_key}",
            "name_zh": taxon.get("preferred_common_name") or taxon.get("name") or "未知鸟种",
            "name_latin": taxon.get("name") or taxon.get("preferred_common_name") or "Unknown",
            "icon_url": _build_inat_medium_url(default_photo.get("medium_url") or default_photo.get("url")),
            "category": "鸣禽",
            "rarity": "common",
        }

    spots: list[dict[str, Any]] = []
    details_by_id: dict[str, dict[str, Any]] = {}

    for key, cluster in clusters.items():
        obs_count = int(cluster["obs_count"])
        if obs_count <= 0:
            continue

        lat = cluster["lat_sum"] / obs_count
        lng = cluster["lng_sum"] / obs_count
        species_counter = cluster["species_counter"]
        species_count = len(species_counter)
        if species_count == 0:
            continue

        place_counter = cluster["place_counter"]
        top_place = max(place_counter.items(), key=lambda item: item[1])[0] if place_counter else None
        spot_type = _infer_global_spot_type(month, lat, top_place)
        lat_code = int(round((float(key.split(":")[0]) + 90) * 10))
        lng_code = int(round((float(key.split(":")[1]) + 180) * 10))
        spot_id = f"{GLOBAL_SPOT_ID_PREFIX}{month}_{lat_code}_{lng_code}"
        spot_name = _short_place_name(top_place, lat, lng)
        province = _parse_place_country(top_place)

        top_species_pairs = sorted(
            species_counter.items(),
            key=lambda item: item[1],
            reverse=True,
        )[:8]

        sightings = []
        for species_key, species_obs_count in top_species_pairs:
            meta = cluster["species_meta"].get(species_key) or {
                "id": f"inat_taxon_{species_key}",
                "name_zh": "未知鸟种",
                "name_latin": "Unknown",
                "icon_url": None,
                "category": "鸣禽",
                "rarity": "common",
            }
            probability = min(1.0, species_obs_count / max(1, obs_count))
            sightings.append(
                {
                    "bird": meta,
                    "bird_id": meta["id"],
                    "name_zh": meta["name_zh"],
                    "name_latin": meta["name_latin"],
                    "category": meta["category"],
                    "rarity": meta["rarity"],
                    "emoji": "",
                    "probability": round(probability, 3),
                    "notes": f"iNaturalist {month}月聚合记录 {species_obs_count} 条",
                }
            )

        difficulty = "进阶"
        if obs_count >= 24 and species_count >= 8:
            difficulty = "入门"
        elif obs_count >= 10 and species_count >= 5:
            difficulty = "中级"

        description = (
            f"iNaturalist 全球热点聚合（{month}月）。"
            f"该区域观测 {obs_count} 条，覆盖 {species_count} 种鸟类。"
        )
        tips = [
            "数据来自 iNaturalist 公开观测，适合做区域热度参考。",
            "建议结合本地法规与季节天气安排拍摄计划。",
        ]

        spot_summary = {
            "id": spot_id,
            "name": spot_name,
            "province": province,
            "lat": round(lat, 5),
            "lng": round(lng, 5),
            "type": spot_type,
            "color": TYPE_COLOR.get(spot_type, "#94a3b8"),
            "bird_count": species_count,
            "source": INAT_SOURCE,
            "obs_count": obs_count,
        }
        spots.append(spot_summary)

        details_by_id[spot_id] = {
            "id": spot_id,
            "name": spot_name,
            "province": province,
            "lat": round(lat, 5),
            "lng": round(lng, 5),
            "coordinates": {"lat": round(lat, 5), "lng": round(lng, 5)},
            "type": spot_type,
            "elevation": None,
            "area_km2": None,
            "difficulty": difficulty,
            "best_hours": "清晨/傍晚",
            "description": description,
            "tips": tips,
            "images": [item["bird"]["icon_url"] for item in sightings if item["bird"].get("icon_url")][:3],
            "stats": {
                "species_total": species_count,
                "area": None,
            },
            "bird_count_total": species_count,
            "bird_count_month": species_count,
            "sightings": sightings,
            "nearby": [],
            "source": INAT_SOURCE,
            "obs_count": obs_count,
        }

    spots.sort(key=lambda row: (row.get("bird_count", 0), row.get("obs_count", 0)), reverse=True)
    spots = spots[:GLOBAL_SPOT_LIMIT]
    details_by_id = {spot["id"]: details_by_id[spot["id"]] for spot in spots if spot["id"] in details_by_id}

    id_rows = [
        {
            "id": spot["id"],
            "name": spot["name"],
            "lat": float(spot["lat"]),
            "lng": float(spot["lng"]),
            "type": spot["type"],
        }
        for spot in spots
    ]
    for row in id_rows:
        current = details_by_id.get(row["id"])
        if not current:
            continue
        neighbor_rows = []
        for other in id_rows:
            if other["id"] == row["id"]:
                continue
            distance = _haversine_km(row["lat"], row["lng"], other["lat"], other["lng"])
            if distance > 900:
                continue
            neighbor_rows.append(
                {
                    "id": other["id"],
                    "name": other["name"],
                    "lat": other["lat"],
                    "lng": other["lng"],
                    "distance_km": round(distance, 2),
                    "type": other["type"],
                }
            )
        neighbor_rows.sort(key=lambda item: item["distance_km"])
        current["nearby"] = neighbor_rows[:6]

    return {"spots": spots, "details_by_id": details_by_id}


def _get_global_spot_bundle(month: int) -> dict[str, Any]:
    cached = _global_spot_cache.get(month)
    now_ts = _now_utc().timestamp()
    if cached and cached.get("expires_at") and cached["expires_at"] > now_ts:
        return cached["bundle"]

    try:
        bundle = _build_global_spot_cache(month)
    except (HTTPError, URLError, TimeoutError, ValueError):
        if cached:
            return cached["bundle"]
        return {"spots": [], "details_by_id": {}}

    _global_spot_cache[month] = {
        "expires_at": now_ts + GLOBAL_SPOT_CACHE_TTL_SECONDS,
        "bundle": bundle,
    }
    return bundle


def _fetch_inat_photo_payload(name_latin: str, inat_taxon_id: Optional[int]) -> dict:
    params: dict[str, str] = {
        "place_id": "6903",  # China
        "has_photos": "true",
        "quality_grade": "research",
        "order": "votes",
        "per_page": "8",
    }
    if inat_taxon_id:
        params["taxon_id"] = str(inat_taxon_id)
    else:
        params["taxon_name"] = name_latin

    url = f"{INAT_OBSERVATION_API}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(url, headers={"User-Agent": "birdmap-api/1.0"})

    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    results = data.get("results") or []
    gallery = []
    for item in results:
        taxon = item.get("taxon") or {}
        taxon_photo = taxon.get("default_photo") or {}
        obs_photo = (item.get("photos") or [{}])[0] or {}

        chosen_photo = obs_photo if obs_photo.get("url") else taxon_photo
        raw_url = (
            chosen_photo.get("medium_url")
            or chosen_photo.get("url")
            or taxon_photo.get("medium_url")
            or taxon_photo.get("url")
        )
        image_url = _build_inat_medium_url(raw_url)
        if not image_url:
            continue

        gallery.append(
            {
                "url": image_url,
                "attribution": chosen_photo.get("attribution") or taxon_photo.get("attribution"),
                "license": chosen_photo.get("license_code") or taxon_photo.get("license_code"),
                "observed_on": item.get("observed_on"),
                "location": item.get("location"),
            }
        )

    if gallery:
        first = gallery[0]
        return {
            "url": first["url"],
            "attribution": first["attribution"],
            "license": first["license"],
            "observed_on": first["observed_on"],
            "location": first["location"],
            "inat_taxon_id": inat_taxon_id or (results[0].get("taxon") or {}).get("id"),
            "gallery": gallery[:8],
        }

    return {
        "url": None,
        "attribution": None,
        "license": None,
        "observed_on": None,
        "location": None,
        "inat_taxon_id": inat_taxon_id,
        "gallery": [],
    }


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _is_cache_alive(expires_at: Optional[datetime]) -> bool:
    return expires_at is None or expires_at > _now_utc()


def _normalize_cache_payload(value) -> dict:
    if value is None:
        return {}
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        try:
            decoded = json.loads(value)
            if isinstance(decoded, dict):
                return decoded
        except json.JSONDecodeError:
            return {}
    return {}


def _ensure_photo_gallery(payload: dict) -> dict:
    if not isinstance(payload, dict):
        return payload
    if payload.get("gallery"):
        return payload
    if payload.get("url"):
        payload["gallery"] = [
            {
                "url": payload.get("url"),
                "attribution": payload.get("attribution"),
                "license": payload.get("license"),
                "observed_on": payload.get("observed_on"),
                "location": payload.get("location"),
            }
        ]
    else:
        payload["gallery"] = []
    return payload


def _normalize_audio_url(url: Optional[str], recording_id: Optional[str]) -> Optional[str]:
    if url:
        if url.startswith("//"):
            return f"https:{url}"
        if url.startswith("/"):
            return f"https://xeno-canto.org{url}"
        if url.startswith("http://") or url.startswith("https://"):
            return url
    if recording_id:
        return f"https://xeno-canto.org/{recording_id}/download"
    return None


def _quality_rank(value: Optional[str]) -> int:
    rank = {"A": 0, "B": 1, "C": 2, "D": 3, "E": 4}
    if not value:
        return 9
    return rank.get(str(value).strip().upper(), 9)


def _fetch_xeno_audio_payload(scientific_name: str, xeno_api_key: str) -> dict:
    query = f'sp:"{scientific_name}" cnt:china grp:birds'
    params = urllib.parse.urlencode(
        {
            "query": query,
            "key": xeno_api_key,
            "per_page": "100",
            "page": "1",
        }
    )
    url = f"{XENO_RECORDING_API}?{params}"
    req = urllib.request.Request(url, headers={"User-Agent": "birdmap-api/1.0"})

    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    recordings = data.get("recordings") or []
    normalized = []
    for rec in recordings:
        rec_id = str(rec.get("id") or rec.get("nr") or "")
        scientific = " ".join(
            [str(rec.get("gen") or "").strip(), str(rec.get("sp") or "").strip()]
        ).strip() or str(rec.get("sp") or "").strip() or scientific_name
        file_url = _normalize_audio_url(rec.get("file"), rec_id)
        if not file_url:
            continue

        sono = rec.get("sono") or {}
        normalized.append(
            {
                "id": rec_id,
                "scientific_name": scientific,
                "english_name": rec.get("en"),
                "country": rec.get("cnt"),
                "location": rec.get("loc"),
                "date": rec.get("date"),
                "type": rec.get("type"),
                "quality": rec.get("q") or rec.get("quality"),
                "length": rec.get("length"),
                "recordist": rec.get("rec"),
                "license": rec.get("lic"),
                "file": file_url,
                "sono_small": sono.get("small"),
                "sono_med": sono.get("med"),
                "sono_large": sono.get("large"),
            }
        )

    normalized.sort(key=lambda item: (_quality_rank(item.get("quality")), item.get("length") or "99:99"))
    items = normalized[:3]

    return {
        "items": items,
        "total": int(data.get("numRecordings") or len(normalized)),
        "query": query,
    }


def _fetch_inat_wikipedia_summary(name_latin: str, inat_taxon_id: Optional[int]) -> Optional[dict[str, Any]]:
    if inat_taxon_id:
        url = f"{INAT_TAXA_API}/{inat_taxon_id}"
    else:
        params = urllib.parse.urlencode(
            {
                "q": name_latin,
                "rank": "species",
                "per_page": "1",
                "locale": "zh-CN",
            }
        )
        url = f"{INAT_TAXA_API}?{params}"

    req = urllib.request.Request(url, headers={"User-Agent": "birdmap-api/1.0"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    if inat_taxon_id:
        row = data.get("results", [{}])[0] if isinstance(data.get("results"), list) else {}
    else:
        results = data.get("results") or []
        row = results[0] if results else {}
    if not isinstance(row, dict):
        return None

    text = _normalize_text(row.get("wikipedia_summary"), max_len=1600)
    if not text:
        return None
    wiki_url = row.get("wikipedia_url")
    lang = "zh" if isinstance(wiki_url, str) and "zh.wikipedia.org" in wiki_url else "en"
    return {
        "text": text,
        "source": "inaturalist_wikipedia",
        "lang": lang,
        "url": wiki_url,
    }


def _fetch_wikipedia_summary(title: str, lang: str) -> Optional[dict[str, Any]]:
    clean_title = str(title or "").strip()
    if not clean_title:
        return None
    path_title = urllib.parse.quote(clean_title.replace(" ", "_"), safe="")
    url = f"https://{lang}.wikipedia.org/api/rest_v1/page/summary/{path_title}"
    req = urllib.request.Request(url, headers={"User-Agent": "birdmap-api/1.0"})

    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except HTTPError as err:
        if err.code in (404, 429, 502, 503):
            return None
        raise

    if not isinstance(data, dict):
        return None
    if data.get("type") == "disambiguation":
        return None

    text = _normalize_text(data.get("extract"), max_len=1600)
    if not text:
        return None

    desktop = (data.get("content_urls") or {}).get("desktop") or {}
    page_url = desktop.get("page") if isinstance(desktop, dict) else None
    return {
        "text": text,
        "source": f"wikipedia_{lang}",
        "lang": lang,
        "url": page_url,
    }


def _get_bird_intro_payload(
    bird_id: str,
    name_zh: str,
    name_latin: str,
    inat_taxon_id: Optional[int],
    fallback_text: Optional[str],
) -> dict[str, Any]:
    stale_payload = None

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT payload, expires_at
                FROM external_asset_cache
                WHERE bird_id = %s
                  AND asset_type = 'intro'
                  AND source = %s
                LIMIT 1
                """,
                (bird_id, WIKIPEDIA_SOURCE),
            )
            cached = cur.fetchone()
            if cached:
                payload = _normalize_cache_payload(cached["payload"])
                expires_at = cached["expires_at"]
                if _is_cache_alive(expires_at):
                    payload["cached"] = True
                    return payload
                stale_payload = payload

    intro: Optional[dict[str, Any]] = None
    try:
        intro = _fetch_inat_wikipedia_summary(name_latin, inat_taxon_id)
    except (HTTPError, URLError, TimeoutError, ValueError):
        intro = None

    if not intro:
        try:
            intro = _fetch_wikipedia_summary(name_zh, "zh")
        except (HTTPError, URLError, TimeoutError, ValueError):
            intro = None

    if not intro:
        try:
            intro = _fetch_wikipedia_summary(name_latin, "en")
        except (HTTPError, URLError, TimeoutError, ValueError):
            intro = None

    text = intro.get("text") if intro else _normalize_text(fallback_text, max_len=900)
    source = intro.get("source") if intro else "local"
    lang = intro.get("lang") if intro else "zh"
    page_url = intro.get("url") if intro else None
    if not text:
        text = "暂无百科介绍"

    payload = {
        "bird_id": bird_id,
        "name_zh": name_zh,
        "name_latin": name_latin,
        "text": text,
        "source": source,
        "lang": lang,
        "url": page_url,
        "cached": False,
    }

    ttl_seconds = INTRO_CACHE_TTL_SECONDS if intro else INTRO_CACHE_TTL_SECONDS_ON_MISS
    cache_payload = dict(payload)
    cache_payload.pop("cached", None)

    try:
        with get_conn() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO external_asset_cache (
                        bird_id, asset_type, source, payload, expires_at, updated_at
                    )
                    VALUES (
                        %s, 'intro', %s, %s::jsonb,
                        NOW() + (%s || ' seconds')::interval, NOW()
                    )
                    ON CONFLICT (bird_id, asset_type, source) DO UPDATE SET
                        payload = EXCLUDED.payload,
                        expires_at = EXCLUDED.expires_at,
                        updated_at = NOW()
                    """,
                    (
                        bird_id,
                        WIKIPEDIA_SOURCE,
                        json.dumps(cache_payload, ensure_ascii=False),
                        str(ttl_seconds),
                    ),
                )
            conn.commit()
    except Exception:
        if stale_payload:
            stale_payload["cached"] = True
            stale_payload["stale"] = True
            return stale_payload

    return payload


def _extract_obs_date(obs_dt: Optional[str]) -> str:
    if not obs_dt:
        return _today_iso()
    return str(obs_dt).split(" ")[0]


def _normalize_recent_count(value: Any) -> int:
    if value is None:
        return 1
    try:
        n = int(float(value))
        return n if n > 0 else 1
    except (TypeError, ValueError):
        return 1


def _resolve_ebird_loc_id(spot_id: str) -> Optional[str]:
    if not spot_id.startswith("ebird_"):
        return None
    loc_id = spot_id.replace("ebird_", "", 1).strip()
    return loc_id.upper() if loc_id else None


def _fetch_ebird_recent_observations(loc_id: str, ebird_api_key: str) -> list[dict[str, Any]]:
    params = urllib.parse.urlencode({"back": 7, "maxResults": 50})
    url = f"{EBIRD_RECENT_API_BASE}/{loc_id}/recent?{params}"
    req = urllib.request.Request(url, headers={"X-eBirdApiToken": ebird_api_key})

    with urllib.request.urlopen(req, timeout=25) as resp:
        payload = json.loads(resp.read().decode("utf-8"))

    if not isinstance(payload, list):
        raise ValueError("unexpected ebird response format")
    return payload


def _build_spot_recent_fallback(spot_id: str) -> list[dict]:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    COALESCE(
                        NULLIF(substring(s.notes from 'obsDt=([0-9]{4}-[0-9]{2}-[0-9]{2})'), ''),
                        %s
                    ) AS obs_date,
                    b.name_zh
                FROM sightings s
                JOIN birds b ON b.id = s.bird_id
                WHERE s.location_id = %s
                ORDER BY obs_date DESC, b.name_zh ASC
                LIMIT 30
                """,
                (_today_iso(), spot_id),
            )
            rows = cur.fetchall()

    return [
        {
            "date": row["obs_date"],
            "bird_name_zh": row["name_zh"],
            "count": 1,
            "source": EBIRD_SOURCE,
            "is_fallback": True,
        }
        for row in rows
    ]


def _build_spot_recent_from_ebird(observations: list[dict[str, Any]]) -> list[dict]:
    species_codes = sorted(
        {
            str(item.get("speciesCode", "")).strip().lower()
            for item in observations
            if item.get("speciesCode")
        }
    )
    zh_by_species: dict[str, str] = {}
    if species_codes:
        bird_ids = [f"ebird_{code}" for code in species_codes]
        with get_conn() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT id, name_zh FROM birds WHERE id = ANY(%s)",
                    (bird_ids,),
                )
                rows = cur.fetchall()
                zh_by_species = {
                    row["id"].replace("ebird_", "", 1): row["name_zh"]
                    for row in rows
                    if row.get("id") and row.get("name_zh")
                }

    records = []
    for item in observations:
        species_code = str(item.get("speciesCode", "")).strip().lower()
        if not species_code:
            continue
        bird_name = (
            zh_by_species.get(species_code)
            or item.get("comName")
            or item.get("sciName")
            or "未知鸟种"
        )
        records.append(
            {
                "date": _extract_obs_date(item.get("obsDt")),
                "bird_name_zh": str(bird_name),
                "count": _normalize_recent_count(item.get("howMany")),
                "source": EBIRD_SOURCE,
                "is_fallback": False,
            }
        )

    records.sort(key=lambda row: row["date"], reverse=True)
    return records[:30]


def _has_table(cur, table_name: str) -> bool:
    cur.execute("SELECT to_regclass(%s) AS reg", (f"public.{table_name}",))
    row = cur.fetchone()
    return bool(row and row.get("reg"))


def _find_species_mapping(cur, bird_id: str, scientific_name: str) -> Optional[dict]:
    cur.execute(
        """
        SELECT *
        FROM species_mapping
        WHERE bird_id = %s
        LIMIT 1
        """,
        (bird_id,),
    )
    row = cur.fetchone()
    if row:
        return row

    if _has_table(cur, "species_mapping_conflicts"):
        cur.execute(
            """
            SELECT sm.*
            FROM species_mapping_conflicts c
            JOIN species_mapping sm ON sm.scientific_name = c.scientific_name
            WHERE c.bird_id = %s
            ORDER BY c.updated_at DESC
            LIMIT 1
            """,
            (bird_id,),
        )
        row = cur.fetchone()
        if row:
            return row

    cur.execute(
        """
        SELECT *
        FROM species_mapping
        WHERE scientific_name = %s
        ORDER BY CASE WHEN bird_id IS NULL THEN 1 ELSE 0 END
        LIMIT 1
        """,
        (scientific_name,),
    )
    return cur.fetchone()


def _record_species_mapping_conflict(
    cur,
    scientific_name: str,
    bird_id: str,
    canonical_bird_id: Optional[str],
    reason: str,
) -> None:
    if not _has_table(cur, "species_mapping_conflicts"):
        return
    cur.execute(
        """
        INSERT INTO species_mapping_conflicts (
            scientific_name, bird_id, canonical_bird_id, reason, updated_at
        )
        VALUES (%s, %s, %s, %s, NOW())
        ON CONFLICT (scientific_name, bird_id) DO UPDATE SET
            canonical_bird_id = EXCLUDED.canonical_bird_id,
            reason = EXCLUDED.reason,
            updated_at = NOW()
        """,
        (scientific_name, bird_id, canonical_bird_id, reason),
    )


def _upsert_species_mapping(
    cur,
    *,
    scientific_name: str,
    bird_id: Optional[str],
    name_zh: Optional[str],
    inat_taxon_id: Optional[int] = None,
    xeno_taxon: Optional[str] = None,
) -> None:
    cur.execute(
        """
        INSERT INTO species_mapping (
            scientific_name, bird_id, inat_taxon_id, xeno_taxon, name_zh, updated_at
        )
        VALUES (%s, %s, %s, %s, %s, NOW())
        ON CONFLICT (scientific_name) DO UPDATE SET
            bird_id = CASE
                WHEN species_mapping.bird_id IS NOT NULL THEN species_mapping.bird_id
                WHEN EXCLUDED.bird_id IS NULL THEN NULL
                WHEN EXISTS (
                    SELECT 1
                    FROM species_mapping sm2
                    WHERE sm2.bird_id = EXCLUDED.bird_id
                      AND sm2.scientific_name <> species_mapping.scientific_name
                ) THEN NULL
                ELSE EXCLUDED.bird_id
            END,
            inat_taxon_id = COALESCE(species_mapping.inat_taxon_id, EXCLUDED.inat_taxon_id),
            xeno_taxon = COALESCE(species_mapping.xeno_taxon, EXCLUDED.xeno_taxon),
            name_zh = COALESCE(species_mapping.name_zh, EXCLUDED.name_zh),
            updated_at = NOW()
        RETURNING bird_id
        """,
        (scientific_name, bird_id, inat_taxon_id, xeno_taxon, name_zh),
    )
    row = cur.fetchone()
    canonical_bird_id = row["bird_id"] if row else None

    if bird_id and canonical_bird_id and canonical_bird_id != bird_id:
        _record_species_mapping_conflict(
            cur,
            scientific_name=scientific_name,
            bird_id=bird_id,
            canonical_bird_id=canonical_bird_id,
            reason="duplicate_scientific_name",
        )


@app.get("/healthz")
def healthz():
    return {"status": "ok", "rag_enabled": False}


@app.get("/api/weather/layers")
def get_weather_layers():
    return [
        {"id": "clouds_new", "label": "云层"},
        {"id": "precipitation_new", "label": "降水"},
        {"id": "temp_new", "label": "温度"},
        {"id": "wind_new", "label": "风场"},
    ]


@app.get("/api/weather/tiles/{layer}/{z}/{x}/{y}.png")
def proxy_weather_tile(layer: str, z: int, x: int, y: int):
    if layer not in OPENWEATHER_LAYERS:
        raise HTTPException(status_code=422, detail="invalid weather layer")
    if z < 0 or z > 8:
        raise HTTPException(status_code=422, detail="z out of range")
    max_index = (1 << z) - 1
    if x < 0 or x > max_index or y < 0 or y > max_index:
        raise HTTPException(status_code=422, detail="x/y out of range")

    api_key = settings.OPENWEATHER_API_KEY.strip()
    if not api_key:
        raise HTTPException(status_code=503, detail="OPENWEATHER_API_KEY not configured")

    remote_url = f"{OPENWEATHER_TILE_API_BASE}/{layer}/{z}/{x}/{y}.png?appid={api_key}"
    req = urllib.request.Request(remote_url, headers={"User-Agent": "birdmap-api/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            body = resp.read()
            content_type = resp.headers.get("Content-Type") or "image/png"
    except HTTPError as err:
        if err.code == 404:
            raise HTTPException(status_code=404, detail="tile not found")
        if err.code in (401, 403):
            raise HTTPException(status_code=502, detail="weather upstream authorization failed")
        raise HTTPException(status_code=502, detail="weather tile upstream unavailable")
    except (URLError, TimeoutError, ValueError):
        raise HTTPException(status_code=502, detail="weather tile upstream unavailable")

    return Response(
        content=body,
        media_type=content_type,
        headers={"Cache-Control": "public, max-age=300"},
    )


@app.get("/api/spots")
def list_spots(
    month: int = Query(..., ge=1, le=12),
    type: Optional[str] = Query(default=None, pattern="^(migrant|resident|wetland)$"),
    bounds: Optional[str] = None,
    scope: str = Query(default=CHINA_SCOPE, pattern="^(china|global)$"),
):
    parsed_bounds = _parse_bounds(bounds) if bounds else None

    sql = """
    SELECT
        l.id,
        l.name,
        l.province,
        l.lat,
        l.lng,
        l.type,
        COUNT(DISTINCT s.bird_id)::INT AS bird_count
    FROM sightings s
    JOIN locations l ON l.id = s.location_id
    WHERE s.month = %s
    """
    params = [month]

    if type:
        sql += " AND l.type = %s"
        params.append(type)

    if parsed_bounds:
        min_lng, min_lat, max_lng, max_lat = parsed_bounds
        sql += " AND l.lng BETWEEN %s AND %s AND l.lat BETWEEN %s AND %s"
        params.extend([min_lng, max_lng, min_lat, max_lat])

    sql += " GROUP BY l.id, l.name, l.province, l.lat, l.lng, l.type ORDER BY bird_count DESC, l.name ASC"

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(sql, params)
            rows = cur.fetchall()

    local_spots = [
        {
            "id": row["id"],
            "name": row["name"],
            "province": row["province"],
            "lat": row["lat"],
            "lng": row["lng"],
            "type": row["type"],
            "color": TYPE_COLOR.get(row["type"], "#94a3b8"),
            "bird_count": row["bird_count"],
        }
        for row in rows
    ]

    if scope != GLOBAL_SCOPE:
        return local_spots

    bundle = _get_global_spot_bundle(month)
    global_spots = bundle.get("spots", [])
    merged: list[dict[str, Any]] = list(local_spots)
    for spot in global_spots:
        if type and spot.get("type") != type:
            continue
        try:
            lat = float(spot["lat"])
            lng = float(spot["lng"])
        except (KeyError, TypeError, ValueError):
            continue
        if not _in_bounds(lng, lat, parsed_bounds):
            continue
        merged.append(
            {
                "id": spot["id"],
                "name": spot["name"],
                "province": spot.get("province"),
                "lat": lat,
                "lng": lng,
                "type": spot["type"],
                "color": spot.get("color") or TYPE_COLOR.get(spot["type"], "#94a3b8"),
                "bird_count": int(spot.get("bird_count") or 0),
            }
        )

    merged.sort(key=lambda item: (item.get("bird_count", 0), str(item.get("name", ""))), reverse=True)
    return merged[:320]


@app.get("/api/spots/heatmap")
def get_spots_heatmap(
    month: int = Query(..., ge=1, le=12),
    type: Optional[str] = Query(default=None, pattern="^(migrant|resident|wetland)$"),
    bounds: Optional[str] = None,
):
    sql = """
    SELECT
        l.id AS spot_id,
        l.name,
        l.lat,
        l.lng,
        GREATEST(1, ROUND(SUM(s.probability * 100)))::INT AS weight,
        COUNT(DISTINCT s.bird_id)::INT AS bird_count
    FROM sightings s
    JOIN locations l ON l.id = s.location_id
    WHERE s.month = %s
    """
    params = [month]

    if type:
        sql += " AND l.type = %s"
        params.append(type)

    if bounds:
        min_lng, min_lat, max_lng, max_lat = _parse_bounds(bounds)
        sql += " AND l.lng BETWEEN %s AND %s AND l.lat BETWEEN %s AND %s"
        params.extend([min_lng, max_lng, min_lat, max_lat])

    sql += " GROUP BY l.id, l.name, l.lat, l.lng ORDER BY weight DESC, l.name ASC"

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(sql, params)
            rows = cur.fetchall()

    return [
        {
            "spot_id": row["spot_id"],
            "name": row["name"],
            "lat": row["lat"],
            "lng": row["lng"],
            "weight": row["weight"],
            "bird_count": row["bird_count"],
        }
        for row in rows
    ]


@app.get("/api/spots/{spot_id}")
def get_spot_detail(spot_id: str, month: int = Query(..., ge=1, le=12)):
    if spot_id.startswith(GLOBAL_SPOT_ID_PREFIX):
        bundle = _get_global_spot_bundle(month)
        global_detail = (bundle.get("details_by_id") or {}).get(spot_id)
        if not global_detail:
            fallback_month = _extract_global_spot_month(spot_id)
            if fallback_month and fallback_month != month:
                fallback_bundle = _get_global_spot_bundle(fallback_month)
                global_detail = (fallback_bundle.get("details_by_id") or {}).get(spot_id)
        if global_detail:
            return global_detail
        raise HTTPException(status_code=404, detail="spot not found")

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM locations WHERE id = %s", (spot_id,))
            location = cur.fetchone()
            if not location:
                raise HTTPException(status_code=404, detail="spot not found")

            cur.execute(
                """
                SELECT
                    b.id,
                    b.name_zh,
                    b.name_latin,
                    b.category,
                    b.rarity,
                    b.icon_url,
                    s.probability,
                    s.notes
                FROM sightings s
                JOIN birds b ON b.id = s.bird_id
                WHERE s.location_id = %s AND s.month = %s
                ORDER BY s.probability DESC, b.name_zh ASC
                """,
                (spot_id, month),
            )
            sightings = cur.fetchall()

            cur.execute(
                "SELECT COUNT(DISTINCT bird_id)::INT AS bird_count_total FROM sightings WHERE location_id = %s",
                (spot_id,),
            )
            total_row = cur.fetchone()

            cur.execute(
                """
                WITH c AS (
                    SELECT
                        l.id,
                        l.name,
                        l.type,
                        l.lat,
                        l.lng,
                        (
                            6371 * 2 * ASIN(
                                SQRT(
                                    POWER(SIN(RADIANS((l.lat - %s) / 2)), 2)
                                    + COS(RADIANS(%s)) * COS(RADIANS(l.lat))
                                    * POWER(SIN(RADIANS((l.lng - %s) / 2)), 2)
                                )
                            )
                        ) AS distance_km
                    FROM locations l
                    WHERE l.id <> %s
                )
                SELECT id, name, type, lat, lng, distance_km
                FROM c
                WHERE distance_km <= 50
                ORDER BY distance_km ASC
                LIMIT 8
                """,
                (location["lat"], location["lat"], location["lng"], spot_id),
            )
            nearby_rows = cur.fetchall()

    sighting_rows = [
        {
            "bird": {
                "id": row["id"],
                "name_zh": row["name_zh"],
                "name_latin": row["name_latin"],
                "category": row["category"],
                "rarity": row["rarity"],
                "icon_url": row["icon_url"],
            },
            "bird_id": row["id"],
            "name_zh": row["name_zh"],
            "name_latin": row["name_latin"],
            "category": row["category"],
            "rarity": row["rarity"],
            "emoji": "",
            "probability": _to_float(row["probability"]),
            "notes": row["notes"],
        }
        for row in sightings
    ]

    return {
        "id": location["id"],
        "name": location["name"],
        "province": location["province"],
        "lat": location["lat"],
        "lng": location["lng"],
        "coordinates": {"lat": location["lat"], "lng": location["lng"]},
        "type": location["type"],
        "elevation": location["elevation"],
        "area_km2": _to_float(location["area_km2"]),
        "difficulty": location["difficulty"],
        "best_hours": location["best_hours"],
        "description": location["description"],
        "tips": location["tips"],
        "images": location["images"],
        "stats": {
            "species_total": total_row["bird_count_total"],
            "area": _to_float(location["area_km2"]) if location["area_km2"] is not None else None,
        },
        "bird_count_total": total_row["bird_count_total"],
        "bird_count_month": len(sightings),
        "sightings": sighting_rows,
        "nearby": [
            {
                "id": row["id"],
                "name": row["name"],
                "lat": row["lat"],
                "lng": row["lng"],
                "distance_km": round(_to_float(row["distance_km"]), 2),
                "type": row["type"],
            }
            for row in nearby_rows
        ],
    }


@app.get("/api/spots/{spot_id}/recent")
def get_spot_recent(spot_id: str):
    if spot_id.startswith(GLOBAL_SPOT_ID_PREFIX):
        month = _extract_global_spot_month(spot_id) or datetime.now().month
        bundle = _get_global_spot_bundle(month)
        detail = (bundle.get("details_by_id") or {}).get(spot_id)
        if not detail:
            raise HTTPException(status_code=404, detail="spot not found")
        return [
            {
                "date": _today_iso(),
                "bird_name_zh": row.get("name_zh") or "未知鸟种",
                "count": max(1, int(round((row.get("probability") or 0) * 100))),
                "source": INAT_SOURCE,
                "is_fallback": True,
            }
            for row in detail.get("sightings", [])[:12]
        ]

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM locations WHERE id = %s", (spot_id,))
            location = cur.fetchone()
            if not location:
                raise HTTPException(status_code=404, detail="spot not found")

    ebird_api_key = settings.EBIRD_API_KEY.strip()
    ebird_loc_id = _resolve_ebird_loc_id(spot_id)

    if ebird_api_key and ebird_loc_id:
        try:
            observations = _fetch_ebird_recent_observations(ebird_loc_id, ebird_api_key)
            live_rows = _build_spot_recent_from_ebird(observations)
            if live_rows:
                return live_rows
        except (HTTPError, URLError, TimeoutError, ValueError):
            pass

    return _build_spot_recent_fallback(spot_id)


@app.get("/api/birds")
def list_birds(
    search: Optional[str] = None,
    category: Optional[str] = Query(default=None, pattern="^(猛禽|涉禽|鸣禽|游禽|走禽)$"),
    month: Optional[int] = Query(default=None, ge=1, le=12),
):
    params = []
    if month:
        sql = """
        SELECT
            b.id,
            b.name_zh,
            b.name_latin,
            b.rarity,
            b.category,
            b.icon_url,
            COALESCE(m.month_probability, 0)::FLOAT AS month_probability
        FROM birds b
        LEFT JOIN (
            SELECT bird_id, MAX(probability)::FLOAT AS month_probability
            FROM sightings
            WHERE month = %s
            GROUP BY bird_id
        ) m ON m.bird_id = b.id
        WHERE 1 = 1
        """
        params.append(month)
    else:
        sql = """
        SELECT
            b.id,
            b.name_zh,
            b.name_latin,
            b.rarity,
            b.category,
            b.icon_url,
            0::FLOAT AS month_probability
        FROM birds b
        WHERE 1 = 1
        """

    if search:
        sql += " AND (b.name_zh ILIKE %s OR b.name_latin ILIKE %s)"
        like = f"%{search.strip()}%"
        params.extend([like, like])

    if category:
        sql += " AND b.category = %s"
        params.append(category)

    sql += " ORDER BY b.name_zh ASC"

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(sql, params)
            rows = cur.fetchall()

    return rows


@app.get("/api/birds/taxonomy")
def get_birds_taxonomy():
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    b.id,
                    b.name_zh,
                    b.name_latin,
                    b.category,
                    b.rarity,
                    b.icon_url,
                    t.order_name_zh,
                    t.order_name_en,
                    t.family_name_zh,
                    t.family_name_en
                FROM birds b
                LEFT JOIN bird_taxonomy t ON t.bird_id = b.id
                ORDER BY b.name_zh ASC
                """
            )
            rows = cur.fetchall()

    if not rows:
        return []

    order_map: dict[str, dict] = {}
    for row in rows:
        order_zh = row["order_name_zh"] or row["order_name_en"] or "未分类"
        order_en = row["order_name_en"]
        family_zh = row["family_name_zh"] or row["family_name_en"] or row["category"] or "未分类"
        family_en = row["family_name_en"]

        order_node = order_map.setdefault(
            order_zh,
            {
                "order_name_zh": order_zh,
                "order_name_en": order_en,
                "families": {},
            },
        )

        family_node = order_node["families"].setdefault(
            family_zh,
            {
                "family_name_zh": family_zh,
                "family_name_en": family_en,
                "birds": [],
            },
        )
        family_node["birds"].append(
            {
                "id": row["id"],
                "name_zh": row["name_zh"],
                "name_latin": row["name_latin"],
                "category": row["category"],
                "rarity": row["rarity"],
                "icon_url": row["icon_url"],
            }
        )

    tree = []
    for order_node in sorted(order_map.values(), key=lambda item: item["order_name_zh"]):
        families = []
        for family_node in sorted(
            order_node["families"].values(),
            key=lambda item: item["family_name_zh"],
        ):
            family_node["birds"].sort(key=lambda bird: bird["name_zh"])
            families.append(
                {
                    "family_name_zh": family_node["family_name_zh"],
                    "family_name_en": family_node["family_name_en"],
                    "bird_count": len(family_node["birds"]),
                    "birds": family_node["birds"],
                }
            )

        tree.append(
            {
                "order_name_zh": order_node["order_name_zh"],
                "order_name_en": order_node["order_name_en"],
                "family_count": len(families),
                "bird_count": sum(item["bird_count"] for item in families),
                "families": families,
            }
        )

    return tree


@app.get("/api/birds/{bird_id}/intro")
def get_bird_intro(bird_id: str):
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id, name_zh, name_latin, description FROM birds WHERE id = %s",
                (bird_id,),
            )
            bird = cur.fetchone()
            if not bird:
                raise HTTPException(status_code=404, detail="bird not found")
            mapping = _find_species_mapping(cur, bird_id, bird["name_latin"])

    inat_taxon_id = mapping["inat_taxon_id"] if mapping and mapping.get("inat_taxon_id") else None
    return _get_bird_intro_payload(
        bird_id=bird_id,
        name_zh=bird["name_zh"],
        name_latin=bird["name_latin"],
        inat_taxon_id=inat_taxon_id,
        fallback_text=bird["description"],
    )


@app.get("/api/birds/{bird_id}/photo")
def get_bird_photo(bird_id: str):
    stale_payload = None

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id, name_zh, name_latin FROM birds WHERE id = %s", (bird_id,))
            bird = cur.fetchone()
            if not bird:
                raise HTTPException(status_code=404, detail="bird not found")

            cur.execute(
                """
                SELECT payload, expires_at
                FROM external_asset_cache
                WHERE bird_id = %s
                  AND asset_type = 'photo'
                  AND source = %s
                LIMIT 1
                """,
                (bird_id, INAT_SOURCE),
            )
            cached = cur.fetchone()
            if cached:
                payload = _normalize_cache_payload(cached["payload"])
                payload = _ensure_photo_gallery(payload)
                expires_at = cached["expires_at"]
                if _is_cache_alive(expires_at):
                    payload["cached"] = True
                    return payload
                stale_payload = payload

            mapping = _find_species_mapping(cur, bird_id, bird["name_latin"])

    inat_taxon_id = mapping["inat_taxon_id"] if mapping else None

    try:
        fetched = _fetch_inat_photo_payload(bird["name_latin"], inat_taxon_id)
    except (HTTPError, URLError, TimeoutError, ValueError):
        if stale_payload:
            stale_payload["cached"] = True
            stale_payload["stale"] = True
            return stale_payload
        raise HTTPException(status_code=502, detail="inaturalist upstream unavailable")

    response_payload = {
        "bird_id": bird_id,
        "name_zh": bird["name_zh"],
        "name_latin": bird["name_latin"],
        "url": fetched["url"],
        "gallery": fetched.get("gallery") or [],
        "attribution": fetched["attribution"],
        "license": fetched["license"],
        "observed_on": fetched["observed_on"],
        "location": fetched["location"],
        "source": INAT_SOURCE,
        "cached": False,
    }
    response_payload = _ensure_photo_gallery(response_payload)
    ttl_seconds = PHOTO_CACHE_TTL_SECONDS if fetched["url"] else PHOTO_CACHE_TTL_SECONDS_ON_MISS
    cache_payload = dict(response_payload)
    cache_payload.pop("cached", None)

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO external_asset_cache (
                    bird_id, asset_type, source, payload, expires_at, updated_at
                )
                VALUES (
                    %s, 'photo', %s, %s::jsonb,
                    NOW() + (%s || ' seconds')::interval, NOW()
                )
                ON CONFLICT (bird_id, asset_type, source) DO UPDATE SET
                    payload = EXCLUDED.payload,
                    expires_at = EXCLUDED.expires_at,
                    updated_at = NOW()
                """,
                (
                    bird_id,
                    INAT_SOURCE,
                    json.dumps(cache_payload, ensure_ascii=False),
                    str(ttl_seconds),
                ),
            )

            if fetched["inat_taxon_id"]:
                _upsert_species_mapping(
                    cur,
                    scientific_name=bird["name_latin"],
                    bird_id=bird_id,
                    name_zh=bird["name_zh"],
                    inat_taxon_id=fetched["inat_taxon_id"],
                )
        conn.commit()

    return response_payload


@app.get("/api/birds/{bird_id}/audio")
def get_bird_audio(bird_id: str):
    stale_payload = None

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id, name_zh, name_latin FROM birds WHERE id = %s", (bird_id,))
            bird = cur.fetchone()
            if not bird:
                raise HTTPException(status_code=404, detail="bird not found")

            cur.execute(
                """
                SELECT payload, expires_at
                FROM external_asset_cache
                WHERE bird_id = %s
                  AND asset_type = 'audio'
                  AND source = %s
                LIMIT 1
                """,
                (bird_id, XENO_SOURCE),
            )
            cached = cur.fetchone()
            if cached:
                payload = _normalize_cache_payload(cached["payload"])
                expires_at = cached["expires_at"]
                if _is_cache_alive(expires_at):
                    payload["cached"] = True
                    return payload
                stale_payload = payload

            mapping = _find_species_mapping(cur, bird_id, bird["name_latin"])

    scientific_name = (mapping["xeno_taxon"] if mapping and mapping["xeno_taxon"] else bird["name_latin"]).strip()
    xeno_api_key = settings.XENO_API_KEY.strip()
    if not xeno_api_key:
        if stale_payload:
            stale_payload["cached"] = True
            stale_payload["stale"] = True
            return stale_payload
        return {
            "bird_id": bird_id,
            "name_zh": bird["name_zh"],
            "name_latin": bird["name_latin"],
            "source": XENO_SOURCE,
            "items": [],
            "total": 0,
            "cached": False,
            "message": "音频服务未配置，请设置 XENO_API_KEY",
        }

    try:
        fetched = _fetch_xeno_audio_payload(scientific_name, xeno_api_key)
    except (HTTPError, URLError, TimeoutError, ValueError):
        if stale_payload:
            stale_payload["cached"] = True
            stale_payload["stale"] = True
            return stale_payload
        return {
            "bird_id": bird_id,
            "name_zh": bird["name_zh"],
            "name_latin": bird["name_latin"],
            "source": XENO_SOURCE,
            "items": [],
            "total": 0,
            "cached": False,
            "message": "音频上游服务暂不可用",
        }

    response_payload = {
        "bird_id": bird_id,
        "name_zh": bird["name_zh"],
        "name_latin": bird["name_latin"],
        "source": XENO_SOURCE,
        "items": fetched["items"],
        "total": fetched["total"],
        "cached": False,
    }
    ttl_seconds = AUDIO_CACHE_TTL_SECONDS if fetched["items"] else AUDIO_CACHE_TTL_SECONDS_ON_MISS
    cache_payload = dict(response_payload)
    cache_payload.pop("cached", None)

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO external_asset_cache (
                    bird_id, asset_type, source, payload, expires_at, updated_at
                )
                VALUES (
                    %s, 'audio', %s, %s::jsonb,
                    NOW() + (%s || ' seconds')::interval, NOW()
                )
                ON CONFLICT (bird_id, asset_type, source) DO UPDATE SET
                    payload = EXCLUDED.payload,
                    expires_at = EXCLUDED.expires_at,
                    updated_at = NOW()
                """,
                (
                    bird_id,
                    XENO_SOURCE,
                    json.dumps(cache_payload, ensure_ascii=False),
                    str(ttl_seconds),
                ),
            )

            _upsert_species_mapping(
                cur,
                scientific_name=scientific_name,
                bird_id=bird_id,
                name_zh=bird["name_zh"],
                xeno_taxon=scientific_name,
            )
        conn.commit()

    return response_payload


@app.get("/api/birds/{bird_id}/distribution")
def get_bird_distribution(
    bird_id: str,
    month: Optional[int] = Query(default=None, ge=1, le=12),
):
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id, name_zh, name_latin FROM birds WHERE id = %s", (bird_id,))
            bird = cur.fetchone()
            if not bird:
                raise HTTPException(status_code=404, detail="bird not found")

            sql = """
            SELECT month, lat, lng, obs_count
            FROM distribution_grid
            WHERE bird_id = %s
              AND lat BETWEEN %s AND %s
              AND lng BETWEEN %s AND %s
            """
            params = [
                bird_id,
                CHINA_DISTRIBUTION_BOUNDS["min_lat"],
                CHINA_DISTRIBUTION_BOUNDS["max_lat"],
                CHINA_DISTRIBUTION_BOUNDS["min_lng"],
                CHINA_DISTRIBUTION_BOUNDS["max_lng"],
            ]
            if month:
                sql += " AND month = %s"
                params.append(month)
            sql += " ORDER BY month ASC, obs_count DESC LIMIT 5000"
            cur.execute(sql, params)
            rows = cur.fetchall()

            source = "distribution_grid"
            if not rows:
                sql = """
                SELECT
                    s.month,
                    l.lat,
                    l.lng,
                    GREATEST(1, ROUND(SUM(s.probability * 100)))::INT AS obs_count
                FROM sightings s
                JOIN locations l ON l.id = s.location_id
                WHERE s.bird_id = %s
                  AND l.lat BETWEEN %s AND %s
                  AND l.lng BETWEEN %s AND %s
                """
                params = [
                    bird_id,
                    CHINA_DISTRIBUTION_BOUNDS["min_lat"],
                    CHINA_DISTRIBUTION_BOUNDS["max_lat"],
                    CHINA_DISTRIBUTION_BOUNDS["min_lng"],
                    CHINA_DISTRIBUTION_BOUNDS["max_lng"],
                ]
                if month:
                    sql += " AND s.month = %s"
                    params.append(month)
                sql += " GROUP BY s.month, l.lat, l.lng ORDER BY s.month ASC, obs_count DESC LIMIT 2000"
                cur.execute(sql, params)
                rows = cur.fetchall()
                source = "derived_from_sightings"

    points = [
        {
            "month": row["month"],
            "lat": row["lat"],
            "lng": row["lng"],
            "count": row["obs_count"],
        }
        for row in rows
    ]
    return {
        "bird_id": bird_id,
        "name_zh": bird["name_zh"],
        "name_latin": bird["name_latin"],
        "month": month,
        "source": source,
        "points": points,
    }


@app.get("/api/birds/{bird_id}/info")
def get_bird_info(
    bird_id: str,
    month: Optional[int] = Query(default=None, ge=1, le=12),
):
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    b.id,
                    b.name_zh,
                    b.name_latin,
                    b.category,
                    b.rarity,
                    b.icon_url,
                    b.description,
                    t.order_name_zh,
                    t.order_name_en,
                    t.family_name_zh,
                    t.family_name_en
                FROM birds b
                LEFT JOIN bird_taxonomy t ON t.bird_id = b.id
                WHERE b.id = %s
                LIMIT 1
                """,
                (bird_id,),
            )
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="bird not found")

    partial = False
    degraded: list[dict[str, str]] = []

    try:
        intro_payload = get_bird_intro(bird_id)
    except HTTPException as exc:
        partial = True
        degraded.append({"component": "introduction", "detail": str(exc.detail)})
        intro_payload = {
            "bird_id": bird_id,
            "name_zh": row["name_zh"],
            "name_latin": row["name_latin"],
            "text": row["description"] or "暂无百科介绍",
            "source": "local",
            "lang": "zh",
            "url": None,
            "cached": False,
            "message": str(exc.detail),
        }

    try:
        photo_payload = get_bird_photo(bird_id)
    except HTTPException as exc:
        partial = True
        degraded.append({"component": "photo", "detail": str(exc.detail)})
        photo_payload = {
            "bird_id": bird_id,
            "name_zh": row["name_zh"],
            "name_latin": row["name_latin"],
            "url": None,
            "attribution": None,
            "license": None,
            "observed_on": None,
            "location": None,
            "source": INAT_SOURCE,
            "cached": False,
            "message": str(exc.detail),
        }

    try:
        audio_payload = get_bird_audio(bird_id)
    except HTTPException as exc:
        partial = True
        degraded.append({"component": "audio", "detail": str(exc.detail)})
        audio_payload = {
            "bird_id": bird_id,
            "name_zh": row["name_zh"],
            "name_latin": row["name_latin"],
            "source": XENO_SOURCE,
            "items": [],
            "total": 0,
            "cached": False,
            "message": str(exc.detail),
        }

    try:
        # Detail panel shows historical China sightings across all months for readability.
        distribution_payload = get_bird_distribution(bird_id, None)
    except HTTPException as exc:
        partial = True
        degraded.append({"component": "distribution", "detail": str(exc.detail)})
        distribution_payload = {
            "bird_id": bird_id,
            "name_zh": row["name_zh"],
            "name_latin": row["name_latin"],
            "month": month,
            "source": "none",
            "points": [],
        }

    existing_components = {item["component"] for item in degraded}
    if intro_payload.get("message") and "introduction" not in existing_components:
        partial = True
        degraded.append({"component": "introduction", "detail": str(intro_payload["message"])})
        existing_components.add("introduction")
    if photo_payload.get("message") and "photo" not in existing_components:
        partial = True
        degraded.append({"component": "photo", "detail": str(photo_payload["message"])})
        existing_components.add("photo")
    if audio_payload.get("message") and "audio" not in existing_components:
        partial = True
        degraded.append({"component": "audio", "detail": str(audio_payload["message"])})

    points = distribution_payload.get("points", [])
    month_totals: dict[str, int] = defaultdict(int)
    max_point_count = 0
    for point in points:
        point_month = str(point.get("month"))
        count = int(point.get("count") or 0)
        month_totals[point_month] += count
        if count > max_point_count:
            max_point_count = count

    top_points = sorted(points, key=lambda item: item.get("count", 0), reverse=True)[:10]

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    s.month,
                    COUNT(*)::INT AS record_count,
                    ROUND(MAX(s.probability) * 100)::INT AS peak_probability,
                    ROUND(AVG(s.probability) * 100)::INT AS avg_probability
                FROM sightings s
                WHERE s.bird_id = %s
                GROUP BY s.month
                ORDER BY s.month ASC
                """,
                (bird_id,),
            )
            monthly_rows = cur.fetchall()

            cur.execute(
                """
                SELECT
                    l.id,
                    l.name,
                    l.province,
                    l.type,
                    l.lat,
                    l.lng,
                    COUNT(*)::INT AS active_months,
                    ROUND(MAX(s.probability) * 100)::INT AS peak_probability,
                    ROUND(SUM(s.probability) * 100)::INT AS score
                FROM sightings s
                JOIN locations l ON l.id = s.location_id
                WHERE s.bird_id = %s
                GROUP BY l.id, l.name, l.province, l.type, l.lat, l.lng
                ORDER BY score DESC, peak_probability DESC, active_months DESC
                LIMIT 5
                """,
                (bird_id,),
            )
            top_spot_rows = cur.fetchall()

    monthly_frequency = [
        {
            "month": row["month"],
            "record_count": row["record_count"],
            "peak_probability": row["peak_probability"],
            "avg_probability": row["avg_probability"],
        }
        for row in monthly_rows
    ]

    where_to_watch = [
        {
            "id": row["id"],
            "name": row["name"],
            "province": row["province"],
            "type": row["type"],
            "lat": row["lat"],
            "lng": row["lng"],
            "active_months": row["active_months"],
            "peak_probability": row["peak_probability"],
            "score": row["score"],
        }
        for row in top_spot_rows
    ]

    return {
        "bird": {
            "id": row["id"],
            "name_zh": row["name_zh"],
            "name_latin": row["name_latin"],
            "category": row["category"],
            "rarity": row["rarity"],
            "icon_url": row["icon_url"],
            "description": row["description"],
        },
        "taxonomy": {
            "order_name_zh": row["order_name_zh"] or row["order_name_en"] or "未分类",
            "order_name_en": row["order_name_en"],
            "family_name_zh": row["family_name_zh"] or row["family_name_en"] or row["category"],
            "family_name_en": row["family_name_en"],
        },
        "morphology": {
            "text": row["description"] or "暂无形态描述",
            "source": "local",
        },
        "introduction": intro_payload,
        "photo": photo_payload,
        "audio": audio_payload,
        "distribution": {
            **distribution_payload,
            "summary": {
                "total_points": len(points),
                "month_count": len(month_totals),
                "month_totals": dict(sorted(month_totals.items())),
                "max_point_count": max_point_count,
                "top_points": top_points,
            },
        },
        "monthly_frequency": monthly_frequency,
        "where_to_watch": where_to_watch,
        "availability": {
            "has_photo": bool(photo_payload.get("url")),
            "has_audio": bool(audio_payload.get("items")),
            "has_distribution": bool(points),
        },
        "partial": partial,
        "degraded": degraded,
    }


@app.get("/api/birds/{bird_id}")
def get_bird_detail(bird_id: str):
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM birds WHERE id = %s", (bird_id,))
            bird = cur.fetchone()
            if not bird:
                raise HTTPException(status_code=404, detail="bird not found")

            cur.execute(
                """
                SELECT
                    s.month,
                    l.id,
                    l.name,
                    l.province,
                    l.type,
                    s.probability
                FROM sightings s
                JOIN locations l ON l.id = s.location_id
                WHERE s.bird_id = %s
                ORDER BY s.month ASC, s.probability DESC
                """,
                (bird_id,),
            )
            rows = cur.fetchall()

    locations_by_month = defaultdict(list)
    for row in rows:
        locations_by_month[str(row["month"])].append(
            {
                "id": row["id"],
                "name": row["name"],
                "province": row["province"],
                "type": row["type"],
                "probability": _to_float(row["probability"]),
            }
        )

    return {
        "id": bird["id"],
        "name_zh": bird["name_zh"],
        "name_latin": bird["name_latin"],
        "category": bird["category"],
        "rarity": bird["rarity"],
        "icon_url": bird["icon_url"],
        "description": bird["description"],
        "locations_by_month": locations_by_month,
    }


@app.post("/api/chat", response_model=ChatResponse)
def chat(req: ChatRequest):
    context = req.context
    related_spots = None

    if context and context.month and context.location_id:
        with get_conn() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT l.name
                    FROM locations l
                    WHERE l.id = %s
                    """,
                    (context.location_id,),
                )
                loc = cur.fetchone()

                cur.execute(
                    """
                    SELECT b.name_zh, s.probability
                    FROM sightings s
                    JOIN birds b ON b.id = s.bird_id
                    WHERE s.location_id = %s AND s.month = %s
                    ORDER BY s.probability DESC
                    LIMIT 3
                    """,
                    (context.location_id, context.month),
                )
                top_birds = cur.fetchall()

        location_name = context.location_name or (loc["name"] if loc else context.location_id)
        if top_birds:
            birds_text = "、".join([f"{r['name_zh']}({int(_to_float(r['probability']) * 100)}%)" for r in top_birds])
            answer = (
                f"当前是无 RAG 本地模式。基于结构化数据，{location_name} 在 {context.month} 月"
                f"可优先关注：{birds_text}。"
                "后续启用 RAG 后，我会补充习性、机位和器材建议并附来源。"
            )
        else:
            answer = (
                f"当前是无 RAG 本地模式。{location_name} 在 {context.month} 月暂无样例目击记录。"
                "你可以切换月份或地点继续查询。"
            )

    elif context and context.month:
        with get_conn() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT l.id, l.name, COUNT(DISTINCT s.bird_id)::INT AS bird_count
                    FROM sightings s
                    JOIN locations l ON l.id = s.location_id
                    WHERE s.month = %s
                    GROUP BY l.id, l.name
                    ORDER BY bird_count DESC, l.name ASC
                    LIMIT 3
                    """,
                    (context.month,),
                )
                rows = cur.fetchall()

        related_spots = [{"id": row["id"], "name": row["name"]} for row in rows]
        if rows:
            top_text = "、".join([f"{r['name']}({r['bird_count']}种)" for r in rows])
            answer = (
                f"当前是无 RAG 本地模式。{context.month} 月按记录活跃度，推荐先看：{top_text}。"
                "后续接入 RAG 后可回答更细的鸟类知识和拍摄建议。"
            )
        else:
            answer = f"当前是无 RAG 本地模式。{context.month} 月暂无样例数据。"

    else:
        answer = (
            "当前是无 RAG 本地模式，我已保留 /api/chat 接口。"
            "你可以附带 context.month 和 context.location_id 获取结构化推荐。"
        )

    return ChatResponse(answer=answer, sources=[], related_spots=related_spots)


@app.get("/api/chat/suggestions")
def chat_suggestions(
    location_id: Optional[str] = None,
    month: Optional[int] = Query(default=None, ge=1, le=12),
):
    location_name = None
    if location_id:
        with get_conn() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT name FROM locations WHERE id = %s", (location_id,))
                row = cur.fetchone()
                location_name = row["name"] if row else None

    if location_name and month:
        questions = [
            f"{location_name}{month}月有哪些猛禽？",
            f"{location_name}{month}月更适合清晨还是傍晚拍摄？",
            f"{location_name}新手拍摄最容易出片的鸟种有哪些？",
        ]
    else:
        questions = [
            "这个月新手适合去哪里拍鸟？",
            "我该如何按月份选择观鸟地点？",
            "如何快速筛选湿地类热点？",
        ]

    return [{"question": q} for q in questions]
