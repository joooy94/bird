#!/usr/bin/env python3
import argparse
import os
from dataclasses import dataclass
from typing import Any

import psycopg
from psycopg.rows import dict_row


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
        description="Backfill species_mapping from existing birds table"
    )
    parser.add_argument("--dry-run", action="store_true", help="Preview only")
    parser.add_argument("--limit", type=int, default=0, help="0 means all")
    parser.add_argument(
        "--rebuild-conflicts",
        action="store_true",
        help="Rebuild species_mapping_conflicts table from current birds",
    )
    return parser.parse_args()


def read_db_config() -> DbConfig:
    return DbConfig(
        host=os.getenv("DB_HOST", "127.0.0.1"),
        port=int(os.getenv("DB_PORT", "5432")),
        dbname=os.getenv("DB_NAME", "bird"),
        user=os.getenv("DB_USER", "postgres"),
        password=os.getenv("DB_PASSWORD", "birdpass"),
    )


def infer_ebird_code(bird_id: str) -> str | None:
    if bird_id.startswith("ebird_"):
        return bird_id.replace("ebird_", "", 1)
    return None


def infer_name_en(name_zh: str) -> str | None:
    # Keep existing English-like values when seed/import stored English in name_zh.
    if name_zh and all(ord(ch) < 128 for ch in name_zh):
        return name_zh
    return None


def canonical_sort_key(row: dict[str, Any]) -> tuple:
    # Canonical priority:
    # 1) More sightings (higher confidence in current app usage)
    # 2) Built-in IDs before imported ebird_ IDs (prefer stable internal IDs)
    # 3) Lexicographic bird_id for deterministic results
    bird_id = row["id"]
    return (
        -int(row.get("sighting_count") or 0),
        1 if str(bird_id).startswith("ebird_") else 0,
        str(bird_id),
    )


def ensure_conflict_table(cur) -> None:
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS species_mapping_conflicts (
            scientific_name TEXT NOT NULL REFERENCES species_mapping(scientific_name) ON DELETE CASCADE,
            bird_id TEXT NOT NULL REFERENCES birds(id) ON DELETE CASCADE,
            canonical_bird_id TEXT REFERENCES birds(id) ON DELETE SET NULL,
            reason TEXT NOT NULL DEFAULT 'duplicate_scientific_name',
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (scientific_name, bird_id)
        )
        """
    )
    cur.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_species_mapping_conflicts_bird_id
            ON species_mapping_conflicts(bird_id)
        """
    )
    cur.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_species_mapping_conflicts_canonical
            ON species_mapping_conflicts(canonical_bird_id)
        """
    )


def main() -> int:
    args = parse_args()
    db = read_db_config()

    with psycopg.connect(db.dsn, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    b.id,
                    b.name_zh,
                    b.name_latin,
                    COUNT(s.bird_id)::INT AS sighting_count
                FROM birds b
                LEFT JOIN sightings s ON s.bird_id = b.id
                GROUP BY b.id, b.name_zh, b.name_latin
                ORDER BY b.id
                """
            )
            rows = cur.fetchall()

    if args.limit and args.limit > 0:
        rows = rows[: args.limit]

    grouped: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        scientific_name = (row["name_latin"] or "").strip()
        if not scientific_name:
            continue
        grouped.setdefault(scientific_name, []).append(row)

    canonical_payload = []
    conflicts_payload = []
    for scientific_name, group_rows in grouped.items():
        sorted_rows = sorted(group_rows, key=canonical_sort_key)
        canonical = sorted_rows[0]
        canonical_payload.append(
            {
                "scientific_name": scientific_name,
                "bird_id": canonical["id"],
                "ebird_code": infer_ebird_code(canonical["id"]),
                "name_zh": canonical["name_zh"],
                "name_en": infer_name_en(canonical["name_zh"]),
            }
        )
        for conflict_row in sorted_rows[1:]:
            conflicts_payload.append(
                {
                    "scientific_name": scientific_name,
                    "bird_id": conflict_row["id"],
                    "canonical_bird_id": canonical["id"],
                    "reason": "duplicate_scientific_name",
                }
            )

    print(
        f"Prepared canonical={len(canonical_payload)}; "
        f"conflicts={len(conflicts_payload)}"
    )
    if args.dry_run:
        return 0

    with psycopg.connect(db.dsn) as conn:
        with conn.cursor() as cur:
            ensure_conflict_table(cur)
            cur.executemany(
                """
                INSERT INTO species_mapping (
                    scientific_name, bird_id, ebird_code, name_zh, name_en, updated_at
                )
                VALUES (
                    %(scientific_name)s, %(bird_id)s, %(ebird_code)s, %(name_zh)s, %(name_en)s, NOW()
                )
                ON CONFLICT (scientific_name) DO UPDATE SET
                    bird_id = CASE
                        WHEN EXISTS (
                            SELECT 1 FROM species_mapping sm2
                            WHERE sm2.bird_id = EXCLUDED.bird_id
                              AND sm2.scientific_name <> species_mapping.scientific_name
                        ) THEN species_mapping.bird_id
                        ELSE EXCLUDED.bird_id
                    END,
                    ebird_code = COALESCE(species_mapping.ebird_code, EXCLUDED.ebird_code),
                    name_zh = COALESCE(species_mapping.name_zh, EXCLUDED.name_zh),
                    name_en = COALESCE(species_mapping.name_en, EXCLUDED.name_en),
                    updated_at = NOW()
                """,
                canonical_payload,
            )

            if args.rebuild_conflicts:
                cur.execute("DELETE FROM species_mapping_conflicts")
                if conflicts_payload:
                    cur.executemany(
                        """
                        INSERT INTO species_mapping_conflicts (
                            scientific_name, bird_id, canonical_bird_id, reason, updated_at
                        )
                        VALUES (
                            %(scientific_name)s, %(bird_id)s, %(canonical_bird_id)s, %(reason)s, NOW()
                        )
                        ON CONFLICT (scientific_name, bird_id) DO UPDATE SET
                            canonical_bird_id = EXCLUDED.canonical_bird_id,
                            reason = EXCLUDED.reason,
                            updated_at = NOW()
                        """,
                        conflicts_payload,
                    )
        conn.commit()

    print("Backfill completed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
