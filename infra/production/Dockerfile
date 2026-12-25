FROM node:24-bookworm-slim AS frontend
WORKDIR /build
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY apps/web/ ./
ENV VITE_API_BASE_URL=http://127.0.0.1:8080/api/v1
RUN npm run build

FROM python:3.12-slim AS application
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_NO_CACHE_DIR=1
WORKDIR /srv/api
COPY apps/api/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt && pip check
COPY apps/api/retailiq_api ./retailiq_api
COPY apps/api/alembic ./alembic
COPY apps/api/alembic.ini ./
COPY infra/production/provision.py ./provision.py
COPY data/samples/retail-transactions.csv /srv/sample.csv
COPY --from=frontend /build/dist /srv/web
RUN groupadd --gid 10001 retailiq && useradd --uid 10001 --gid 10001 --no-create-home retailiq
RUN mkdir -p /artifacts && chown 10001:10001 /artifacts
USER 10001:10001
EXPOSE 8080
CMD ["python", "-m", "uvicorn", "retailiq_api.private_deployment:build_app", "--factory", "--host", "0.0.0.0", "--port", "8080", "--workers", "1", "--no-access-log", "--no-proxy-headers", "--limit-concurrency", "64", "--timeout-keep-alive", "5", "--timeout-graceful-shutdown", "20"]
