# Backend Foundation — Module 0.3

## Scope

FastAPI process, validated settings, application factory, API versioning,
health checks, request correlation, structured application logs, CORS,
exception handling, OpenAPI and automated tests. No authentication,
tenant data, persistent storage, workers or ML inference is implemented.

## Source layout

`apps/api/retailiq_api` is the importable Python package. `factory.py`
creates independent application instances; `main.py` is the ASGI entry
point; `__main__.py` launches Uvicorn using validated host and port settings.
`routes.py` owns the three foundation endpoints. Domain-specific routers
will be split into modules as features are introduced.

## Local run (from apps/api)

```powershell
.\.venv\Scripts\python.exe -m retailiq_api
```

Settings read the repository-root `.env` regardless of the working directory.
Operating system environment variables take precedence over dotenv values.
Use `APP_ENV=development`, `API_HOST=127.0.0.1`, `API_PORT=8001` and
`FRONTEND_URL=http://localhost:5174` locally. In staging or production,
require HTTPS for the configured frontend origin, disable debug logging,
and disable public Swagger, ReDoc and OpenAPI routes. The service itself
still needs a TLS-terminating proxy for production deployment.

## HTTP endpoints

| Method | Path | Expected response |
|---|---|---|
| GET | /health/live | 200, alive |
| GET | /health/ready | 200, application ready |
| GET | /api/v1/status | 200, service name/version/status |
| GET | /docs | Swagger UI in development/test |
| GET | /openapi.json | OpenAPI JSON in development/test |

Readiness only checks the application in this module; it does not establish
database, cache, worker or model availability. Add dependency-specific probes
and a 503 readiness failure when those components are introduced.

## Middleware and errors

Request order: RequestContext -> CORS -> ExceptionBoundary -> routing.
Every HTTP request handled by this stack receives a server-generated UUIDv4
in `X-Request-ID`. Client-supplied IDs are not trusted. Application logs
include a route template, HTTP method, status code, duration and request ID;
raw paths, query strings, request bodies and exception messages are omitted.
Unexpected exceptions log their type. Add controlled diagnostic tracing later.

Normal HTTP and validation errors use an `error` object with `code`, `message`
and `request_id`. Unexpected errors before response start use a sanitized
500 envelope. An error after a streaming response has already started cannot
replace that response. CORS preflight rejection is middleware-generated text,
not an API error envelope. Errors outside the application (server or proxy)
may also have different response formats. No custom validation fields are
exposed yet; future domain routes must define their error schemas in OpenAPI.

CORS permits the exact configured origin, GET and Content-Type, exposes the
request ID, and does not allow credentials. CORS is not access control. No
sensitive routes should be added before authentication and authorization.

## Dependency management

`requirements.txt` pins runtime packages and their transitive dependencies;
`requirements-dev.txt` adds pinned test packages. The Windows-only colorama
pin is conditional. Python 3.12/3.13 is targeted. The version set was tested
against the installed packages on Linux/Python 3.13.5; a fresh Windows
installation and vulnerability audit have not been performed in that environment.
Do not use `pip install -U` on the locked packages without re-running checks.

## Verification

```powershell
.\.venv\Scripts\python.exe -m pip check
.\.venv\Scripts\python.exe -m pytest -q
```

The foundation suite has 22 test cases, including liveness, readiness, versioned
status, docs, request IDs, sanitized 404/405/422/500, CORS, invalid configuration,
production docs visibility, independent app instances and structured log privacy.
Test-only routes are mounted by the test fixture, not in the running API.

The source was verified with 22 passing tests and a live Uvicorn smoke test
against liveness, readiness, status and OpenAPI on Linux/Python 3.13.5.
This does not establish production availability, scalability or performance.
