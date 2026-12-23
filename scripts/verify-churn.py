"""Live acceptance: reconcile every demo prediction page with version and threshold."""

import argparse
from datetime import date

import httpx


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:8001/api/v1")
    parser.add_argument("--dataset", default="retail-churn-demo")
    parser.add_argument("--as-of", default="2025-12-01", type=date.fromisoformat)
    parser.add_argument("--expect-demo", action="store_true")
    args = parser.parse_args()
    prefix = f"{args.base.rstrip('/')}/datasets/{args.dataset}/churn"
    with httpx.Client(timeout=15, trust_env=False) as client:
        r = client.get(prefix + "/model")
        r.raise_for_status()
        assert r.headers.get("cache-control") == "no-store"
        model = r.json()["model"]
        assert model is not None, "Activate a model first"
        mid = model["model_id"]
        assert len(mid) == 64
        print("[PASS] Active artifact and model provenance")
        for key in ("validation", "test"):
            m = model[key]
            assert m["tp"] + m["fp"] + m["tn"] + m["fn"] == m["n"]
            assert m["tp"] + m["fn"] == m["positives"]
            assert all(
                0 <= m[field] <= 1
                for field in ("auc", "average_precision", "brier", "f1")
            )
        print("[PASS] Evaluation reconciliation")
        params = {"as_of": str(args.as_of), "model_id": mid, "limit": 25}
        cursor = None
        previous_id = total = flagged = 0
        # Bounded live acceptance; never automatically scan an unlimited user dataset.
        for _ in range(40):
            request = params | ({"cursor": cursor} if cursor else {})
            r = client.get(prefix + "/predictions", params=request)
            r.raise_for_status()
            assert r.headers.get("cache-control") == "no-store"
            page = r.json()
            assert page["model_id"] == mid and page["dataset_slug"] == args.dataset
            assert (
                page["as_of"] == str(args.as_of)
                and page["horizon"] == model["plan"]["horizon"]
            )
            assert len(page["items"]) <= 25
            for item in page["items"]:
                key = int(item["customer_id"])
                assert key > previous_id
                previous_id = key
                assert 0 <= item["probability"] <= 1
                assert item["flagged"] == (item["probability"] >= model["threshold"])
                assert len(item["contributions"]) == 3
                total += 1
                flagged += int(item["flagged"])
            next_cursor = page["next_cursor"]
            if next_cursor is None:
                break
            assert next_cursor != cursor and page["items"]
            cursor = next_cursor
        else:
            raise AssertionError(
                "Verification is bounded to 1,000 customers. Use the demo."
            )
        print(f"[PASS] {total} predictions, {flagged} flags, stable cursor and version")
        assert (
            client.get(
                prefix + "/predictions", params=params | {"model_id": "0" * 64}
            ).status_code
            == 409
        )
        assert (
            client.get(
                prefix + "/predictions", params=params | {"limit": 101}
            ).status_code
            == 422
        )
        assert (
            client.get(
                prefix + "/predictions", params=params | {"cursor": "bad"}
            ).status_code
            == 400
        )
        print("[PASS] Model version, bounded page and cursor rejection")
        if args.expect_demo:
            assert args.dataset == "retail-churn-demo"
            assert model["plan"]["data_kind"] == "synthetic"
            assert (
                model["train_n"]
                == model["validation"]["n"]
                == model["test"]["n"]
                == 100
            )
            assert total == 100
            assert model["test"]["auc"] > 0.5
            assert model["test"]["brier"] < model["test"]["baseline_brier"]
            print("[PASS] Synthetic 100-customer demonstration")
        print("Phase 4 live verification passed.")


if __name__ == "__main__":
    main()
