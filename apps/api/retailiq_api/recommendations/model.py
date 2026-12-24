"""Basket co-occurrence and implicit item-item ranking; bounded offline computation."""

from collections import Counter, defaultdict
from datetime import date, timedelta
from itertools import combinations
from math import log2, sqrt
from statistics import fmean
from typing import Literal

from pydantic import Field, FiniteFloat, model_validator

from ..data.analytics_contracts import MAX_DATE, MIN_DATE
from ..ml.model import Strict

MAX_ROWS = 100_000
MAX_BASKETS = 20_000
MAX_ITEMS = 1_000
MAX_WIDTH = 50
MAX_PAIRS = 50_000
K = 5


class Plan(Strict):
    start: date
    cutoff: date
    observed_through: date
    data_kind: Literal["synthetic", "observed"]

    @model_validator(mode="after")
    def chronology(self):
        if not MIN_DATE <= self.start < self.cutoff < self.observed_through <= MAX_DATE:
            raise ValueError("Invalid time windows")
        if self.observed_through - self.start > timedelta(days=366):
            raise ValueError("Maximum history is one year")
        return self


class Item(Strict):
    id: int = Field(gt=0, le=2**63 - 1)
    count: int = Field(gt=0, le=MAX_BASKETS)


class Pair(Strict):
    a: int = Field(gt=0, le=2**63 - 1)
    b: int = Field(gt=0, le=2**63 - 1)
    count: int = Field(gt=0, le=MAX_BASKETS)


class Metrics(Strict):
    hit_rate: FiniteFloat = Field(ge=0, le=1)
    recall: FiniteFloat = Field(ge=0, le=1)
    precision: FiniteFloat = Field(ge=0, le=1)
    ndcg: FiniteFloat = Field(ge=0, le=1)


class Evaluation(Strict):
    customers: int = Field(gt=0, le=MAX_BASKETS)
    cold_start: int = Field(ge=0, le=MAX_BASKETS)
    ranking: Metrics
    popularity: Metrics

    @model_validator(mode="after")
    def counts(self):
        if self.cold_start > self.customers:
            raise ValueError("Invalid cohort")
        return self


class Model(Strict):
    schema_version: Literal[1] = 1
    slug: str = Field(pattern=r"^[a-z0-9][a-z0-9_-]{0,79}$")
    dataset_id: str = Field(pattern=r"^[1-9][0-9]{0,18}$")
    plan: Plan
    baskets: int = Field(gt=0, le=MAX_BASKETS)
    items: list[Item] = Field(min_length=2, max_length=MAX_ITEMS)
    pairs: list[Pair] = Field(max_length=MAX_PAIRS)
    test: Evaluation

    @model_validator(mode="after")
    def consistency(self):
        counts = {i.id: i.count for i in self.items}
        if len(counts) != len(self.items) or any(n > self.baskets for n in counts.values()):
            raise ValueError("Invalid item counts")
        seen = set()
        for p in self.pairs:
            key = (p.a, p.b)
            if (
                p.a >= p.b
                or key in seen
                or not 0 < p.count <= min(counts.get(p.a, 0), counts.get(p.b, 0))
            ):
                raise ValueError("Invalid pair counts")
            if p.count < counts[p.a] + counts[p.b] - self.baskets:
                raise ValueError("Inconsistent pair counts")
            seen.add(key)
        return self


def aggregate(rows):
    """Rows are unique (order, customer, item); anonymous rows contribute globally."""
    if len(rows) > MAX_ROWS:
        raise ValueError("Row budget exceeded; no silent sampling")
    baskets = defaultdict(set)
    histories = defaultdict(set)
    for order, customer, item in rows:
        baskets[order].add(item)
        if customer is not None:
            histories[customer].add(item)
    if len(baskets) > MAX_BASKETS or any(len(b) > MAX_WIDTH for b in baskets.values()):
        raise ValueError("Basket budget exceeded")
    return baskets, histories


def counts_for(baskets):
    counts = Counter()
    pairs = Counter()
    for items in baskets.values():
        counts.update(items)
        if len(counts) > MAX_ITEMS:
            raise ValueError("Catalog budget exceeded")
        pairs.update(combinations(sorted(items), 2))
        if len(pairs) > MAX_PAIRS:
            raise ValueError("Pair budget exceeded")
    return counts, pairs


class Ranker:
    def __init__(self, counts, pairs, baskets):
        self.counts = counts
        self.baskets = baskets
        self.neighbors = defaultdict(dict)
        for (a, b), n in pairs.items():
            self.neighbors[a][b] = n
            self.neighbors[b][a] = n
        self.popular = sorted(counts, key=lambda i: (-counts[i], i))

    @classmethod
    def from_model(cls, model):
        return cls(
            {i.id: i.count for i in model.items},
            {(p.a, p.b): p.count for p in model.pairs},
            model.baskets,
        )

    def rank(self, history, limit=K, popularity_only=False):
        scores = {}
        if not popularity_only:
            for source in sorted(history):
                for target, n in self.neighbors.get(source, {}).items():
                    if target not in history:
                        score = n / sqrt(self.counts[source] * self.counts[target])
                        if score > scores.get(target, (0, 0))[0]:
                            scores[target] = (score, source)
        ordered = sorted(scores, key=lambda i: (-scores[i][0], -self.counts[i], i))
        ordered.extend(i for i in self.popular if i not in history and i not in scores)
        return [(i, *scores.get(i, (0.0, None))) for i in ordered[:limit]]

    def affinity(self, source, target):
        n = self.neighbors[source][target]
        return dict(
            cooccurrences=n,
            support=n / self.baskets,
            confidence=n / self.counts[source],
            lift=(n * self.baskets) / (self.counts[source] * self.counts[target]),
        )


def score(ranked, truth):
    hits = [int(i in truth) for i in ranked]
    n = sum(hits)
    ideal = sum(1 / log2(i + 2) for i in range(min(K, len(truth))))
    return (
        float(n > 0),
        n / len(truth),
        n / K,
        sum(h / log2(i + 2) for i, h in enumerate(hits)) / ideal,
    )


def evaluate(ranker, history, future):
    ranked, popular = [], []
    cold = 0
    for customer, items in sorted(future.items()):
        context = history.get(customer, set())
        truth = items - context
        if not truth:
            continue
        cold += not bool(context)
        ranked.append(score([r[0] for r in ranker.rank(context)], truth))
        popular.append(score([r[0] for r in ranker.rank(context, popularity_only=True)], truth))
    if not ranked:
        raise ValueError("No held-out novel product outcomes")

    def mean(rows):
        return Metrics(
            **dict(zip(("hit_rate", "recall", "precision", "ndcg"), map(fmean, zip(*rows))))
        )

    return Evaluation(
        customers=len(ranked), cold_start=cold, ranking=mean(ranked), popularity=mean(popular)
    )


def fit(slug, dataset_id, plan, train_rows, test_rows):
    train, history = aggregate(train_rows)
    _, future = aggregate(test_rows)
    counts, pairs = counts_for(train)
    if len(counts) < 2:
        raise ValueError("Need at least two products")
    ranker = Ranker(counts, pairs, len(train))
    return Model(
        slug=slug,
        dataset_id=str(dataset_id),
        plan=plan,
        baskets=len(train),
        items=[Item(id=i, count=n) for i, n in sorted(counts.items())],
        pairs=[Pair(a=a, b=b, count=n) for (a, b), n in sorted(pairs.items())],
        test=evaluate(ranker, history, future),
    )
