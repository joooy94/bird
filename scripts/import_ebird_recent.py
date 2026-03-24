#!/usr/bin/env python3
import argparse
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Any


PROVINCE_PATTERN = re.compile(r"([^,，\s]+?(省|市|自治区|特别行政区))")


@dataclass
class DbConfig:
    host: str
    port: int
    dbname: str
    user: str
    password: str

    @property
    def dsn(self) -> str:
        return (
            f"host={self.host} port={self.port} dbname={self.dbname} "
            f"user={self.user} password={self.password}"
        )


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Import recent eBird observations into birdmap tables"
    )
    parser.add_argument("--api-key", default=os.getenv("EBIRD_API_KEY"))
    parser.add_argument("--region", default="CN", help="eBird region code, e.g. CN or CN-31")
    parser.add_argument("--back", type=int, default=7, help="Recent days to fetch")
    parser.add_argument("--max-results", type=int, default=500, help="Max observations")
    parser.add_argument("--source", default="official", choices=["official", "ugc"])
    parser.add_argument("--locale", default="zh", help="Taxonomy locale, default zh")
    parser.add_argument("--with-images", action="store_true", help="Fetch bird images from iNaturalist")
    parser.add_argument("--dry-run", action="store_true", help="Fetch and transform but do not write DB")
    return parser.parse_args()


def read_db_config() -> DbConfig:
    return DbConfig(
        host=os.getenv("DB_HOST", "127.0.0.1"),
        port=int(os.getenv("DB_PORT", "5432")),
        dbname=os.getenv("DB_NAME", "bird"),
        user=os.getenv("DB_USER", "postgres"),
        password=os.getenv("DB_PASSWORD", "birdpass"),
    )


def fetch_recent_obs(api_key: str, region: str, back: int, max_results: int) -> list[dict[str, Any]]:
    params = urllib.parse.urlencode({"back": back, "maxResults": max_results})
    url = f"https://api.ebird.org/v2/data/obs/{region}/recent?{params}"
    request = urllib.request.Request(url, headers={"X-eBirdApiToken": api_key})

    with urllib.request.urlopen(request, timeout=30) as resp:
        payload = resp.read().decode("utf-8")

    data = json.loads(payload)
    if not isinstance(data, list):
        raise RuntimeError("Unexpected eBird response format")
    return data


def split_chunks(items: list[str], size: int) -> list[list[str]]:
    return [items[idx : idx + size] for idx in range(0, len(items), size)]


def fetch_ebird_taxonomy(api_key: str, species_codes: list[str], locale: str) -> dict[str, dict[str, Any]]:
    if not species_codes:
        return {}

    joined = ",".join(species_codes)
    params = urllib.parse.urlencode(
        {
            "species": joined,
            "fmt": "json",
            "locale": locale,
        }
    )
    url = f"https://api.ebird.org/v2/ref/taxonomy/ebird?{params}"
    req = urllib.request.Request(url, headers={"X-eBirdApiToken": api_key})

    with urllib.request.urlopen(req, timeout=30) as resp:
        payload = resp.read().decode("utf-8")

    rows = json.loads(payload)
    result: dict[str, dict[str, Any]] = {}
    for row in rows:
        code = row.get("speciesCode")
        if code:
            result[str(code).lower()] = row
    return result


def fetch_inat_image_url(scientific_name: str) -> str | None:
    params = urllib.parse.urlencode({"q": scientific_name, "per_page": 1})
    url = f"https://api.inaturalist.org/v1/taxa?{params}"

    with urllib.request.urlopen(url, timeout=20) as resp:
        payload = resp.read().decode("utf-8")

    data = json.loads(payload)
    results = data.get("results") or []
    if not results:
        return None

    photo = (results[0] or {}).get("default_photo") or {}
    return photo.get("medium_url")


def parse_month(obs_dt: str) -> int:
    # obsDt examples: "2026-03-23 07:46" or "2026-03-23"
    date_part = obs_dt.split(" ")[0]
    return datetime.strptime(date_part, "%Y-%m-%d").month


