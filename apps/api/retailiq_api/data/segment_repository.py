"""Full-cohort PostgreSQL ranking; pagination and filters are applied afterward."""

from sqlalchemy import Integer, Numeric, and_, case, cast, func, select
from sqlalchemy.orm import Session

from .customer_contracts import CustomerFeatureQuery
from .customer_repository import cohort_feature_statement
from .read_cursor import Position
from .segment_contracts import Segment, SegmentPageQuery


def midrank_score(value, *, descending=False):
    # All three expressions operate on the same unfiltered, eligible cohort.
    # Numeric casts precede multiplication to prevent bigint overflow; div is
    # exact integer quotient, avoiding rounded 0.2/0.4/0.6/0.8 boundaries.
    rank = cast(func.rank().over(order_by=value.desc() if descending else value.asc()), Numeric)
    ties = cast(func.count().over(partition_by=value), Numeric)
    size = cast(func.count().over(), Numeric)
    return cast(func.div(5 * (2 * rank - 2 + ties), 2 * size), Integer) + 1


def segment_expression(r, f, m):
    # First matching rule wins. The final two branches cover all R=3 cases.
    return case(
        (and_(r >= 4, f >= 4, m >= 4), Segment.CHAMPIONS.value),
        (and_(r >= 4, f >= 4), Segment.RECENT_REPEAT.value),
        (r >= 4, Segment.RECENT_BUYERS.value),
        (and_(r <= 2, m >= 4), Segment.LESS_RECENT_HIGH_VALUE.value),
        (and_(r <= 2, f >= 4), Segment.LESS_RECENT_REPEAT.value),
        (r <= 2, Segment.LESS_RECENT_BUYERS.value),
        (f >= 4, Segment.MID_RECENCY_REPEAT.value),
        else_=Segment.MID_RECENCY.value,
    )


def scored_cohort(dataset_id: int, query: CustomerFeatureQuery):
    facts = cohort_feature_statement(dataset_id, query).subquery("customer_facts")
    # Later last sale date means lower recency at the same cutoff; ascending
    # last-sale date therefore ranks worst to best without date arithmetic.
    scores = select(
        facts,
        midrank_score(facts.c.last_sale_date).label("recency_score"),
        midrank_score(facts.c.sale_orders).label("frequency_score"),
        midrank_score(facts.c.net_revenue).label("monetary_score"),
        func.count().over().label("cohort_size"),
    ).subquery("rfm_scores")
    c = scores.c
    return select(
        scores,
        segment_expression(c.recency_score, c.frequency_score, c.monetary_score).label("segment"),
    ).cte("scored_cohort")


def page(session: Session, dataset_id: int, query: SegmentPageQuery, after: Position | None):
    cohort = scored_cohort(dataset_id, query)
    statement = select(cohort)
    if query.segment is not None:
        statement = statement.where(cohort.c.segment == query.segment.value)
    if after is not None:
        statement = statement.where(cohort.c.customer_id > after.id)
    statement = statement.order_by(cohort.c.customer_id).limit(query.limit + 1)
    return session.execute(statement).mappings().all()


def detail(session: Session, dataset_id: int, customer_id: int, query: CustomerFeatureQuery):
    cohort = scored_cohort(dataset_id, query)
    return (
        session.execute(select(cohort).where(cohort.c.customer_id == customer_id))
        .mappings()
        .one_or_none()
    )


def summary(session: Session, dataset_id: int, query: CustomerFeatureQuery):
    cohort = scored_cohort(dataset_id, query)
    c = cohort.c
    # Window totals operate on grouped buckets, not individual customers.
    # PostgreSQL maintains exact numeric sums, including negative revenue.
    statement = select(
        c.segment,
        func.count().label("customer_count"),
        func.sum(c.sale_orders).label("sale_orders"),
        func.sum(c.net_revenue).label("net_revenue"),
        func.sum(func.count()).over().label("cohort_size"),
        func.sum(func.sum(c.sale_orders)).over().label("total_sale_orders"),
        func.sum(func.sum(c.net_revenue)).over().label("total_net_revenue"),
    ).group_by(c.segment)
    return session.execute(statement).mappings().all()
