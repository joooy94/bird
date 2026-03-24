#!/usr/bin/env python3
import argparse
import os
from dataclasses import dataclass

import psycopg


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
        description="Backfill distribution_grid from sightings + locations"
    )
    parser.add_argument("--grid-size", type=float, default=0.5, help="Grid size in degree, default 0.5")
    parser.add_argument("--month", type=int, default=0, help="Only rebuild one month (1-12)")
    parser.add_argument("--bird-id", default="", help="Only rebuild one bird_id")
    parser.add_argument("--dry-run", action="store_true", help="Preview only")
    return parser.parse_args()


def read_db_config() -> DbConfig:
    return DbConfig(
        host=os.getenv("DB_HOST", "127.0.0.1"),
        port=int(os.getenv("DB_PORT", "5432")),
        dbname=os.getenv("DB_NAME", "bird"),
        user=os.getenv("DB_USER", "postgres"),
        password=os.getenv("DB_PASSWORD", "birdpass"),
    )


def main() -> int:
    args = parse_args()
    if args.grid_size <= 0:
        raise SystemExit("--grid-size must be > 0")
    if args.month and not (1 <= args.month <= 12):
        raise SystemExit("--month must be between 1 and 12")

    db = read_db_config()
    grid = float(args.grid_size)
    month_filter = int(args.month) if args.month else None
    bird_filter = args.bird_id.strip() or None

    with psycopg.connect(db.dsn) as conn:
        with conn.cursor() as cur:
            where_clauses = []
            sql_params: dict[str, float | int | str] = {"grid": grid}
            if month_filter:
                where_clauses.append("s.month = %(month)s")
                sql_params["month"] = month_filter
            if bird_filter:
                where_clauses.append("s.bird_id = %(bird_id)s")
                sql_params["bird_id"] = bird_filter

            where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""
            cur.execute(
                f"""
                WITH base AS (
                    SELECT
                        s.bird_id,
                        s.month,
                        FLOOR(l.lat / %(grid)s) * %(grid)s + %(grid)s / 2 AS grid_lat,
                        FLOOR(l.lng / %(grid)s) * %(grid)s + %(grid)s / 2 AS grid_lng,
                        GREATEST(1, ROUND(s.probability * 100))::INT AS weight
                    FROM sightings s
                    JOIN locations l ON l.id = s.location_id
                    {where_sql}
                )
                SELECT
                    bird_id,
                    month,
                    ROUND(grid_lat::numeric, 4)::double precision AS lat,
                    ROUND(grid_lng::numeric, 4)::double precision AS lng,
                    SUM(weight)::INT AS obs_count
                FROM base
                GROUP BY bird_id, month, lat, lng
                ORDER BY bird_id, month, obs_count DESC
                """,
                sql_params,
            )
            rows = cur.fetchall()

    print(
        f"Prepared {len(rows)} distribution rows at grid={grid}; "
        f"month={month_filter or 'ALL'}; bird_id={bird_filter or 'ALL'}"
    )
    if args.dry_run:
        return 0

    with psycopg.connect(db.dsn) as conn:
        with conn.cursor() as cur:
            if month_filter and bird_filter:
                cur.execute(
                    """
                    DELETE FROM distribution_grid
                    WHERE source = 'derived' AND month = %s AND bird_id = %s
                    """,
                    (month_filter, bird_filter),
                )
            elif month_filter:
                cur.execute(
                    """
                    DELETE FROM distribution_grid
                    WHERE source = 'derived' AND month = %s
                    """,
                    (month_filter,),
                )
            elif bird_filter:
                cur.execute(
                    """
                    DELETE FROM distribution_grid
                    WHERE source = 'derived' AND bird_id = %s
                    """,
                    (bird_filter,),
                )
            else:
                cur.execute("DELETE FROM distribution_grid WHERE source = 'derived'")
            cur.executemany(
                """
                INSERT INTO distribution_grid (
                    bird_id, month, lat, lng, grid_size_deg, obs_count, source
                )
                VALUES (%s, %s, %s, %s, %s, %s, 'derived')
                ON CONFLICT (bird_id, month, lat, lng, source) DO UPDATE SET
                    grid_size_deg = EXCLUDED.grid_size_deg,
                    obs_count = EXCLUDED.obs_count
                """,
                [
                    (
                        row[0],  # bird_id
                        row[1],  # month
                        row[2],  # lat
                        row[3],  # lng
                        grid,
                        row[4],  # obs_count
                    )
                    for row in rows
                ],
            )
        conn.commit()

    print("Backfill completed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
