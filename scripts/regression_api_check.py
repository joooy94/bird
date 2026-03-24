#!/usr/bin/env python3
import argparse
import json
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Any


@dataclass
class ApiResponse:
    status: int
    payload: Any


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Minimal API regression checks")
    parser.add_argument("--base-url", default="http://localhost:8000", help="API base URL")
    return parser.parse_args()


def fetch_json(base_url: str, path: str) -> ApiResponse:
    url = f"{base_url}{path}"
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            body = resp.read().decode("utf-8")
            payload = json.loads(body) if body else None
            return ApiResponse(status=resp.status, payload=payload)
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8")
        payload = json.loads(body) if body else None
        return ApiResponse(status=exc.code, payload=payload)


def ensure(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def run_checks(base_url: str) -> None:
    health = fetch_json(base_url, "/healthz")
    ensure(health.status == 200, "healthz status should be 200")
    ensure(isinstance(health.payload, dict) and health.payload.get("status") == "ok", "healthz payload invalid")

    spots = fetch_json(base_url, "/api/spots?month=4")
    ensure(spots.status == 200, "/api/spots should be 200")
    ensure(isinstance(spots.payload, list), "/api/spots payload should be list")
    ensure(len(spots.payload) > 0, "/api/spots should return at least 1 spot")
    spot_id = spots.payload[0]["id"]

    heatmap = fetch_json(base_url, "/api/spots/heatmap?month=4")
    ensure(heatmap.status == 200, "/api/spots/heatmap should be 200")
    ensure(isinstance(heatmap.payload, list), "/api/spots/heatmap payload should be list")
    if heatmap.payload:
        first = heatmap.payload[0]
        for field in ("spot_id", "name", "lat", "lng", "weight", "bird_count"):
            ensure(field in first, f"/api/spots/heatmap missing field: {field}")

    recent = fetch_json(base_url, f"/api/spots/{spot_id}/recent")
    ensure(recent.status == 200, "/api/spots/{id}/recent should be 200")
    ensure(isinstance(recent.payload, list), "/api/spots/{id}/recent payload should be list")
    if recent.payload:
        first = recent.payload[0]
        for field in ("date", "bird_name_zh", "count", "source"):
            ensure(field in first, f"/api/spots/{spot_id}/recent missing field: {field}")
        # Fallback case validation (non-ebird spots should still be available).
        if not str(spot_id).startswith("ebird_"):
            ensure(first.get("is_fallback") is True, "non-ebird spot recent should fallback to local data")

    birds = fetch_json(base_url, "/api/birds")
    ensure(birds.status == 200, "/api/birds should be 200")
    ensure(isinstance(birds.payload, list), "/api/birds payload should be list")
    ensure(len(birds.payload) > 0, "/api/birds should return at least 1 bird")
    bird_id = birds.payload[0]["id"]

    taxonomy = fetch_json(base_url, "/api/birds/taxonomy")
    ensure(taxonomy.status == 200, "/api/birds/taxonomy should be 200")
    ensure(isinstance(taxonomy.payload, list), "/api/birds/taxonomy payload should be list")

    distribution = fetch_json(base_url, f"/api/birds/{bird_id}/distribution?month=4")
    ensure(distribution.status == 200, "/api/birds/{id}/distribution should be 200")
    ensure(isinstance(distribution.payload, dict), "/api/birds/{id}/distribution payload should be object")
    ensure("points" in distribution.payload, "/api/birds/{id}/distribution should include points")

    photo = fetch_json(base_url, f"/api/birds/{bird_id}/photo")
    ensure(photo.status == 200, "/api/birds/{id}/photo should be 200")
    ensure(isinstance(photo.payload, dict), "/api/birds/{id}/photo payload should be object")
    ensure("source" in photo.payload and "cached" in photo.payload, "photo payload missing core fields")

    audio = fetch_json(base_url, f"/api/birds/{bird_id}/audio")
    ensure(audio.status == 200, "/api/birds/{id}/audio should be 200")
    ensure(isinstance(audio.payload, dict), "/api/birds/{id}/audio payload should be object")
    ensure("items" in audio.payload and "total" in audio.payload, "audio payload missing core fields")

    info = fetch_json(base_url, f"/api/birds/{bird_id}/info?month=4")
    ensure(info.status == 200, "/api/birds/{id}/info should be 200")
    ensure(isinstance(info.payload, dict), "/api/birds/{id}/info payload should be object")
    for field in ("bird", "photo", "audio", "distribution", "availability", "partial", "degraded"):
        ensure(field in info.payload, f"info payload missing field: {field}")
    ensure(isinstance(info.payload["partial"], bool), "info.partial should be bool")
    ensure(isinstance(info.payload["degraded"], list), "info.degraded should be list")

    not_found = fetch_json(base_url, "/api/birds/not_exists_for_test/info")
    ensure(not_found.status == 404, "invalid bird info should return 404")


def main() -> int:
    args = parse_args()
    try:
        run_checks(args.base_url.rstrip("/"))
    except AssertionError as exc:
        print(f"[FAIL] {exc}", file=sys.stderr)
        return 1
    except Exception as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 2

    print("[OK] Regression checks passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
