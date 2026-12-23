from datetime import date

import pytest

from retailiq_api.ml.model import auc, average_precision, contributions, fit, probability, train
from retailiq_api.ml.registry import ArtifactError, identifier, load, publish
from retailiq_api.ml.workflow import DEMO_PLAN, demo_csv


def examples(n=100):
    return [((float(i % 10), float(i % 3), 2.0), int(i % 10 > 4)) for i in range(n)]


@pytest.fixture
def model():
    rows = examples()
    return train("example", 1, "GBP", DEMO_PLAN, rows, rows, rows)


def test_deterministic_fit(model):
    assert fit(examples()) == model.parameters
    assert probability(model.parameters, (9, 1, 2)) > probability(model.parameters, (0, 1, 2))
    assert model.parameters.scales[2] == 1
    assert model.test.auc > 0.95
    assert model.test.brier < model.test.baseline_brier
    assert sum(contributions(model.parameters, model.parameters.means)) == 0


def test_test_labels_cannot_change_fitting_or_threshold(model):
    rows = examples()
    other = train("example", 1, "GBP", DEMO_PLAN, rows, rows, [(x, 1 - y) for x, y in rows])
    assert model.parameters == other.parameters
    assert model.threshold == other.threshold
    assert model.validation == other.validation
    assert model.test != other.test


@pytest.mark.parametrize(
    "data", [[], examples(39), [((1, 2, 3), 1)] * 50, [((float("inf"), 2, 3), 0)] * 50]
)
def test_invalid_training(data):
    with pytest.raises(ValueError):
        fit(data)


@pytest.mark.parametrize(
    "changes",
    [
        {"validation": date(2025, 3, 5)},
        {"test": date(2025, 6, 2)},
        {"observed_through": date(2025, 9, 15)},
        {"train": date(1899, 1, 1)},
        {"lookback": 0},
        {"horizon": 120},
    ],
)
def test_temporal_plan(changes):
    with pytest.raises(ValueError):
        type(DEMO_PLAN).model_validate(DEMO_PLAN.model_dump() | changes)


@pytest.mark.parametrize(
    "scores,result",
    [([(0.5, 0), (0.5, 1)], 0.5), ([(0.9, 0), (0.1, 1)], 0), ([(0.1, 0), (0.9, 1)], 1)],
)
def test_auc_ties(scores, result):
    assert auc(scores) == result


def test_registry(tmp_path, model):
    assert load("example", tmp_path) is None
    mid = publish(model, root=tmp_path)
    assert mid == identifier(model)
    assert load("example", tmp_path) is None
    assert (tmp_path / "example" / "versions" / f"{mid}.json").is_file()
    assert publish(model, root=tmp_path, activate=True) == mid
    assert load("example", tmp_path) == (mid, model)
    path = tmp_path / "example" / "active.json"
    content = path.read_bytes()
    for bad in (
        b"not json",
        b"[]",
        b"x" * 65537,
        content.replace(mid.encode(), b"0" * 64),
        content + b" ",
    ):
        path.write_bytes(bad)
        with pytest.raises(ArtifactError):
            load("example", tmp_path)
    with pytest.raises(ArtifactError):
        load("../example", tmp_path)


def test_demo_csv_repeatable():
    assert demo_csv() == demo_csv()
    assert b"synthetic-000" in demo_csv()


@pytest.mark.parametrize(
    "scores,result",
    [([(0.5, 0), (0.5, 1)], 0.5), ([(0.9, 0), (0.1, 1)], 0.5), ([(0.1, 0), (0.9, 1)], 1)],
)
def test_average_precision(scores, result):
    assert average_precision(scores) == result
