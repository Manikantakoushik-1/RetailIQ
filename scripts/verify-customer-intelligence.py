"""Read-only live Phase 3 contract verification; run with apps/api/.venv Python."""

import argparse
from datetime import date
from decimal import Decimal, localcontext
from urllib.parse import quote

import httpx


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", default="retail-demo")
    parser.add_argument("--start", default="2025-01-01")
    parser.add_argument("--end", default="2025-01-04")
    parser.add_argument("--country")
    parser.add_argument("--port", type=int, default=8001)
    parser.add_argument(
        "--expect-demo",
        action="store_true",
        help="Require the unchanged fictional sample totals",
    )
    args = parser.parse_args()
    params = {"start": args.start, "end": args.end}
    if args.country:
        params["country"] = args.country
    if args.expect_demo and (args.dataset, args.start, args.end, args.country) != (
        "retail-demo",
        "2025-01-01",
        "2025-01-04",
        None,
    ):
        parser.error("--expect-demo requires the default fictional sample scope")
    url = f"http://127.0.0.1:{args.port}/api/v1/datasets/{quote(args.dataset, safe='')}/customer-segments"
    with localcontext() as context, httpx.Client(trust_env=False, timeout=10) as client:
        context.prec = 100

        def read(suffix="", **extra):
            response = client.get(url + suffix, params=params | extra)
            response.raise_for_status()
            require(
                response.headers.get("Cache-Control") == "no-store",
                "Missing no-store response header",
            )
            require(
                response.headers.get("X-Request-ID"), "Missing request correlation ID"
            )
            result = response.json()
            require(
                result["dataset_slug"] == args.dataset
                and result["start"] == args.start
                and result["end"] == args.end
                and result["country"] == args.country,
                "Wrong response scope",
            )
            require(
                result["feature_version"] == "rfm-v1"
                and result["scoring_version"] == "rfm-midrank-v1",
                "Unsupported versions",
            )
            return result

        summary = read("/summary")
        require(len(summary["segments"]) == 8, "Expected eight segment buckets")
        require(
            sum(b["customer_count"] for b in summary["segments"])
            == summary["cohort_size"],
            "Customer count does not reconcile",
        )
        require(
            sum(b["sale_orders"] for b in summary["segments"])
            == summary["sale_orders"],
            "Sale orders do not reconcile",
        )
        require(
            sum(Decimal(b["net_revenue"]) for b in summary["segments"])
            == Decimal(summary["net_revenue"]),
            "Net revenue does not reconcile",
        )
        print("[PASS] Cohort segment totals reconcile")

        page = read(limit=25)
        require(len(page["items"]) <= 25, "Page exceeds limit")
        if args.expect_demo:
            require(
                summary["cohort_size"] == 1
                and summary["sale_orders"] == 1
                and Decimal(summary["net_revenue"]) == Decimal("15.2500"),
                "Fictional sample totals differ; check imported dataset",
            )
            require(len(page["items"]) == 1, "Expected one sample customer")

        if page["items"]:
            row = page["items"][0]
            key = row["customer_id"]
            detail = read("/" + key)
            profile = read("/" + key + "/profile")
            filtered = read(segment=row["segment"], limit=25)
            require(
                detail["customer"] == row and profile["customer"] == row,
                "Score changed across reads; stop concurrent imports",
            )
            require(
                all(item["segment"] == row["segment"] for item in filtered["items"]),
                "Segment filter failed",
            )
            require(
                len(profile["activity"])
                == (date.fromisoformat(args.end) - date.fromisoformat(args.start)).days,
                "Incomplete UTC activity",
            )
            for field, total in row["metrics"].items():
                require(
                    sum(Decimal(str(p["metrics"][field])) for p in profile["activity"])
                    == Decimal(str(total)),
                    f"Profile {field} does not reconcile",
                )
            require(len(profile["products"]) <= 10, "Too many products")
            if not profile["products_truncated"]:
                require(
                    sum(
                        Decimal(p["metrics"]["net_revenue"])
                        for p in profile["products"]
                    )
                    == Decimal(row["rfm"]["monetary"]),
                    "Product revenue mismatch",
                )
            if args.expect_demo:
                require(
                    row["scores"]["code"] == "333"
                    and row["scores"]["total"] == 9
                    and row["segment"] == "mid_recency",
                    "Incorrect sample score",
                )
                require(
                    row["rfm"]["recency_days"] == 3
                    and row["rfm"]["frequency"] == 1
                    and Decimal(row["rfm"]["monetary"]) == Decimal("15.25"),
                    "Incorrect sample RFM",
                )
            print(
                "[PASS] List, detail, segment filter, profile and daily reconciliation"
            )
        else:
            require(
                summary["cohort_size"] == 0,
                "Unexpected empty first page; stop concurrent imports",
            )
            print("[PASS] Empty customer cohort")

        for suffix, extra, status in [
            ("", {"segment": "invalid"}, 422),
            ("", {"cursor": "invalid"}, 400),
            ("/0/profile", {}, 422),
        ]:
            response = client.get(url + suffix, params=params | extra)
            require(
                response.status_code == status,
                f"Expected HTTP {status}, received {response.status_code}",
            )
            require(
                response.json()["error"]["request_id"]
                == response.headers.get("X-Request-ID"),
                "Error correlation mismatch",
            )
        print("[PASS] Validation failures and request IDs")
        print(
            "Phase 3 live checks passed. Database restart and UI verification are separate."
        )


if __name__ == "__main__":
    main()
