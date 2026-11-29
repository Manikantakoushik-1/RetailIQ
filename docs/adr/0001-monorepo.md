
# ADR 0001: Adopt a Monorepo

## Status

Accepted

## Context

RetailIQ contains frontend, backend, machine
learning, infrastructure and shared contracts.

These components evolve together during the
initial development phase.

## Decision

Maintain the components in a single Git
repository with explicit directory boundaries.

Each deployable application will eventually
have its own dependency configuration.

## Alternatives

- Independent repositories for every component
- A single application without clear boundaries

## Benefits

- Atomic changes across applications
- Centralized documentation
- Simplified development workflow
- Easier contract synchronization
- Shared continuous integration

## Trade-offs

- Repository size increases over time
- CI must support selective builds
- Module boundaries require discipline

## Revisit When

Independent team ownership or release cycles
make separate repositories more beneficial.
