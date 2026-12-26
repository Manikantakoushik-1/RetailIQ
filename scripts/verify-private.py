"""Verify the separate deployment without exposing viewer credentials."""

import argparse
import base64
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
BASE = "http://127.0.0.1:8080"
SUMMARY = (
    "/api/v1/datasets/retail-demo/analytics/summary?start=2025-01-01&end=2025-01-04"
)
PRODUCTS = SUMMARY.replace("/summary?", "/products?") + "&limit=100"
BUSINESS_INSIGHTS = SUMMARY.replace("/analytics/summary?", "/business-insights?")
MODEL_INVENTORY = "/api/v1/datasets/retail-demo/model-monitoring"
CAMPAIGN_AUDIENCES = SUMMARY.replace("/analytics/summary?", "/customer-segments/summary?")


def password():
    values = (
        (ROOT / "infra/production/.env.local")
        .read_text(encoding="utf-8-sig")
        .splitlines()
    )
    matches = [
        line.split("=", 1)[1]
        for line in values
        if line.startswith("RETAILIQ_VIEWER_PASSWORD=")
    ]
    if len(matches) != 1 or not re.fullmatch("[a-f0-9]{64}", matches[0]):
        raise RuntimeError("Invalid viewer configuration")
    return matches[0]


def request(path, secret=None, method="GET"):
    headers = {}
    if secret:
        headers["Authorization"] = (
            "Basic " + base64.b64encode(("viewer:" + secret).encode()).decode()
        )
    req = Request(BASE + path, headers=headers, method=method)
    try:
        with urlopen(req, timeout=10) as response:
            return response.status, response.headers, response.read()
    except HTTPError as error:
        return error.code, error.headers, error.read()


