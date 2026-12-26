from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import Settings
from .data.analytics_routes import router as analytics_router
from .data.customer_routes import router as customer_router
from .data.database import Database
from .data.read_routes import router as data_router
from .data.segment_routes import router as segment_router
from .errors import register_exception_handlers
from .insights.routes import router as insights_router
from .intelligence.routes import router as intelligence_router
from .middleware import ExceptionBoundaryMiddleware, RequestContextMiddleware
from .ml.routes import router as churn_router
from .monitoring.routes import router as monitoring_router
from .recommendations.routes import router as recommendation_router
from .routes import health_router, v1_router
from .value.routes import router as value_router


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings if settings is not None else Settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        database = Database.from_settings(settings) if settings.database_url is not None else None
        app.state.database = database
        try:
            yield
        finally:
            if database is not None:
                database.close()

    docs_enabled = settings.app_env in ("development", "test")
    app = FastAPI(
        lifespan=lifespan,
        title=f"{settings.app_name} API",
        version=settings.app_version,
        debug=False,  # Never send debugging tracebacks to HTTP clients.
        docs_url="/docs" if docs_enabled else None,
        redoc_url="/redoc" if docs_enabled else None,
        openapi_url="/openapi.json" if docs_enabled else None,
    )
    app.state.settings = settings
    app.state.database = None
    register_exception_handlers(app)
    app.include_router(health_router)
    app.include_router(v1_router, prefix=settings.api_prefix)
    # Development data is intentionally unavailable on configured public binds or outside dev/test.
    if docs_enabled and settings.api_host in ("127.0.0.1", "::1"):
        app.include_router(data_router, prefix=settings.api_prefix)
        app.include_router(analytics_router, prefix=settings.api_prefix)
        app.include_router(customer_router, prefix=settings.api_prefix)
        app.include_router(segment_router, prefix=settings.api_prefix)
        app.include_router(churn_router, prefix=settings.api_prefix)
        app.include_router(value_router, prefix=settings.api_prefix)
        app.include_router(recommendation_router, prefix=settings.api_prefix)
        app.include_router(intelligence_router, prefix=settings.api_prefix)
        app.include_router(monitoring_router, prefix=settings.api_prefix)
        app.include_router(insights_router, prefix=settings.api_prefix)

    # Starlette's last-added user middleware runs first on the request.
    app.add_middleware(ExceptionBoundaryMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.frontend_origin],
        allow_credentials=False,
        allow_methods=["GET"],
        allow_headers=["Content-Type"],
        expose_headers=["X-Request-ID"],
    )
    app.add_middleware(RequestContextMiddleware)
    return app
