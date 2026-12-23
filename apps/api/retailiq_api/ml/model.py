"""Deterministic, bounded L2 logistic regression; no executable serialization."""

import math
from datetime import date, timedelta
from statistics import fmean, pstdev
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, model_validator

from ..data.analytics_contracts import MAX_DATE, MIN_DATE

MAX_CUSTOMERS = 20_000
FEATURES = ("recency_days", "log_frequency", "signed_log_monetary")


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class TrainingPlan(Strict):
    train: date
    validation: date
    test: date
    observed_through: date
    lookback: int = Field(default=60, ge=30, le=180)
    horizon: int = Field(default=30, ge=7, le=90)
    data_kind: Literal["synthetic", "observed"]

    @model_validator(mode="after")
    def chronological(self):
        d, h = timedelta(days=self.lookback), timedelta(days=self.horizon)
        if not MIN_DATE + d <= self.train < self.validation < self.test <= MAX_DATE - h:
            raise ValueError("Invalid chronological cutoffs")
        if self.train + h > self.validation - d or self.validation + h > self.test - d:
            raise ValueError("Feature and label windows across splits must not overlap")
        if not self.test + h <= self.observed_through <= MAX_DATE:
            raise ValueError("Observation coverage must include the full test label horizon")
        return self


Vector = tuple[FiniteFloat, FiniteFloat, FiniteFloat]


class Parameters(Strict):
    means: Vector
    scales: Vector
    weights: Vector
    intercept: FiniteFloat

    @model_validator(mode="after")
    def bounded(self):
        if any(v < 1e-12 for v in self.scales) or any(
            abs(v) > 1e6 for v in (*self.means, *self.scales, *self.weights, self.intercept)
        ):
            raise ValueError("Invalid coefficients")
        return self


class Evaluation(Strict):
    n: int = Field(ge=20, le=MAX_CUSTOMERS)
    positives: int = Field(ge=1)
    auc: float = Field(ge=0, le=1)
    average_precision: float = Field(ge=0, le=1)
    f1: float = Field(ge=0, le=1)
    brier: float = Field(ge=0, le=1)
    baseline_brier: float = Field(ge=0, le=1)
    tp: int = Field(ge=0)
    fp: int = Field(ge=0)
    tn: int = Field(ge=0)
    fn: int = Field(ge=0)

    @model_validator(mode="after")
    def reconcile(self):
        if self.tp + self.fp + self.tn + self.fn != self.n or self.tp + self.fn != self.positives:
            raise ValueError("Invalid confusion matrix")
        if min(self.positives, self.n - self.positives) < 2:
            raise ValueError("Both classes required")
        return self


class Model(Strict):
    schema_version: Literal["churn-logistic-v1"] = "churn-logistic-v1"
    dataset_id: str = Field(pattern=r"^[1-9][0-9]{0,18}$")
    slug: str = Field(pattern=r"^[a-z0-9][a-z0-9_-]{0,79}$")
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    plan: TrainingPlan
    parameters: Parameters
    train_n: int = Field(ge=40, le=MAX_CUSTOMERS)
    prevalence: float = Field(gt=0, lt=1)
    threshold: float = Field(ge=0.2, le=0.8)
    validation: Evaluation
    test: Evaluation


def vector(rfm):
    amount = float(rfm.monetary)
    return (
        float(rfm.recency_days),
        math.log1p(rfm.frequency),
        math.copysign(math.log1p(abs(amount)), amount),
    )


def sigmoid(x):
    if x >= 0:
        return 1 / (1 + math.exp(-x))
    e = math.exp(x)
    return e / (1 + e)


def contributions(params, x):
    return tuple(
        w * ((v - m) / s)
        for v, m, s, w in zip(x, params.means, params.scales, params.weights, strict=True)
    )


def probability(params, x):
    return sigmoid(params.intercept + sum(contributions(params, x)))


def validate_examples(rows, minimum, minority):
    if not minimum <= len(rows) <= MAX_CUSTOMERS:
        raise ValueError("Insufficient or excessive eligible cohort size")
    if any(y not in (0, 1) or len(x) != 3 or not all(math.isfinite(v) for v in x) for x, y in rows):
        raise ValueError("Invalid examples")
    positives = sum(y for _, y in rows)
    if min(positives, len(rows) - positives) < minority:
        raise ValueError("Both outcome classes need sufficient examples")


