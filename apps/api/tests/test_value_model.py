import pytest

from retailiq_api.ml.workflow import DEMO_PLAN
from retailiq_api.value.model import amount, estimate, train
from retailiq_api.value.registry import ArtifactError, load, publish


def rows(n=100):
    return [((float(i % 10), float(i % 3), 2.0), 15.0, float(i % 10) * 10) for i in range(n)]


def model(test=None):
    return train(
        "value-example", 1, "GBP", DEMO_PLAN, rows(), rows(), rows() if test is None else test
    )


def test_training_and_evaluation():
    m = model()
    assert m == model()
    assert m.test.mae < m.test.mean_baseline_mae
    assert m.test.rmse >= m.test.mae
    assert estimate(m.parameters, m.target_mean, m.target_scale, (9, 1, 2)) > estimate(
        m.parameters, m.target_mean, m.target_scale, (0, 1, 2)
    )
    assert m.parameters.scales[2] == 1


def test_test_set_not_used_for_selection():
    a = model()
    b = model([(x, r, y * 2) for x, r, y in rows()])
    assert a.parameters == b.parameters
    assert a.regularization == b.regularization
    assert a.validation == b.validation
    assert a.test != b.test


@pytest.mark.parametrize("bad", [[], rows(39), [((1, 2, 3), 0, 0)] * 50, [((1, 2, 3), 0, -1)] * 50])
def test_invalid_examples(bad):
    with pytest.raises(ValueError):
        train("value-example", 1, "GBP", DEMO_PLAN, bad, rows(), rows())


@pytest.mark.parametrize("bad", [-1, float("nan"), float("inf"), 1e16])
def test_amount_domain(bad):
    with pytest.raises(ValueError):
        amount(bad)


def test_registry(tmp_path):
    m = model()
    assert load(m.slug, tmp_path) is None
    mid = publish(m, root=tmp_path)
    assert load(m.slug, tmp_path) is None
    assert publish(m, root=tmp_path, activate=True) == mid
    assert load(m.slug, tmp_path) == (mid, m)
    path = tmp_path / m.slug / "active.json"
    good = path.read_bytes()
    for payload in (
        b"{}",
        "x".encode() * 65537,
        good + b" ",
        good.replace(mid.encode(), b"a" * 64),
    ):
        path.write_bytes(payload)
        with pytest.raises(ArtifactError):
            load(m.slug, tmp_path)
    with pytest.raises(ArtifactError):
        load("../bad", tmp_path)
