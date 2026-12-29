"""Keep secrets out of log lines and error text.

``requests`` and ``urllib3`` put the full request URL into their exception
messages, and DSM takes the session id, the CSRF token and (on login) the
password as request parameters. Anything built from such an exception has to go
through :func:`redact` first.
"""
import logging
import re

_SECRET_PARAMS = (
    "passwd", "password", "account", "otp_code", "_sid", "sid",
    "synotoken", "device_id", "did",
)
_PARAM_RE = re.compile(
    r"(?P<name>\b(?:%s))(?P<sep>=|%%3D)[^&\s'\")\]}]+" % "|".join(_SECRET_PARAMS),
    re.IGNORECASE,
)
# http://user:secret@host -> http://***@host
_USERINFO_RE = re.compile(r"(?P<scheme>https?://)[^/\s@]+@", re.IGNORECASE)


def redact(text: object) -> str:
    """Return ``text`` with the values of secret parameters replaced by ***."""
    cleaned = _PARAM_RE.sub(lambda m: f"{m['name']}{m['sep']}***", str(text))
    return _USERINFO_RE.sub(lambda m: f"{m['scheme']}***@", cleaned)


class RedactingFormatter(logging.Formatter):
    """Wrap another formatter and redact its finished output, tracebacks included."""

    def __init__(self, inner: logging.Formatter):
        super().__init__()
        self._inner = inner

    def format(self, record: logging.LogRecord) -> str:
        return redact(self._inner.format(record))
