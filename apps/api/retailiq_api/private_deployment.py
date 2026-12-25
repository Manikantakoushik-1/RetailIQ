"""Private, authenticated single-tenant deployment; not a public SaaS entrypoint."""

import base64
import binascii
import os
import re
import secrets
from collections import Counter
from pathlib import Path
from time import monotonic
from uuid import uuid4

from fastapi import HTTPException
from starlette.datastructures import Headers, MutableHeaders
from starlette.responses import FileResponse, PlainTextResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .config import Settings
from .errors import error_response
from .factory import create_app
from .logging_config import LOGGER, configure_logging


class Admission:
    """Bounded per-process token bucket and concurrency counter."""

    def __init__(self, rate: int, burst: int, concurrency: int):
        if min(rate, burst, concurrency) < 1:
            raise ValueError("Admission limits must be positive")
        self.rate, self.burst, self.concurrency = rate, burst, concurrency
        self.tokens = float(burst)
        self.updated = monotonic()
        self.active = 0

    def take(self) -> bool:
        now = monotonic()
        self.tokens = min(self.burst, self.tokens + (now - self.updated) * self.rate)
        self.updated = now
        if self.tokens < 1:
            return False
        self.tokens -= 1
        return True


class PrivateGateway:
    def __init__(self, app: ASGIApp, password: str, admission: Admission):
        if not re.fullmatch(r"[a-f0-9]{64}", password):
            raise ValueError("Configure a generated 64-character hexadecimal viewer password")
        self.app = app
        self.expected = ("viewer:" + password).encode("ascii")
        self.admission = admission
        self.counts: Counter[int] = Counter()
        self.buckets: Counter[float] = Counter()
        self.total_seconds = 0.0
        self.bounds = (0.01, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0)

    def authenticated(self, headers: Headers) -> bool:
        values = headers.getlist("authorization")
        if len(values) != 1 or len(values[0]) > 256:
            return False
        scheme, _, encoded = values[0].partition(" ")
        if scheme.lower() != "basic":
            return False
        try:
            candidate = base64.b64decode(encoded, validate=True)
        except (ValueError, binascii.Error):
            return False
        return secrets.compare_digest(candidate, self.expected)

    def metrics(self) -> str:
        lines = [
            "# TYPE retailiq_gateway_requests_total counter",
            *[
                f'retailiq_gateway_requests_total{{status_class="{i}xx"}} {self.counts[i]}'
                for i in range(1, 6)
            ],
            "# TYPE retailiq_gateway_duration_seconds histogram",
            *[
                f'retailiq_gateway_duration_seconds_bucket{{le="{b}"}} {self.buckets[b]}'
                for b in self.bounds
            ],
            f'retailiq_gateway_duration_seconds_bucket{{le="+Inf"}} {sum(self.counts.values())}',
            f"retailiq_gateway_duration_seconds_count {sum(self.counts.values())}",
            f"retailiq_gateway_duration_seconds_sum {self.total_seconds:.6f}",
            "# TYPE retailiq_gateway_inflight gauge",
            f"retailiq_gateway_inflight {self.admission.active}",
        ]
        return "\n".join(lines) + "\n"

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "websocket":
            await send({"type": "websocket.close", "code": 1008})
            return
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path, method = scope["path"], scope["method"]
        started, status = monotonic(), 500
        acquired = False
        request_id = str(uuid4())
        measured = path not in ("/health/live", "/metrics")

        async def output(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                headers = MutableHeaders(scope=message)
                if "x-request-id" not in headers:
                    headers["X-Request-ID"] = request_id
                headers["X-Content-Type-Options"] = "nosniff"
                headers["X-Frame-Options"] = "DENY"
                headers["Referrer-Policy"] = "no-referrer"
                headers["Cache-Control"] = "no-store"
                if status == 200 and path.startswith("/assets/"):
                    headers["Cache-Control"] = "private, max-age=31536000, immutable"
            await send(message)

        async def reject(code: int, name: str, message: str, headers=None) -> None:
            await error_response(code, name, message, request_id, headers)(scope, receive, output)

        try:
            # The private profile accepts only the documented loopback origin.
            if Headers(scope=scope).getlist("host") != ["127.0.0.1:8080"]:
                await reject(400, "INVALID_HOST", "Use the configured private origin")
                return
            if method not in ("GET", "HEAD"):
                await reject(
                    405,
                    "METHOD_NOT_ALLOWED",
                    "Read-only deployment",
                    {"Allow": "GET, HEAD"},
                )
                return
            if path == "/health/live":
                await self.app(scope, receive, output)
                return
            if len(scope.get("query_string", b"")) > 2048 or len(path) > 1024:
                await reject(414, "URI_TOO_LONG", "Request target too long")
                return
            if not self.authenticated(Headers(scope=scope)):
                if not self.admission.take():
                    await reject(429, "RATE_LIMITED", "Retry later", {"Retry-After": "1"})
                else:
                    await reject(
                        401,
                        "AUTH_REQUIRED",
                        "Authentication required",
                        {"WWW-Authenticate": 'Basic realm="RetailIQ private", charset="UTF-8"'},
                    )
                return
            if path == "/metrics":
                await PlainTextResponse(self.metrics(), media_type="text/plain; version=0.0.4")(
                    scope, receive, output
                )
                return
            if path.startswith(("/api/", "/health/")):
                if not self.admission.take():
                    await reject(429, "RATE_LIMITED", "Retry later", {"Retry-After": "1"})
                    return
                if self.admission.active >= self.admission.concurrency:
                    await reject(503, "CAPACITY_EXCEEDED", "Retry later", {"Retry-After": "1"})
                    return
                self.admission.active += 1
                acquired = True
            # Never trust incoming client headers for this internal authorization marker.
            forwarded = dict(scope)
            forwarded["retailiq.private_authenticated"] = True
            forwarded["headers"] = [
                (key, value) for key, value in scope["headers"] if key.lower() != b"authorization"
            ]
            await self.app(forwarded, receive, output)
        finally:
            if acquired:
                self.admission.active -= 1
            if measured:
                elapsed = monotonic() - started
                if status in (400, 401, 405, 414, 429, 503) and not acquired:
                    LOGGER.info(
                        "gateway_rejection",
                        extra={
                            "request_id": request_id,
                            "route": "private_gateway",
                            "status_code": status,
                            "duration_ms": round(elapsed * 1000, 3),
                        },
                    )
                self.counts[status // 100] += 1
                self.total_seconds += elapsed
                for bound in self.bounds:
                    if elapsed <= bound:
                        self.buckets[bound] += 1


def create_private_app(settings: Settings, password: str, dist: Path, admission: Admission):
    # Preserve private-only route registration. Only the authenticated outer ASGI
    # application is bound; the inner app has no separate listener.
    if settings.app_env != "development" or settings.api_host != "127.0.0.1" or settings.app_debug:
        raise ValueError("Private deployment requires the non-debug loopback application profile")
    if settings.database_url is None:
        raise ValueError("Private deployment requires a configured PostgreSQL database")
    dist = dist.resolve()
    if not (dist / "index.html").is_file():
        raise ValueError("Missing frontend production build")
    app = create_app(settings)
    app.state.private_gateway = True
    app.router.routes[:] = [
        route
        for route in app.router.routes
        if getattr(route, "path", "")
        not in ("/docs", "/docs/oauth2-redirect", "/redoc", "/openapi.json")
    ]

    @app.api_route("/{path:path}", methods=["GET", "HEAD"], include_in_schema=False)
    async def frontend(path: str):
        if path.split("/", 1)[0] in (
            "api",
            "health",
            "docs",
            "redoc",
            "openapi.json",
            "metrics",
        ):
            raise HTTPException(404)
        target = (dist / path).resolve()
        if not target.is_relative_to(dist):
            raise HTTPException(404)
        if target.is_file():
            return FileResponse(target)
        if path.startswith("assets/") or "." in Path(path).name:
            raise HTTPException(404)
        return FileResponse(dist / "index.html", media_type="text/html")

    return PrivateGateway(app, password, admission)


def build_app():
    configure_logging(False)
    return create_private_app(
        Settings(_env_file=None),
        os.environ.get("RETAILIQ_VIEWER_PASSWORD", ""),
        Path(os.environ.get("RETAILIQ_WEB_DIST", "/srv/web")),
        Admission(50, 100, 16),
    )
