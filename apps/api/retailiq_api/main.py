from .config import Settings
from .factory import create_app
from .logging_config import configure_logging

settings = Settings()
configure_logging(settings.app_debug)
app = create_app(settings)