def check(secret, expect_demo, unavailable, expect_models=False):
    def expect(path, code, auth=secret, method="GET"):
        status, headers, body = request(path, auth, method)
        if status != code:
            raise RuntimeError(
                f"Expected {code}, got {status} for {path.split('?')[0]}"
            )
        if not headers.get("X-Request-ID"):
            raise RuntimeError("Missing request ID")
        return headers, body

    expect("/health/live", 200, None)
    expect("/", 401, None)
    expect("/api/v1/datasets", 401, None)
    expect(PRODUCTS, 401, None)
    expect(CAMPAIGN_AUDIENCES, 401, None)
    expect("/campaigns", 401, None)
    expect(BUSINESS_INSIGHTS, 401, None)
    expect("/business-insights", 401, None)
    expect(MODEL_INVENTORY, 401, None)
    expect("/model-operations", 401, None)
    expect("/metrics", 401, None)
    expect("/api/v1/status", 401, "wrong")
    expect("/api/v1/status", 405, method="POST")
    expect(CAMPAIGN_AUDIENCES, 405, method="POST")
    expect(BUSINESS_INSIGHTS, 405, method="POST")
    expect(MODEL_INVENTORY, 405, method="POST")
    expect("/docs", 404)
    expect("/api/v1/not-real", 404)
    expect("/health/ready", 503 if unavailable else 200)
    if unavailable:
        expect("/api/v1/datasets", 503)
        expect(PRODUCTS, 503)
        expect(CAMPAIGN_AUDIENCES, 503)
        expect(BUSINESS_INSIGHTS, 503)
        expect(MODEL_INVENTORY, 503)
    else:
        expect("/", 200)
        expect("/customers", 200)
        expect("/products", 200)
        expect("/campaigns", 200)
        expect("/business-insights", 200)
        expect("/model-operations", 200)
        expect("/api/v1/status", 200)
        headers, _ = expect("/api/v1/datasets", 200)
        if headers.get("Cache-Control") != "no-store":
            raise RuntimeError("Business-data response is cacheable")
        if expect_demo:
            _, body = expect(SUMMARY, 200)
            payload = json.loads(body)["metrics"]
            if Decimal(str(payload["gross_sales"])) != Decimal("39.0000") or Decimal(
                str(payload["net_revenue"])
            ) != Decimal("28.7500"):
                raise RuntimeError("Synthetic analytics reconciliation failed")
            headers, body = expect(BUSINESS_INSIGHTS, 200)
            insight = json.loads(body)
            if (
                headers.get("Cache-Control") != "no-store"
                or insight["current"] != payload
                or insight["comparison"] != "outside_observed_range"
                or insight["net_change_ratio"] is not None
                or "review_returns" not in insight["signals"]
            ):
                raise RuntimeError("Business insight evidence reconciliation failed")
            print("[PASS] Business insights historical metrics and comparison boundary")
            headers, body = expect(PRODUCTS, 200)
            products = json.loads(body)
            items = products["items"]
            if (
                headers.get("Cache-Control") != "no-store"
                or products["dataset_slug"] != "retail-demo"
                or products["currency"] != "GBP"
                or products["start"] != "2025-01-01"
                or products["end"] != "2025-01-04"
                or products["timezone"] != "UTC"
                or products["country"] is not None
                or products["limit"] != 100
                or products["truncated"]
                or not 1 <= len(items) <= 100
                or len({item["product_id"] for item in items}) != len(items)
            ):
                raise RuntimeError("Invalid synthetic product scope")
            for field in (
                "gross_sales",
                "return_amount",
                "net_revenue",
                "units_sold",
                "units_returned",
                "net_units",
                "line_items",
            ):
                total = sum(Decimal(str(item["metrics"][field])) for item in items)
                if total != Decimal(str(payload[field])):
                    raise RuntimeError(f"Product reconciliation failed: {field}")
            revenues = [Decimal(str(item["metrics"]["net_revenue"])) for item in items]
            if revenues != sorted(revenues, reverse=True):
                raise RuntimeError("Product ranking is not descending")
            print("[PASS] Product ranking, exact totals and private authentication")
            headers, body = expect(CAMPAIGN_AUDIENCES, 200)
            audiences = json.loads(body)
            buckets = audiences["segments"]
            if (
                headers.get("Cache-Control") != "no-store"
                or audiences["dataset_slug"] != "retail-demo"
                or audiences["currency"] != "GBP"
                or audiences["start"] != "2025-01-01"
                or audiences["end"] != "2025-01-04"
                or audiences["country"] is not None
                or audiences["timezone"] != "UTC"
                or audiences["feature_version"] != "rfm-v1"
                or audiences["scoring_version"] != "rfm-midrank-v1"
                or len(buckets) != 8
                or len({bucket["segment"] for bucket in buckets}) != 8
                or audiences["cohort_size"] < 1
            ):
                raise RuntimeError("Invalid campaign audience scope")
            for total_field, bucket_field in (
                ("cohort_size", "customer_count"),
                ("sale_orders", "sale_orders"),
                ("net_revenue", "net_revenue"),
            ):
                total = sum(Decimal(str(bucket[bucket_field])) for bucket in buckets)
                if total != Decimal(str(audiences[total_field])):
                    raise RuntimeError(f"Campaign audience reconciliation failed: {total_field}")
            target = next(bucket for bucket in buckets if bucket["customer_count"] > 0)
            page_url = (
                CAMPAIGN_AUDIENCES.replace("/summary?", "?")
                + "&limit=25&segment=" + target["segment"]
            )
            headers, body = expect(page_url, 200)
            preview = json.loads(body)
            rows = preview["items"]
            if (
                headers.get("Cache-Control") != "no-store"
                or any(preview[key] != audiences[key] for key in (
                    "dataset_slug", "currency", "start", "end", "country",
                    "timezone", "feature_version", "scoring_version",
                ))
                or preview["limit"] != 25
                or preview["segment"] != target["segment"]
                or len(rows) != min(target["customer_count"], 25)
                or len({row["customer_id"] for row in rows}) != len(rows)
                or any(row["segment"] != target["segment"] for row in rows)
                or bool(preview["next_cursor"]) != (target["customer_count"] > 25)
            ):
                raise RuntimeError("Invalid campaign audience preview")
            print("[PASS] Campaign audience reconciliation, bounded preview and read-only boundary")
        if expect_demo:
            headers, body = expect(MODEL_INVENTORY, 200)
            inventory = json.loads(body)
            if (
                headers.get("Cache-Control") != "no-store"
                or inventory["dataset_slug"] != "retail-demo"
                or not inventory["latest_event_day"]
                or any(inventory[kind]["state"] not in ("not_active", "active", "unavailable")
                       for kind in ("churn", "value", "recommendations"))
            ):
                raise RuntimeError("Invalid scoped model inventory")
        if expect_models:
            for dataset, module in (
                ("retail-churn-demo", "churn"),
                ("retail-churn-demo", "value"),
                ("retail-recommendation-demo", "recommendations"),
            ):
                _, body = expect(f"/api/v1/datasets/{dataset}/{module}/model", 200)
                if json.loads(body).get("model") is None:
                    raise RuntimeError(f"No active {module} model")
                model = json.loads(body)["model"]
                inventory_path = f"/api/v1/datasets/{dataset}/model-monitoring"
                headers, body = expect(inventory_path, 200)
                inventory = json.loads(body)
                if (
                    headers.get("Cache-Control") != "no-store"
                    or inventory["dataset_slug"] != dataset
                    or inventory[module] != {"state": "active", "model": model}
                    or model["plan"]["data_kind"] != "synthetic"
                ):
                    raise RuntimeError("Model inventory parity failed")
                if module in ("churn", "value"):
                    path = (
                        inventory_path + "/feature-shift?kind=" + module
                        + "&model_id=" + model["model_id"] + "&as_of=2025-12-01"
                    )
                    headers, body = expect(path, 200)
                    shift = json.loads(body)
                    if (
                        headers.get("Cache-Control") != "no-store"
                        or shift["status"] != "ready"
                        or shift["cohort_size"] != 100
                        or shift["dataset_id"] != inventory["dataset_id"]
                        or shift["model_id"] != model["model_id"]
                        or shift["kind"] != module
                        or len(shift["features"]) != 3
                    ):
                        raise RuntimeError("Feature diagnostic failed")
                    for f in shift["features"]:
                        expected = (f["cohort_mean"] - f["training_mean"]) / f["training_scale"]
                        if abs(f["standardized_shift"] - expected) > 1e-9 * max(1, abs(expected)):
                            raise RuntimeError("Feature shift reconciliation failed")
            print("[PASS] Model inventory, artifact parity and historical feature diagnostics")
            base = "/api/v1/datasets/retail-churn-demo"
            headers, body = expect(base + "/business-insights?start=2025-10-01&end=2025-12-01", 200)
            brief = json.loads(body)
            _, body = expect(base + "/churn/model", 200)
            model = json.loads(body)["model"]
            _, body = expect(
                base + "/churn/predictions?as_of=2025-12-01&limit=100&model_id=" + model["model_id"], 200
            )
            predictions = json.loads(body)["items"]
            churn = brief["churn"]
            if (
                headers.get("Cache-Control") != "no-store"
                or churn["state"] != "ready"
                or churn["cohort_size"] != len(predictions)
                or churn["cohort_size"] != 100
                or churn["evidence"]["model_id"] != model["model_id"]
                or churn["evidence"]["flagged"] != sum(p["flagged"] for p in predictions)
                or churn["evidence"]["data_kind"] != "synthetic"
            ):
                raise RuntimeError("Business insights model parity failed")
            print("[PASS] Business insights aggregate churn inference matches serving API")
    _, metrics = expect("/metrics", 200)
    if (
        b"retailiq_gateway_requests_total" not in metrics
        or b"retailiq_gateway_duration_seconds_bucket" not in metrics
    ):
        raise RuntimeError("Missing gateway metrics")
    print(
        "[PASS] Authentication, read-only boundary, readiness, route handling and metrics"
        + (", database failure" if unavailable else "")
    )