def infer_province(loc_name: str) -> str:
    match = PROVINCE_PATTERN.search(loc_name)
    if match:
        return match.group(1)

    if "," in loc_name:
        parts = [p.strip() for p in re.split(r"[,，]", loc_name) if p.strip()]
        if len(parts) >= 2:
            return parts[-2][:32]

    return "未知"


def infer_spot_type(loc_name: str) -> str:
    name = loc_name.lower()
    wetland_keywords = ["wetland", "湿地", "湖", "river", "河", "湾", "滩", "pond", "marsh"]
    resident_keywords = ["park", "公园", "植物园", "校园", "forest", "山"]

    if any(keyword in name for keyword in wetland_keywords):
        return "wetland"
    if any(keyword in name for keyword in resident_keywords):
        return "resident"
    return "migrant"


def infer_probability(how_many: Any) -> Decimal:
    if how_many is None:
        return Decimal("0.45")

    try:
        n = float(how_many)
    except (TypeError, ValueError):
        return Decimal("0.45")

    if n <= 1:
        return Decimal("0.40")
    if n <= 3:
        return Decimal("0.55")
    if n <= 10:
        return Decimal("0.70")
    if n <= 30:
        return Decimal("0.82")
    return Decimal("0.90")


def make_location_id(loc_id: str) -> str:
    return f"ebird_{loc_id.lower()}"


def make_bird_id(species_code: str) -> str:
    return f"ebird_{species_code.lower()}"


def infer_category(order_name: str | None) -> str:
    if not order_name:
        return "鸣禽"

    raptor_orders = {"Accipitriformes", "Falconiformes", "Strigiformes"}
    shore_orders = {
        "Charadriiformes",
        "Ciconiiformes",
        "Pelecaniformes",
        "Gruiformes",
        "Procellariiformes",
    }
    water_orders = {"Anseriformes", "Podicipediformes", "Gaviiformes"}
    ground_orders = {"Galliformes", "Otidiformes"}

    if order_name in raptor_orders:
        return "猛禽"
    if order_name in shore_orders:
        return "涉禽"
    if order_name in water_orders:
        return "游禽"
    if order_name in ground_orders:
        return "走禽"
    return "鸣禽"


def transform(
    observations: list[dict[str, Any]],
    source: str,
    taxonomy_map: dict[str, dict[str, Any]],
    with_images: bool,
):
    locations: dict[str, dict[str, Any]] = {}
    birds: dict[str, dict[str, Any]] = {}
    sightings: dict[tuple[str, str, int, str], dict[str, Any]] = {}

    for obs in observations:
        required = ["locId", "locName", "lat", "lng", "speciesCode", "comName", "sciName", "obsDt"]
        if not all(k in obs for k in required):
            continue

        loc_id = make_location_id(str(obs["locId"]))
        bird_id = make_bird_id(str(obs["speciesCode"]))
        month = parse_month(str(obs["obsDt"]))

        if loc_id not in locations:
            loc_name = str(obs["locName"])
            locations[loc_id] = {
                "id": loc_id,
                "name": loc_name[:120],
                "province": infer_province(loc_name),
                "lat": float(obs["lat"]),
                "lng": float(obs["lng"]),
                "type": infer_spot_type(loc_name),
                "elevation": None,
                "area_km2": None,
                "difficulty": "中级",
                "best_hours": "05:30–09:00",
                "description": "Imported from eBird recent observations",
            }

        if bird_id not in birds:
            species_code = str(obs["speciesCode"]).strip().lower()
            tax = taxonomy_map.get(species_code, {})

            common_name = str(tax.get("comName") or obs["comName"]).strip()[:120]
            sci_name = str(obs["sciName"]).strip()[:120]
            order_name = str(tax.get("order") or "").strip()
            icon_url = None

            if with_images and sci_name:
                try:
                    icon_url = fetch_inat_image_url(sci_name)
                    time.sleep(0.08)
                except Exception:
                    icon_url = None

            birds[bird_id] = {
                "id": bird_id,
                "name_zh": common_name,
                "name_latin": sci_name,
                "category": infer_category(order_name),
                "rarity": "common",
                "icon_url": icon_url,
                "description": "Imported from eBird recent observations",
            }

        sighting_key = (loc_id, bird_id, month, source)
        probability = infer_probability(obs.get("howMany"))
        notes = f"obsDt={obs.get('obsDt')}; subId={obs.get('subId', '-')}; reviewed={obs.get('obsReviewed', False)}"

        existing = sightings.get(sighting_key)
        if existing is None or probability > existing["probability"]:
            sightings[sighting_key] = {
                "location_id": loc_id,
                "bird_id": bird_id,
                "month": month,
                "probability": probability,
                "source": source,
                "notes": notes[:250],
            }

    return list(locations.values()), list(birds.values()), list(sightings.values())


