
# ADR 0004: Core Technology Stack

## Status

Accepted

## Decision

Frontend:
- React
- TypeScript
- Vite
- Tailwind CSS
- shadcn/ui
- TanStack Query
- Apache ECharts

Backend:
- Python
- FastAPI
- Pydantic
- SQLAlchemy
- Alembic

Database:
- PostgreSQL

Machine Learning:
- NumPy
- Pandas
- Scikit-learn
- XGBoost
- SHAP

Engineering:
- Git
- Docker
- Pytest
- Vitest
- Playwright
- GitHub Actions

## Rationale

The selected technologies support typed
interfaces, modular application development,
relational data integrity, reproducible ML
experiments and automated verification.

## Trade-offs

Python favors development productivity and
ML integration but may require separate
workers for compute-intensive workloads.

Relational databases require careful schema
design and query optimization.

A custom frontend provides flexibility but
requires consistent design-system governance.

## Deferred Technologies

- Redis
- Celery
- Kafka
- Kubernetes
- Terraform
- MLflow
- OpenTelemetry

These technologies will be adopted in their
relevant phases when justified.

## Dependency Management

Exact package versions will be locked during
implementation after compatibility verification.
