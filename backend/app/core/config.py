"""Configuration management."""
import logging
import os
import socket
from pathlib import Path
from typing import List, Optional

from dotenv import dotenv_values, find_dotenv

_logger = logging.getLogger(__name__)


def _load_env_file(path) -> None:
    """Copy values from a .env file into the environment.

    Compose passes every variable it knows to the container, blank when it isn't
    set, so a blank variable counts as unset here and the file's value is used.
    ``${NAME}`` is replaced by that variable, also in single quotes. Any other ``$`` is
    taken literally: passwords may contain it.
    """
    for name, value in dotenv_values(path).items():
        if value and not os.environ.get(name):
            os.environ[name] = value


def env_str(name: str, default: Optional[str] = None) -> Optional[str]:
    """Read a variable; blank means unset."""
    value = os.getenv(name)
    return value if value and value.strip() else default


def env_bool(name: str, default: bool) -> bool:
    value = env_str(name)
    if value is None:
        return default
    return value.strip().lower() in ("true", "1", "yes", "on")


def env_int(name: str, default: int, minimum: int = 1) -> int:
    value = env_str(name)
    if value is None:
        return default
    try:
        number = int(value.strip())
    except ValueError:
        number = None
    if number is None or number < minimum:
        _logger.warning("%s must be a whole number of at least %d. Using %d.", name, minimum, default)
        return default
    return number


def cors_origins() -> List[str]:
    """The other websites that may use the API."""
    return [origin.strip() for origin in env_str("CORS_ORIGINS", "").split(",") if origin.strip()]


# Load environment variables from config/.env
# This must happen before Settings class is instantiated
PROJECT_ROOT = Path(__file__).parent.parent.parent  # /app/app/core -> /app
# The SYNO_*_DIR overrides let tests run without touching a real login or session.
CONFIG_DIR = Path(os.getenv("SYNO_CONFIG_DIR") or PROJECT_ROOT / "config")  # /app/config
DATA_DIR = Path(os.getenv("SYNO_DATA_DIR") or PROJECT_ROOT / "data")        # /app/data
ENV_FILE = CONFIG_DIR / ".env"

if ENV_FILE.exists():
    _load_env_file(ENV_FILE)
else:
    # Fallback to root .env for backward compatibility
    root_env = PROJECT_ROOT / ".env"
    if root_env.exists():
        _load_env_file(root_env)
    else:
        # Last resort: search upwards from this file
        found_env = find_dotenv()
        if found_env:
            _load_env_file(found_env)


class NasNotConfiguredError(Exception):
    """The NAS address or login is missing from the configuration."""


def _normalize_nas_url(url: str) -> str:
    """Fix common mistakes in SYNOLOGY_NAS_URL."""
    url = url.strip().strip('"\'').rstrip('/')
    if not url.startswith(('http://', 'https://')):
        # http:IP or https:IP without the slashes
        for scheme in ('https:', 'http:'):
            if url.startswith(scheme):
                return f"{scheme}//{url[len(scheme):].lstrip('/')}"
        # No protocol at all
        url = f"http://{url}"
    return url


class Settings:
    """Application settings loaded from environment variables."""

    def __init__(self):
        # Synology NAS Configuration
        self.synology_nas_url = _normalize_nas_url(env_str('SYNOLOGY_NAS_URL', 'http://YOUR_NAS_IP:5000'))
        self.synology_username = env_str('SYNOLOGY_USERNAME')
        self.synology_password = env_str('SYNOLOGY_PASSWORD')
        self.synology_otp_code = env_str('SYNOLOGY_OTP_CODE')
        # None means "not chosen by the user"; see core/auth.py for the name then used.
        self.synology_device_name = env_str('SYNOLOGY_DEVICE_NAME')
        # In a container the hostname is the container ID, which changes on every
        # update. Versions up to 1.6.2 used it as the device name.
        self.legacy_device_name = socket.gethostname()
        self.synology_session_expiry_secs = env_int('SYNOLOGY_SESSION_EXPIRY_SECS', 518400)
        # SSL certificate verification for Synology API connections
        # Defaults to False for backward compatibility (Synology ships with self-signed certs).
        # Set SYNOLOGY_SSL_VERIFY=true if your NAS has a trusted/Let's Encrypt certificate.
        self.synology_ssl_verify = env_bool('SYNOLOGY_SSL_VERIFY', False)

        # Web UI Authentication Configuration
        self.app_username = env_str('APP_USERNAME')  # None: keep the saved name, or "admin" for a new login
        self.app_password = os.getenv('APP_PASSWORD') or None  # Blank or unset: the setup wizard asks for one
        # Only an explicit yes turns the login off. A blank username or password never does.
        self.app_auth_disabled = env_bool('APP_DISABLE_AUTH', False)
        self.app_session_expiry_secs = env_int('APP_SESSION_EXPIRY_SECS', 3600)  # Default 1 hour
        self.app_remember_me_expiry_secs = env_int('APP_REMEMBER_ME_EXPIRY_SECS', 2592000)  # Default 30 days
        # Security settings
        self.app_use_https = env_bool('APP_USE_HTTPS', False)  # Enable secure cookies for HTTPS
        self.app_rate_limit_enabled = env_bool('APP_RATE_LIMIT_ENABLED', True)
        self.app_rate_limit_max_attempts = env_int('APP_RATE_LIMIT_MAX_ATTEMPTS', 5)  # Max failed attempts
        self.app_rate_limit_window = env_int('APP_RATE_LIMIT_WINDOW', 300)  # 5 minutes window

        # Store the web login ONLY if a password is provided via env.
        # Otherwise, setup will be required on first run.
        from app.core import web_auth  # Imports this module, so it can't be imported at the top
        if self.app_password:
            web_auth.sync_web_auth_from_env(self.app_username, self.app_password)
        else:
            web_auth.mark_login_as_chosen_here()

    def require_nas(self) -> None:
        """Raise when the app has no NAS login to work with.

        This is checked when the NAS is needed and not at startup, so that a
        missing variable shows up as a clear message in the web UI.
        """
        missing = [
            name for name, value in (
                ('SYNOLOGY_USERNAME', self.synology_username),
                ('SYNOLOGY_PASSWORD', self.synology_password),
            ) if not value
        ]
        if missing or 'YOUR_NAS_IP' in self.synology_nas_url:
            raise NasNotConfiguredError(
                "The NAS address or login isn't set. Fill in "
                f"{' and '.join(missing) if missing else 'SYNOLOGY_NAS_URL'} "
                "in the container's settings or in config/.env, then restart the app."
            )


# Global settings instance
_settings = None


def get_settings() -> Settings:
    """Get or create settings instance."""
    global _settings
    if _settings is None:
        _settings = Settings()
    return _settings


# Get logs directory
LOGS_DIR = Path(os.getenv("SYNO_LOGS_DIR") or PROJECT_ROOT / "logs")

# Ensure directories exist (handle permission errors gracefully)
try:
    DATA_DIR.mkdir(exist_ok=True, mode=0o755)
    LOGS_DIR.mkdir(exist_ok=True, mode=0o755)
except (PermissionError, OSError) as e:
    # If we can't create directories, log warning but continue
    # The directories might already exist or be created by Docker volume mount
    import warnings
    warnings.warn(f"Could not create data/logs directories: {e}. They may already exist or be mounted.")

# File paths
# Allow optional overrides so test environments can use isolated session/key files
SESSION_FILE = os.getenv("SYNO_SESSION_FILE") or str(DATA_DIR / "syno_session.json.enc")
KEY_FILE = os.getenv("SYNO_KEY_FILE") or str(DATA_DIR / "syno_key.key")

