
# ADR 0003: Organization-Based Multi-Tenancy

## Status

Accepted

## Context

RetailIQ is intended to support multiple
e-commerce organizations.

Each organization must be prevented from
accessing another organization's business data.

## Decision

Use a shared PostgreSQL database and shared
schema with organization-scoped business data.

Every tenant-owned entity must have an
explicit organization ownership relationship.

Authorization must verify organization
membership before permitting access.

Tenant-aware foreign keys and unique
constraints will be used where appropriate.

PostgreSQL Row-Level Security will be
evaluated as an additional isolation layer.

## Alternatives

- Database per organization
- Schema per organization
- Single-tenant deployment

## Benefits

- Lower infrastructure overhead
- Centralized database administration
- Efficient onboarding of organizations

## Risks

- Cross-tenant data leakage
- Noisy-neighbor workloads
- More complex tenant-aware constraints

## Mitigations

- Tenant-scoped repository methods
- Verified membership and authorization
- Tenant-aware caching
- Tenant-scoped background jobs
- Automated cross-tenant isolation tests
- Resource quotas

## Revisit When

Compliance, workload isolation or individual
tenant scale requires dedicated infrastructure.
