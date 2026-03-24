from contextlib import contextmanager
import time

import psycopg
from psycopg.rows import dict_row

from app.config import settings


@contextmanager
def get_conn():
    conn = psycopg.connect(settings.db_dsn, row_factory=dict_row)
    try:
        yield conn
    finally:
        conn.close()


def wait_for_db(max_retries: int = 40, sleep_seconds: float = 1.0) -> None:
    last_err = None
    for _ in range(max_retries):
        try:
            with get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT 1")
                    cur.fetchone()
            return
        except Exception as exc:  # pragma: no cover
            last_err = exc
            time.sleep(sleep_seconds)
    raise RuntimeError(f"Database not ready: {last_err}")
