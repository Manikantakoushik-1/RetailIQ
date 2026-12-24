from datetime import date

import pytest

from retailiq_api.recommendations import registry
from retailiq_api.recommendations.model import Plan, Ranker, aggregate, counts_for, fit, score


@pytest.fixture
def plan():
    return Plan(
        start=date(2025, 1, 1),
        cutoff=date(2025, 2, 1),
        observed_through=date(2025, 3, 1),
        data_kind="synthetic",
    )


@pytest.fixture
def model(plan):
    return fit(
        "demo",
        1,
        plan,
        [(1, 1, 1), (1, 1, 2), (1, 1, 2), (2, None, 2), (2, None, 3), (3, 2, 1)],
        [(4, 2, 2), (5, 3, 3)],
    )


def test_distinct_baskets_and_anonymous():
    baskets, histories = aggregate([(1, 4, 3), (1, 4, 3), (1, 4, 2), (2, None, 2), (2, None, 3)])
    c, p = counts_for(baskets)
    assert c == {2: 2, 3: 2}
    assert p == {(2, 3): 2}
    assert histories == {4: {2, 3}}


def test_ranking_and_evidence(model):
    r = Ranker.from_model(model)
    assert r.rank({1}) == [(2, pytest.approx(0.5), 1), (3, 0, None)]
    assert r.affinity(1, 2) == pytest.approx(
        dict(cooccurrences=1, support=1 / 3, confidence=0.5, lift=0.75)
    )
    assert r.rank(set()) == [(1, 0, None), (2, 0, None), (3, 0, None)]
    assert r.rank({1, 2, 3}) == []
    assert r.rank({999}) == r.rank(set())


def test_evaluation_known_value(model):
    assert model.test.customers == 2
    assert model.test.cold_start == 1
    assert model.test.ranking.hit_rate == 1
    assert model.test.ranking.precision == pytest.approx(0.2)
    assert score([1, 2], {2}) == pytest.approx((1, 1, 0.2, 1 / 1.584962500721156))


def test_future_not_in_training(model):
    assert {i.id for i in model.items} == {1, 2, 3}
    assert model.baskets == 3


def test_invalid_windows(plan):
    with pytest.raises(ValueError):
        Plan(**(plan.model_dump() | {"cutoff": plan.start}))


def test_wide_basket_rejected():
    with pytest.raises(ValueError, match="Basket budget"):
        aggregate([(1, 1, i) for i in range(51)])


def test_catalog_budget():
    with pytest.raises(ValueError, match="Catalog budget"):
        counts_for({i: {i} for i in range(1001)})


def test_no_novel_outcome(plan):
    with pytest.raises(ValueError, match="No held-out"):
        fit("demo", 1, plan, [(1, 1, 1), (1, 1, 2)], [(2, 1, 2)])


def test_registry_version_and_tamper(tmp_path, model):
    mid = registry.publish(model, root=tmp_path)
    assert registry.load("demo", tmp_path) is None
    assert registry.publish(model, root=tmp_path, activate=True) == mid
    assert registry.load("demo", tmp_path) == (mid, model)
    path = tmp_path / "demo" / "active.json"
    path.write_bytes(path.read_bytes() + b" ")
    with pytest.raises(registry.ArtifactError):
        registry.load("demo", tmp_path)


def test_registry_invalid_slug(tmp_path):
    with pytest.raises(registry.ArtifactError):
        registry.load("../demo", tmp_path)


def test_pair_consistency(model):
    raw = model.model_dump()
    raw["pairs"][0]["count"] = 100
    with pytest.raises(ValueError):
        type(model).model_validate(raw)


def test_unseen_test_items_are_misses(plan):
    m = fit("demo", 1, plan, [(1, 1, 1), (1, 1, 2)], [(2, 1, 999)])
    assert m.test.ranking.hit_rate == 0
    assert m.test.ranking.recall == 0
