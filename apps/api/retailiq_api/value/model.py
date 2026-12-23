"""Fixed-horizon gross spending forecast. Not lifetime value or profit."""

import math
from statistics import fmean, pstdev
from typing import Literal

from pydantic import Field, FiniteFloat, model_validator

from ..ml.model import MAX_CUSTOMERS, Parameters, Strict, TrainingPlan, contributions, vector

# Explicit supported numeric domain, not silent clipping of historical labels.
MAX_AMOUNT = 1e15
REGULARIZATION = (0.01, 0.1, 1.0)


class Evaluation(Strict):
    n: int = Field(ge=20, le=MAX_CUSTOMERS)
    mae: FiniteFloat = Field(ge=0)
    rmse: FiniteFloat = Field(ge=0)
    mean_baseline_mae: FiniteFloat = Field(ge=0)
    rate_baseline_mae: FiniteFloat = Field(ge=0)
    actual_mean: FiniteFloat = Field(ge=0)
    predicted_mean: FiniteFloat = Field(ge=0)
    zero_outcomes: int = Field(ge=0)

    @model_validator(mode="after")
    def check(self):
        if self.zero_outcomes > self.n or self.rmse + 1e-9 * max(1, self.mae) < self.mae:
            raise ValueError("Invalid evaluation")
        return self


class Model(Strict):
    schema_version: Literal["value-ridge-v1"] = "value-ridge-v1"
    dataset_id: str = Field(pattern=r"^[1-9][0-9]{0,18}$")
    slug: str = Field(pattern=r"^[a-z0-9][a-z0-9_-]{0,79}$")
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    plan: TrainingPlan
    parameters: Parameters
    target_scale: FiniteFloat = Field(ge=1, le=MAX_AMOUNT)
    target_mean: FiniteFloat = Field(ge=0, le=MAX_AMOUNT)
    regularization: Literal[0.01, 0.1, 1.0]
    train_n: int = Field(ge=40, le=MAX_CUSTOMERS)
    validation: Evaluation
    test: Evaluation


def amount(value):
    result = float(value)
    if not math.isfinite(result) or not 0 <= result <= MAX_AMOUNT:
        raise ValueError("Gross spending exceeds supported numeric range")
    return result


def example(customer, future_gross, plan):
    return (
        vector(customer.rfm),
        amount(customer.metrics.gross_sales) * plan.horizon / plan.lookback,
        amount(future_gross),
    )


def check_rows(rows, minimum):
    if not minimum <= len(rows) <= MAX_CUSTOMERS:
        raise ValueError("Insufficient or excessive cohort")
    if any(
        len(x) != 3
        or not all(math.isfinite(v) for v in x)
        or not math.isfinite(rate)
        or rate < 0
        or not 0 <= y <= MAX_AMOUNT
        for x, rate, y in rows
    ):
        raise ValueError("Invalid examples")


def fit(rows, penalty):
    columns = tuple(zip(*(x for x, _, _ in rows), strict=True))
    means = tuple(fmean(c) for c in columns)
    scales = tuple(max(sd, 1e-12) if sd else 1.0 for sd in map(pstdev, columns))
    target_mean = fmean(y for _, _, y in rows)
    target_scale = max(1.0, target_mean, pstdev(y for _, _, y in rows))
    normalized = [
        (
            tuple((v - m) / s for v, m, s in zip(x, means, scales, strict=True)),
            (y - target_mean) / target_scale,
        )
        for x, _, y in rows
    ]
    # Precomputed covariance and cross-products; O(n) preparation, constant-size optimization.
    cov = [[fmean(x[i] * x[j] for x, _ in normalized) for j in range(3)] for i in range(3)]
    cross = [fmean(x[i] * y for x, y in normalized) for i in range(3)]
    weights = [0.0] * 3
    for _ in range(500):
        gradient = [
            sum(cov[i][j] * weights[j] for j in range(3)) + penalty * weights[i] - cross[i]
            for i in range(3)
        ]
        weights = [w - 0.15 * g for w, g in zip(weights, gradient, strict=True)]
    return (
        Parameters(means=means, scales=scales, weights=tuple(weights), intercept=0),
        target_mean,
        target_scale,
    )


def estimate(params, mean, scale, x):
    # Nonnegative forecast; do not pretend the value is exact currency accounting.
    return max(0.0, min(MAX_AMOUNT, mean + scale * sum(contributions(params, x))))


def evaluate(params, mean, scale, rows):
    values = [(estimate(params, mean, scale, x), rate, y) for x, rate, y in rows]
    return Evaluation(
        n=len(rows),
        mae=fmean(abs(p - y) for p, _, y in values),
        rmse=math.sqrt(fmean((p - y) ** 2 for p, _, y in values)),
        mean_baseline_mae=fmean(abs(mean - y) for _, _, y in values),
        rate_baseline_mae=fmean(abs(rate - y) for _, rate, y in values),
        actual_mean=fmean(y for _, _, y in values),
        predicted_mean=fmean(p for p, _, _ in values),
        zero_outcomes=sum(y == 0 for _, _, y in values),
    )


def train(slug, dataset_id, currency, plan, training, validation, test):
    for rows, minimum in ((training, 40), (validation, 20), (test, 20)):
        check_rows(rows, minimum)
    if len({y for _, _, y in training}) < 2:
        raise ValueError("Training requires varying future outcomes")
    candidates = []
    for penalty in REGULARIZATION:
        p, m, s = fit(training, penalty)
        candidates.append((evaluate(p, m, s, validation), penalty, p, m, s))
    val, penalty, p, m, s = min(candidates, key=lambda c: (c[0].mae, -c[1]))
    return Model(
        slug=slug,
        dataset_id=str(dataset_id),
        currency=currency,
        plan=plan,
        parameters=p,
        target_mean=m,
        target_scale=s,
        regularization=penalty,
        train_n=len(training),
        validation=val,
        test=evaluate(p, m, s, test),
    )