def benchmark(secret, count, concurrency, analytics):
    path = SUMMARY if analytics else "/api/v1/status"

    def one(_):
        start = time.perf_counter()
        try:
            status, _, _ = request(path, secret)
        except OSError:
            status = 0
        return status, (time.perf_counter() - start) * 1000

    start = time.perf_counter()
    with ThreadPoolExecutor(max_workers=concurrency) as pool:
        results = list(pool.map(one, range(count)))
    wall = time.perf_counter() - start
    latencies = sorted(ms for _, ms in results)
    statuses = {}
    for status, _ in results:
        statuses[str(status)] = statuses.get(str(status), 0) + 1
    report = {
        "target": path.split("?")[0],
        "requests": count,
        "concurrency": concurrency,
        "wall_seconds": round(wall, 3),
        "requests_per_second": round(count / wall, 2),
        "p50_ms": round(latencies[(count - 1) // 2], 2),
        "p95_ms": round(latencies[(95 * count + 99) // 100 - 1], 2),
        "p99_ms": round(latencies[(99 * count + 99) // 100 - 1], 2),
        "status_counts": statuses,
    }
    print(json.dumps(report, indent=2))
    if any(code not in ("200", "429", "503") for code in statuses) or not statuses.get(
        "200"
    ):
        raise RuntimeError("Unexpected failures; inspect the report")
    print(
        "429/503 may be deliberate admission shedding or dependency failure; investigate before capacity claims."
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--expect-demo", action="store_true")
    parser.add_argument("--expect-db-down", action="store_true")
    parser.add_argument("--expect-models", action="store_true")
    parser.add_argument("--load", type=int, choices=range(1, 1001), metavar="1..1000")
    parser.add_argument(
        "--concurrency", type=int, choices=range(1, 33), default=4, metavar="1..32"
    )
    parser.add_argument("--analytics", action="store_true")
    args = parser.parse_args()
    secret = password()
    check(secret, args.expect_demo, args.expect_db_down, args.expect_models)
    if args.load:
        if args.expect_db_down:
            parser.error("Load test requires a ready database")
        benchmark(secret, args.load, args.concurrency, args.analytics)


if __name__ == "__main__":
    main()