def upsert_all(conn, locations, birds, sightings) -> None:
    with conn.cursor() as cur:
        cur.executemany(
            """
            INSERT INTO locations (
                id, name, province, lat, lng, type, elevation, area_km2,
                difficulty, best_hours, description
            ) VALUES (
                %(id)s, %(name)s, %(province)s, %(lat)s, %(lng)s, %(type)s,
                %(elevation)s, %(area_km2)s, %(difficulty)s, %(best_hours)s, %(description)s
            )
            ON CONFLICT (id) DO UPDATE SET
                name = EXCLUDED.name,
                province = EXCLUDED.province,
                lat = EXCLUDED.lat,
                lng = EXCLUDED.lng,
                type = EXCLUDED.type,
                description = EXCLUDED.description,
                best_hours = EXCLUDED.best_hours
            """,
            locations,
        )

        cur.executemany(
            """
            INSERT INTO birds (
                id, name_zh, name_latin, category, rarity, icon_url, description
            ) VALUES (
                %(id)s, %(name_zh)s, %(name_latin)s, %(category)s, %(rarity)s, %(icon_url)s, %(description)s
            )
            ON CONFLICT (id) DO UPDATE SET
                name_zh = EXCLUDED.name_zh,
                name_latin = EXCLUDED.name_latin,
                category = EXCLUDED.category,
                icon_url = COALESCE(EXCLUDED.icon_url, birds.icon_url),
                description = EXCLUDED.description
            """,
            birds,
        )

        cur.executemany(
            """
            INSERT INTO sightings (
                location_id, bird_id, month, probability, source, notes
            ) VALUES (
                %(location_id)s, %(bird_id)s, %(month)s, %(probability)s, %(source)s, %(notes)s
            )
            ON CONFLICT (location_id, bird_id, month, source) DO UPDATE SET
                probability = GREATEST(sightings.probability, EXCLUDED.probability),
                notes = EXCLUDED.notes
            """,
            sightings,
        )


def main() -> int:
    args = parse_args()

    if not args.api_key:
        print("Missing eBird API key. Set --api-key or EBIRD_API_KEY", file=sys.stderr)
        return 2

    observations = fetch_recent_obs(
        api_key=args.api_key,
        region=args.region,
        back=args.back,
        max_results=args.max_results,
    )

    species_codes = sorted(
        {
            str(obs.get("speciesCode", "")).strip().lower()
            for obs in observations
            if obs.get("speciesCode")
        }
    )

    taxonomy_map: dict[str, dict[str, Any]] = {}
    for chunk in split_chunks(species_codes, 100):
        taxonomy_map.update(fetch_ebird_taxonomy(args.api_key, chunk, args.locale))
        time.sleep(0.05)

    locations, birds, sightings = transform(
        observations,
        source=args.source,
        taxonomy_map=taxonomy_map,
        with_images=args.with_images,
    )

    print(
        f"Fetched {len(observations)} observations -> "
        f"{len(locations)} locations, {len(birds)} birds, {len(sightings)} sightings"
    )

    if args.dry_run:
        return 0

    import psycopg

    db = read_db_config()
    with psycopg.connect(db.dsn) as conn:
        upsert_all(conn, locations, birds, sightings)
        conn.commit()

    print("Import completed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
