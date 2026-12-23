"""Verify version-pinned fixed-horizon value forecasts (bounded demo or small cohort)."""

import argparse
import math
from datetime import date
import httpx


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--base", default="http://127.0.0.1:8001/api/v1")
    p.add_argument("--dataset", default="retail-churn-demo")
    p.add_argument("--as-of", type=date.fromisoformat, default="2025-12-01")
    p.add_argument("--expect-demo", action="store_true")
    a = p.parse_args()
    prefix = f"{a.base.rstrip('/')}/datasets/{a.dataset}/value"
    with httpx.Client(timeout=15, trust_env=False) as client:
        r = client.get(prefix + "/model")
        r.raise_for_status()
        assert r.headers.get("cache-control") == "no-store"
        m = r.json()["model"]
        assert m is not None
        print("[PASS] Active value artifact and provenance")
        for key in ("validation", "test"):
            e = m[key]
            assert 0 <= e["zero_outcomes"] <= e["n"]
            assert e["rmse"] + 1e-9 * max(1, e["mae"]) >= e["mae"] >= 0
            assert all(
                math.isfinite(e[k]) and e[k] >= 0
                for k in (
                    "mean_baseline_mae",
                    "rate_baseline_mae",
                    "actual_mean",
                    "predicted_mean",
                )
            )
        print("[PASS] Held-out metrics and baseline reconciliation")
        params = {"as_of": str(a.as_of), "model_id": m["model_id"], "limit": 25}
        cursor = None
        last = total = 0
        gross = 0.0
        for _ in range(40):
            r = client.get(
                prefix + "/predictions",
                params=params | ({"cursor": cursor} if cursor else {}),
            )
            r.raise_for_status()
            assert r.headers.get("cache-control") == "no-store"
            page = r.json()
            assert (
                page["model_id"] == m["model_id"] and page["dataset_slug"] == a.dataset
            )
            assert (
                page["as_of"] == str(a.as_of)
                and page["horizon"] == m["plan"]["horizon"]
                and page["currency"] == m["currency"]
            )
            assert len(page["items"]) <= 25
            for item in page["items"]:
                key = int(item["customer_id"])
                assert key > last
                last = key
                assert (
                    0 <= item["expected_gross"] <= 1e15
                    and math.isfinite(item["historical_rate"])
                    and item["historical_rate"] >= 0
                )
                total += 1
                gross += item["expected_gross"]
            next_cursor = page["next_cursor"]
            if next_cursor is None:
                break
            assert next_cursor != cursor and len(page["items"]) == 25
            cursor = next_cursor
        else:
            raise AssertionError("Verification limited to 1,000 customers.")
        print(
            f"[PASS] {total} forecasts, approximate {m['currency']} {gross:.2f} total across checked pages"
        )
        assert (
            client.get(
                prefix + "/predictions", params=params | {"model_id": "0" * 64}
            ).status_code
            == 409
        )
        assert (
            client.get(
                prefix + "/predictions", params=params | {"cursor": "bad"}
            ).status_code
            == 400
        )
        assert (
            client.get(
                prefix + "/predictions", params=params | {"limit": 101}
            ).status_code
            == 422
        )
        print("[PASS] Version, scope and page bounds")
        if a.expect_demo:
            assert m["plan"]["data_kind"] == "synthetic" and total == 100
            assert m["train_n"] == m["validation"]["n"] == m["test"]["n"] == 100
            assert m["test"]["mae"] < m["test"]["mean_baseline_mae"]
            assert m["test"]["mae"] < m["test"]["rate_baseline_mae"]
            print("[PASS] Synthetic reference cohort")
        print("Phase 5 live verification passed.")


if __name__ == "__main__":
    main()
