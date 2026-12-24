"""Check the Phase 7 canonical API against the existing active demo models."""

import argparse

import httpx


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:8001/api/v1")
    args = parser.parse_args()
    with httpx.Client(timeout=30, trust_env=False) as client:
        base = args.base.rstrip("/")
        churn = base + "/datasets/retail-churn-demo"
        recommendation = base + "/datasets/retail-recommendation-demo"
        window = {"start": "2025-10-01", "end": "2025-12-01"}

        def read(url, params=None):
            response = client.get(url, params=params)
            response.raise_for_status()
            assert response.headers.get("cache-control") == "no-store"
            return response.json()

        def reject(url, params, status):
            r = client.get(url, params=params)
            assert r.status_code == status, (r.status_code, r.text)
            assert r.json()["error"]["request_id"]

        for kind in ("churn", "value"):
            model = read(churn + f"/{kind}/model")["model"]
            assert model is not None, f"Activate {kind} first"
            q = {"as_of": "2025-12-01", "model_id": model["model_id"]}
            batch = read(churn + f"/{kind}/predictions", q)
            first = batch["items"][0]
            path = churn + f"/customers/{first['customer_id']}/{kind}"
            actual = read(path, q)
            assert actual["prediction"] == first
            for key in ("model_id", "dataset_slug", "as_of", "horizon"):
                assert actual[key] == batch[key]
            if kind == "value":
                assert actual["currency"] == batch["currency"]
            reject(path, q | {"model_id": "0" * 64}, 409)
            reject(path, q | {"cursor": "unexpected"}, 422)
            print(f"[PASS] Direct {kind} prediction parity and version validation")

        cid = read(churn + "/customer-features", window)["items"][0]["customer_id"]
        assert read(churn + f"/customers/{cid}", window) == read(
            churn + f"/customer-segments/{cid}/profile", window
        )
        assert read(churn + "/analytics/revenue", window) == read(
            churn + "/analytics/summary", window
        )
        assert read(churn + "/analytics/products", window)["items"]
        print("[PASS] Customer profile and analytics compatibility")
        model = read(recommendation + "/recommendations/model")["model"]
        assert model is not None, "Activate recommendation model first"
        rec_cid = read(recommendation + "/customer-features", window)["items"][0][
            "customer_id"
        ]
        q = {"model_id": model["model_id"]}
        path = recommendation + f"/customers/{rec_cid}/recommendations"
        direct = read(path, q)
        assert direct.pop("customer_id") == rec_cid
        assert direct == read(
            recommendation + "/recommendations/rank", q | {"customer_id": rec_cid}
        )
        reject(recommendation + f"/customers/{cid}/recommendations", q, 404)
        reject(path, q | {"limit": 21}, 422)
        print("[PASS] Personalized recommendation parity and dataset isolation")
    print(
        "Phase 7 live API checks passed. Database recovery and UI verification are separate."
    )


if __name__ == "__main__":
    main()
