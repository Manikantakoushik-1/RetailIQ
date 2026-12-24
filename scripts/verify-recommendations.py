"""Verify live version-pinned recommendations and error semantics."""

import argparse
import math

import httpx


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--base", default="http://127.0.0.1:8001/api/v1")
    p.add_argument("--dataset", default="retail-recommendation-demo")
    p.add_argument("--expect-demo", action="store_true")
    a = p.parse_args()
    dataset = f"{a.base.rstrip('/')}/datasets/{a.dataset}"
    prefix = dataset + "/recommendations"
    with httpx.Client(timeout=30, trust_env=False) as client:

        def read(path, params=None):
            r = client.get(path, params=params)
            r.raise_for_status()
            assert r.headers["cache-control"] == "no-store"
            return r.json()

        model = read(prefix + "/model")["model"]
        assert model is not None, "Train and activate a recommendation model first"
        assert (
            model["plan"]["start"]
            < model["plan"]["cutoff"]
            < model["plan"]["observed_through"]
        )
        t = model["test"]
        assert 0 <= t["cold_start"] <= t["customers"]
        assert all(
            0 <= value <= 1
            for name in ("ranking", "popularity")
            for value in t[name].values()
        )
        if a.expect_demo:
            assert model["plan"]["data_kind"] == "synthetic"
            assert (
                model["baskets"],
                model["products"],
                t["customers"],
                t["cold_start"],
            ) == (135, 15, 123, 3)
            assert t["ranking"]["ndcg"] > t["popularity"]["ndcg"]
        print("[PASS] Model provenance, counts and held-out ranking metrics")
        q = {"model_id": model["model_id"], "limit": 5}

        def rank(params):
            page = read(prefix + "/rank", q | params)
            assert (
                page["model_id"] == q["model_id"] and page["dataset_slug"] == a.dataset
            )
            assert page["as_of"] == model["plan"]["observed_through"]
            items = page["items"]
            assert len(items) <= 5 and len({i["product_id"] for i in items}) == len(
                items
            )
            for i in items:
                assert 0 <= i["support"] <= 1 and 0 <= i["score"] <= 1
                aff = i["affinity"]
                if aff:
                    assert aff["source_id"] != i["product_id"]
                    assert (
                        0 < aff["confidence"] <= 1
                        and 0 < aff["support"] <= i["support"]
                    )
                    assert (
                        aff["cooccurrences"] > 0
                        and math.isfinite(aff["lift"])
                        and aff["lift"] > 0
                    )
                    assert math.isclose(
                        aff["support"], aff["cooccurrences"] / model["baskets"]
                    )
                else:
                    assert i["score"] == 0
            return page

        popular = rank({})
        assert popular["mode"] == "popular"
        assert popular == rank({})
        assert popular["items"]
        seed = popular["items"][0]["product_id"]
        related = rank({"product_id": seed})
        assert related["mode"] == "product"
        assert all(i["product_id"] != seed for i in related["items"])
        assert all(
            not i["affinity"] or i["affinity"]["source_id"] == seed
            for i in related["items"]
        )
        if a.expect_demo:
            assert any(i["affinity"] for i in related["items"])
        print(
            "[PASS] Deterministic popularity, product affinity and support reconciliation"
        )
        customers = read(
            dataset + "/customer-features",
            {
                "start": model["plan"]["start"],
                "end": model["plan"]["observed_through"],
                "limit": 1,
            },
        )["items"]
        if customers:
            personalized = rank({"customer_id": customers[0]["customer_id"]})
            assert personalized["mode"] in ("personalized", "cold_start")
            print("[PASS] Dataset-scoped personalized recommendations")
        elif a.expect_demo:
            raise AssertionError("Expected demo customers")
        for params, status in [
            (q | {"model_id": "0" * 64}, 409),
            (q | {"limit": 21}, 422),
            (q | {"product_id": seed, "customer_id": "1"}, 422),
            (q | {"customer_id": str(2**63 - 1)}, 404),
        ]:
            r = client.get(prefix + "/rank", params=params)
            assert r.status_code == status, (r.status_code, r.text)
            assert r.json()["error"]["request_id"]
        print("[PASS] Version mismatch, validation, unknown customer and request IDs")
    print(
        "Phase 6 live checks passed. Database recovery and visual verification are separate."
    )


if __name__ == "__main__":
    main()
