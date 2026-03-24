#!/usr/bin/env python3
import argparse
import json
import os
import re
import time
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any

import psycopg
from psycopg.rows import dict_row


CJK_PATTERN = re.compile(r"[\u4e00-\u9fff]")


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
        description="Enrich imported eBird birds with Chinese names and images"
    )
    parser.add_argument("--api-key", default=os.getenv("EBIRD_API_KEY"), help="eBird API key")
    parser.add_argument("--locale", default="zh", help="eBird taxonomy locale")
    parser.add_argument("--limit", type=int, default=0, help="Limit number of birds to enrich, 0 means all")
    parser.add_argument("--with-images", action="store_true", help="Fetch image URLs from iNaturalist")
    parser.add_argument("--dry-run", action="store_true")
    return parser.parse_args()


def read_db_config() -> DbConfig:
    return DbConfig(
        host=os.getenv("DB_HOST", "127.0.0.1"),
        port=int(os.getenv("DB_PORT", "5432")),
        dbname=os.getenv("DB_NAME", "bird"),
        user=os.getenv("DB_USER", "postgres"),
        password=os.getenv("DB_PASSWORD", "birdpass"),
    )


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
            result[str(code)] = row
    return result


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


def is_chinese(text: str | None) -> bool:
    if not text:
        return False
    return bool(CJK_PATTERN.search(text))


def main() -> int:
    args = parse_args()
    if not args.api_key:
        raise SystemExit("Missing eBird API key. Set --api-key or EBIRD_API_KEY")

    db = read_db_config()

    with psycopg.connect(db.dsn, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, name_zh, name_latin, icon_url
                FROM birds
                WHERE id LIKE 'ebird_%'
                ORDER BY id
                """
            )
            birds = cur.fetchall()

    if args.limit and args.limit > 0:
        birds = birds[: args.limit]

    species_codes = [row["id"].replace("ebird_", "", 1) for row in birds]

    taxonomy_map: dict[str, dict[str, Any]] = {}
    for chunk in split_chunks(species_codes, 100):
        taxonomy_map.update(fetch_ebird_taxonomy(args.api_key, chunk, args.locale))
        time.sleep(0.05)

    updates: list[dict[str, Any]] = []
    image_updated = 0
    chinese_updated = 0

    for row in birds:
        species_code = row["id"].replace("ebird_", "", 1)
        tax = taxonomy_map.get(species_code, {})

        com_name = (tax.get("comName") or "").strip()
        order_name = (tax.get("order") or "").strip()

        target_name = row["name_zh"]
        if com_name and (not is_chinese(row["name_zh"]) or is_chinese(com_name)):
            target_name = com_name

        icon_url = row["icon_url"]
        if args.with_images and not icon_url and row["name_latin"]:
            try:
                icon_url = fetch_inat_image_url(row["name_latin"])
                time.sleep(0.08)
            except Exception:
                icon_url = None

        new_category = infer_category(order_name)

        if target_name != row["name_zh"]:
            chinese_updated += 1
        if icon_url and icon_url != row["icon_url"]:
            image_updated += 1

        updates.append(
            {
                "id": row["id"],
                "name_zh": target_name,
                "category": new_category,
                "icon_url": icon_url,
            }
        )

    print(
        f"Prepared {len(updates)} rows; chinese_updated={chinese_updated}; image_updated={image_updated}"
    )

    if args.dry_run:
        return 0

    with psycopg.connect(db.dsn) as conn:
        with conn.cursor() as cur:
            cur.executemany(
                """
                UPDATE birds
                SET name_zh = %(name_zh)s,
                    category = %(category)s,
                    icon_url = COALESCE(%(icon_url)s, icon_url)
                WHERE id = %(id)s
                """,
                updates,
            )
        conn.commit()

    print("Enrichment completed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