def fit(rows):
    validate_examples(rows, 40, 5)
    columns = tuple(zip(*(x for x, _ in rows), strict=True))
    means = tuple(fmean(c) for c in columns)
    scales = tuple(max(sd, 1e-12) if sd else 1.0 for sd in map(pstdev, columns))
    normalized = [
        (tuple((v - m) / s for v, m, s in zip(x, means, scales, strict=True)), y) for x, y in rows
    ]
    weights = [0.0] * 3
    prevalence = fmean(y for _, y in rows)
    intercept = math.log(prevalence / (1 - prevalence))
    # Batch gradient descent on mean log loss + 0.01/2 * ||w||²; standardized features.
    for _ in range(300):
        gradient = [0.0] * 3
        bias = 0.0
        for x, y in normalized:
            error = sigmoid(intercept + sum(w * v for w, v in zip(weights, x, strict=True))) - y
            bias += error
            for j in range(3):
                gradient[j] += error * x[j]
        intercept -= 0.2 * bias / len(rows)
        for j in range(3):
            weights[j] -= 0.2 * (gradient[j] / len(rows) + 0.01 * weights[j])
    return Parameters(means=means, scales=scales, weights=tuple(weights), intercept=intercept)


def auc(scores):
    # Mann–Whitney rank statistic with average ranks for tied probabilities.
    ordered = sorted(scores)
    positives = sum(y for _, y in ordered)
    rank_sum = 0.0
    i = 0
    while i < len(ordered):
        j = i + 1
        while j < len(ordered) and ordered[j][0] == ordered[i][0]:
            j += 1
        rank_sum += (i + 1 + j) / 2 * sum(y for _, y in ordered[i:j])
        i = j
    return (rank_sum - positives * (positives + 1) / 2) / (positives * (len(ordered) - positives))


def average_precision(scores):
    """Stepwise precision–recall area; tie groups consumed together."""
    ordered = sorted(scores, reverse=True)
    positives = sum(y for _, y in ordered)
    i = found = 0
    terms = []
    while i < len(ordered):
        j = i + 1
        while j < len(ordered) and ordered[j][0] == ordered[i][0]:
            j += 1
        group = sum(y for _, y in ordered[i:j])
        found += group
        terms.append((group / positives) * (found / j))
        i = j
    return min(1.0, math.fsum(terms))


def evaluate(scores, threshold, prevalence):
    tp = sum(p >= threshold and y == 1 for p, y in scores)
    fp = sum(p >= threshold and y == 0 for p, y in scores)
    fn = sum(p < threshold and y == 1 for p, y in scores)
    tn = len(scores) - tp - fp - fn
    return Evaluation(
        n=len(scores),
        positives=tp + fn,
        auc=auc(scores),
        average_precision=average_precision(scores),
        f1=2 * tp / (2 * tp + fp + fn) if 2 * tp + fp + fn else 0,
        brier=fmean((p - y) ** 2 for p, y in scores),
        baseline_brier=fmean((prevalence - y) ** 2 for _, y in scores),
        tp=tp,
        fp=fp,
        tn=tn,
        fn=fn,
    )


def train(slug, dataset_id, currency, plan, train_rows, validation_rows, test_rows):
    validate_examples(validation_rows, 20, 2)
    validate_examples(test_rows, 20, 2)
    params = fit(train_rows)
    prevalence = fmean(y for _, y in train_rows)
    validation = [(probability(params, x), y) for x, y in validation_rows]
    # Threshold is selected from validation only. Test outcomes never fit parameters/threshold.
    candidates = [(evaluate(validation, i / 10, prevalence), i / 10) for i in range(2, 9)]
    val, threshold = max(candidates, key=lambda item: (item[0].f1, item[1]))
    test = evaluate([(probability(params, x), y) for x, y in test_rows], threshold, prevalence)
    return Model(
        slug=slug,
        dataset_id=str(dataset_id),
        currency=currency,
        plan=plan,
        parameters=params,
        train_n=len(train_rows),
        prevalence=prevalence,
        threshold=threshold,
        validation=val,
        test=test,
    )
