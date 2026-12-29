import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

# Import config first to ensure .env is loaded
from app.core.config import NasNotConfiguredError, cors_origins, env_str, get_settings
from app.core.logs import configure_logging
from app.core.nas_http import NasRequestError
from app.core.version import APP_VERSION, VERSION_INFO
from app.core.web_auth import uses_default_login
from app.api.saves import save_line
from app.api.routes import rules, import_export, auth, acl, changes

_logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_: FastAPI):
    """Read the settings at startup, so that problems show in the log right away, and go on saving."""
    configure_logging()
    _logger.info("Synology Reverse Proxy Manager %s", APP_VERSION)
    settings = get_settings()
    try:
        settings.require_nas()
    except NasNotConfiguredError as exc:
        _logger.error("%s", exc)
    if settings.app_auth_disabled:
        _logger.warning(
            "APP_DISABLE_AUTH is on: everyone who can open this app can change your reverse proxy. "
            "Only use this behind an access control profile."
        )
    elif uses_default_login():
        _logger.warning("The web login is still admin/admin. Change the password in the web UI now.")
    save_line.start()
    yield


app = FastAPI(
    title="Synology Reverse Proxy Manager API",
    description="API for managing Synology NAS reverse proxy rules",
    version=APP_VERSION,
    lifespan=lifespan,
)

# CORS middleware
# When using credentials (cookies), we cannot use wildcard "*" for origins
# We need to specify allowed origins explicitly.
# In Docker the web UI and the API have the same address, so no origin is needed.

# Anything but "development" counts as production, so that a typo is on the safe side
is_development = env_str("ENVIRONMENT", "production").strip().lower() == "development"

allowed_origins = cors_origins()

allow_origin_regex = None
if is_development:
    allowed_origins += [
        "http://localhost:3000",
        "http://localhost:3001",
        "http://127.0.0.1:3000",
        "http://127.0.0.1:3001",
        "http://0.0.0.0:3000",
        "http://localhost:8889",  # Frontend port
        "http://localhost:18888",  # Backend port
        "http://127.0.0.1:8889",
        "http://127.0.0.1:18888",
    ]
    # Also allow local network IP addresses using regex.
    # This allows access from other devices on the same network (e.g., 192.168.0.210:8889)
    # Pattern: http:// or https:// followed by private IP, then allowed ports
    allow_origin_regex = r"https?://(192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2[0-9]|3[01])\.\d+\.\d+|localhost|127\.0\.0\.1|0\.0\.0\.0):(3000|3001|8888|8889|8890|18888)"

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_origin_regex=allow_origin_regex,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allow_headers=["*"],
)


@app.exception_handler(NasRequestError)
def nas_request_error(_: Request, exc: NasRequestError) -> JSONResponse:
    """The NAS couldn't be reached. The text of the exception is written for the user."""
    return JSONResponse(
        status_code=504 if exc.maybe_done else 502, content={"detail": {"error": "nas_unavailable", "message": str(exc)}}
    )


@app.exception_handler(Exception)
def unexpected_error(request: Request, exc: Exception) -> JSONResponse:
    """Log what happened and keep the details out of the answer."""
    _logger.error("Unexpected error in %s %s", request.method, request.url.path, exc_info=exc)
    return JSONResponse(
        status_code=500,
        content={
            "detail": {
                "success": False,
                "error": "Internal server error",
                "message": "Something went wrong in this app. The backend log has the details.",
            }
        },
    )


# Include routers
# Note: import_export routes must come before rules routes to match /rules/export before /rules/{rule_id}
app.include_router(auth.router)  # Auth routes first
app.include_router(acl.router)
app.include_router(changes.router)
app.include_router(import_export.router)
app.include_router(rules.router)


@app.get("/")
def root():
    """Root endpoint."""
    return {
        "message": "Synology Reverse Proxy API Ready!",
        "version": APP_VERSION
    }


@app.get("/version")
def get_version():
    """Get application version information."""
    return VERSION_INFO
