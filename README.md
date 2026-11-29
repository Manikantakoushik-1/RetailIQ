
# RetailIQ

### Enterprise Customer Intelligence Platform

RetailIQ is an end-to-end customer intelligence
platform designed to transform e-commerce data
into actionable business decisions.

## Project Status

Under active development.

Current phase: Project Foundation

## Problem Statement

E-commerce organizations collect large volumes
of transaction data but often struggle to identify
valuable customers, predict customer inactivity
and personalize product recommendations.

RetailIQ combines data engineering, analytics,
machine learning and software engineering to
address these challenges.

## Planned Capabilities

- Multi-tenant organization management
- Transaction ingestion and validation
- Executive analytics dashboards
- Customer 360 profiles
- Customer segmentation
- Explainable churn prediction
- Customer lifetime value forecasting
- Hybrid product recommendations
- Retention campaign intelligence
- Model monitoring and version management

## Architecture

RetailIQ follows a monorepo-based modular
monolith architecture with a planned independent
background processing layer.

See the [High-Level Design](docs/architecture/HLD.md).

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React, TypeScript, Vite |
| Design System | Tailwind CSS, shadcn/ui |
| Backend | Python, FastAPI |
| Database | PostgreSQL |
| ML | Scikit-learn, XGBoost |
| Testing | Pytest, Vitest, Playwright |
| Infrastructure | Docker |
| CI/CD | GitHub Actions |

## Repository Structure

- apps/ — Deployable applications
- ml/ — Machine learning pipelines
- packages/ — Shared contracts and components
- infrastructure/ — Deployment configuration
- docs/ — Architecture and engineering standards
- tests/ — System-wide verification
- scripts/ — Development utilities
- notebooks/ — Research and experimentation
- data/ — Local datasets

## Dataset

Online Retail II

Source: UCI Machine Learning Repository

Chen, D. (2012). Online Retail II [Dataset].
https://doi.org/10.24432/C5CG6D

Synthetic datasets will be used separately
for scalability testing.

## Architecture Decisions

- [ADR 0001: Monorepo](docs/adr/0001-monorepo.md)
- [ADR 0002: Modular Monolith](docs/adr/0002-modular-monolith.md)
- [ADR 0003: Multi-Tenancy](docs/adr/0003-multi-tenancy.md)
- [ADR 0004: Technology Stack](docs/adr/0004-technology-stack.md)

## Engineering Documentation

- [Engineering Standards](docs/engineering/standards.md)
- [Scalability Strategy](docs/engineering/scalability.md)
- [Backend Foundation](docs/engineering/backend-foundation.md)
- [Frontend Foundation](docs/engineering/frontend-foundation.md)
- [Visual Identity and Design System](docs/engineering/visual-identity.md)
- [Reusable Component Library](docs/engineering/component-library.md)
- [Advanced Application Shell](docs/engineering/application-shell.md)

## Development Status

- [x] Development environment verification
- [x] Repository foundation verification
- [x] Backend foundation
- [x] Frontend foundation
- [ ] Design system
- [ ] Data ingestion
- [ ] Analytics engine
- [ ] Customer intelligence
- [ ] Machine learning pipelines
- [ ] Scalability testing
- [ ] Cloud deployment

## Limitations

RetailIQ is currently a development project.

Production availability, scalability and model
performance claims will be reported only
after appropriate validation.

## Engineering Quality

- Backend tests: 22 passed
- Frontend core tests: 12 passed
- React integration tests: 6 passed
- Backend statement coverage: 87.13%
- Frontend statement coverage: 93.24%
- Frontend branch coverage: 77.17%
- Local quality checks: 11/11 passed
- Production build: Successful