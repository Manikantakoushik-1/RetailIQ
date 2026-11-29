import uvicorn

from .config import Settings


def main() -> None:
    settings = Settings()
    uvicorn.run("retailiq_api.main:app", host=settings.api_host,
                port=settings.api_port, access_log=False)


if __name__ == "__main__":
    main()
