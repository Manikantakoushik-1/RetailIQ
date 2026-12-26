
# RetailIQ Scalability Strategy

## Status

Original proposed targets (retained as design history). Phase 9 local burst and failure-recovery verification was later reported complete, but these production-scale targets have not been validated. See the [implemented architecture and proposed scale exercise](../architecture/SYSTEM-DESIGN.md#10-proposed-public-scale-architecture) and [private deployment runbook](production-engineering.md) for the current boundary.

## 1. Capacity Targets

Local Development:
- 10,000 customer profiles
- 100,000 transaction records
- 10 requests per second

Core Release:
- 100,000 customer profiles
- 1 million transaction records
- 100 requests per second

Scale Validation:
- 1 million customer profiles
- 10 million transaction records
- 1,000 requests per second

Advanced Distributed Deployment:
- 10 million customer profiles
- 100 million transaction records
- 10,000 requests per second

Dataset and traffic targets are separate
dimensions and do not imply concurrent users.

## 2. Proposed Performance Objectives

- Cached read API p95: below 100 ms
- Standard read API p95: below 300 ms
- Error rate under sustained load: below 1%
- Frontend LCP target: below 2.5 seconds
- Production availability objective: 99.9%

These objectives require workload-specific
validation and may be revised after testing.

## 3. Benchmark Methodology

Record:

- Hardware and deployment configuration
- Dataset size
- Endpoint and workload distribution
- Concurrent virtual users
- Sustained request rate
- Test duration
- p50, p95 and p99 latency
- Error rate
- CPU and memory utilization
- Database connections
- Cache hit ratio

Measure cached and uncached workloads
separately.

## 4. Optimization Order

1. Measure the current workload.
2. Identify bottlenecks.
3. Optimize database queries.
4. Add appropriate indexes.
5. Introduce precomputed aggregates.
6. Introduce caching.
7. Scale background workers.
8. Scale API replicas.
9. Evaluate database partitioning.
10. Evaluate independent service extraction.

## 5. Failure Scenarios

Future testing should cover:

- Database unavailability
- Cache unavailability
- Duplicate job delivery
- Worker interruption
- Malformed data imports
- Traffic spikes
- Slow downstream dependencies
- Cross-tenant resource contention

## 6. Reporting

Do not claim unverified scalability results.

Report observed capacity together with
hardware configuration, workload,
latency and error rate.
