"""
Application version information.

Version is read from the VERSION file at the project root.
Follow semantic versioning: MAJOR.MINOR.PATCH

- MAJOR: Breaking changes
- MINOR: New features (backward compatible)
- PATCH: Bug fixes (backward compatible)
"""

import os
from pathlib import Path

# Read version from VERSION file at project root
VERSION_FILE = Path(__file__).parent.parent.parent.parent / "VERSION"


def _read_version() -> str:
    """Read the version.

    The Docker image doesn't contain the VERSION file, so its build passes the
    version in as APP_VERSION.
    """
    from_build = os.getenv("APP_VERSION", "").strip()
    if from_build:
        return from_build
    try:
        return VERSION_FILE.read_text().strip()
    except OSError:
        # Fallback version if file cannot be read
        return "0.0.0"


# Application version
APP_VERSION = _read_version()

# Version metadata
VERSION_INFO = {
    "version": APP_VERSION,
    "api_version": APP_VERSION,  # API version matches app version
}
