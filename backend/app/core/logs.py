"""Logging setup: messages go to the container's output and to logs/backend.log."""
import logging
from logging.handlers import RotatingFileHandler

from app.core.config import LOGS_DIR, env_str
from app.utils.redact import RedactingFormatter

_FORMAT = "%(asctime)s %(levelname)s %(name)s: %(message)s"
_LEVELS = ("DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL")


def _is_worth_logging(record: logging.LogRecord) -> bool:
    """An open page asks for the waiting changes over and over, which would fill the log."""
    return '"GET /changes HTTP' not in record.getMessage()


def configure_logging() -> None:
    """Set up the "app" logger once. The level comes from LOG_LEVEL (default INFO)."""
    app_logger = logging.getLogger("app")
    if app_logger.handlers:
        return

    level = env_str("LOG_LEVEL", "INFO").strip().upper()
    app_logger.setLevel(level if level in _LEVELS else "INFO")
    formatter = RedactingFormatter(logging.Formatter(_FORMAT))

    handlers = [logging.StreamHandler()]
    try:
        handlers.append(RotatingFileHandler(LOGS_DIR / "backend.log", maxBytes=1_000_000, backupCount=3))
    except OSError as exc:
        app_logger.addHandler(handlers[0])
        app_logger.warning("Can't write to the logs folder: %s", exc.strerror)
    for handler in handlers:
        handler.setFormatter(formatter)
        if handler not in app_logger.handlers:
            app_logger.addHandler(handler)
    # Handled here. Passing them on would print each message twice.
    app_logger.propagate = False

    # uvicorn prints tracebacks through its own handlers
    for name in ("uvicorn", "uvicorn.error"):
        for handler in logging.getLogger(name).handlers:
            handler.setFormatter(RedactingFormatter(handler.formatter or logging.Formatter(_FORMAT)))
    logging.getLogger("uvicorn.access").addFilter(_is_worth_logging)
