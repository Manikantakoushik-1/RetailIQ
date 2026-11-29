
# ADR 0002: Adopt a Modular Monolith

## Status

Accepted

## Context

RetailIQ requires multiple business domains.

Starting with microservices would introduce
network communication, deployment overhead
and distributed failure modes prematurely.

## Decision

Build the initial backend as a modular monolith
with explicit business-domain boundaries.

Long-running data and ML workloads will be
handled by independent background workers.

## Alternatives

- Traditional unstructured monolith
- Microservices from the initial release
- Serverless functions for every operation

## Benefits

- Simpler deployment and debugging
- Reduced operational overhead
- Easier transactional consistency
- Incremental development
- Potential future service extraction

## Trade-offs

- Backend domains initially share deployment
- A poorly isolated module may affect others
- Independent domain scaling is limited

## Revisit When

Profiling identifies an independently scalable
workload or operational requirement that
justifies extracting a service.
