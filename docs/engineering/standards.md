
# RetailIQ Engineering Standards

## 1. General Principles

- Keep implementations simple and maintainable.
- Prefer explicit interfaces.
- Avoid premature optimization.
- Avoid unnecessary dependencies.
- Separate business logic from infrastructure.
- Document important architectural decisions.

## 2. Python Standards

- Use snake_case for functions and variables.
- Use PascalCase for classes.
- Add type hints to public interfaces.
- Avoid mutable global application state.
- Catch specific exceptions.
- Do not silently ignore failures.
- Keep business logic outside API routes.
- Use structured logging instead of print
  statements in application services.

## 3. TypeScript Standards

- Enable strict type checking.
- Avoid unnecessary any types.
- Use reusable and accessible components.
- Separate server state from local UI state.
- Centralize API communication.
- Handle loading, empty and error states.

## 4. API Standards

- Version public API endpoints.
- Validate request and response schemas.
- Use appropriate HTTP status codes.
- Provide consistent error responses.
- Support pagination for large collections.
- Apply authorization before accessing data.
- Never expose internal stack traces.

## 5. Database Standards

- Use version-controlled schema migrations.
- Enforce foreign keys and data constraints.
- Use transactions for related writes.
- Avoid uncontrolled N+1 queries.
- Store monetary values using decimal types.
- Use consistent timestamp conventions.
- Enforce organization boundaries.

## 6. Machine Learning Standards

- Prevent temporal data leakage.
- Maintain reproducible experiments.
- Compare models against simple baselines.
- Version datasets, features and models.
- Document prediction horizons and limitations.
- Report actual measured results.
- Separate training from online inference.

## 7. UI Standards

- Use centralized design tokens.
- Support light and dark themes.
- Ensure accessible keyboard navigation.
- Provide consistent spacing and typography.
- Use reusable charts and tables.
- Avoid misleading data visualizations.
- Optimize large tables with pagination
  or virtualization.

## 8. Testing Standards

- Unit tests for business logic.
- Integration tests for infrastructure.
- End-to-end tests for critical workflows.
- Negative tests for unauthorized access.
- Regression tests for corrected defects.
- Performance tests for critical endpoints.

## 9. Security Standards

- Never commit credentials.
- Never trust client-supplied authorization.
- Validate external input.
- Avoid sensitive information in logs.
- Use least-privilege access.
- Review dependencies before release.

## 10. Git Standards

Use Conventional Commit prefixes:

- feat: New functionality
- fix: Bug correction
- docs: Documentation
- refactor: Internal restructuring
- test: Test changes
- chore: Maintenance
- perf: Performance improvements
- ci: Continuous integration

Keep commits focused and descriptive.

## 11. Definition of Done

A module is complete when:

- Functional requirements are satisfied.
- Relevant tests pass.
- Static checks pass.
- Security implications are reviewed.
- Documentation is updated.
- Known limitations are documented.
- Changes are committed to Git.
