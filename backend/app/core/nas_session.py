"""The one NAS session that all requests share."""
import logging
import threading
import time
from typing import Any, Dict, Optional

from app.core.auth import SynologyAuthError

_logger = logging.getLogger(__name__)

# A page load sends several requests at once. They take turns here, so that one
# of them renews the session and the others use the result.
renew_lock = threading.RLock()

# How long a session counts as valid after the NAS confirmed it
_CONFIRMED_FOR = 60
# After a refused login, how long to wait before trying the same login again. DSM
# blocks an IP address after a few failed logins, and every page load is a try.
_REFUSED_PAUSE = 60

_confirmed: Dict[str, Any] = {"sid": None, "at": 0.0}
# The session that a save is running with. The save can take minutes, and asking the NAS
# about the session in the middle of it would only make the page wait.
_saving: Dict[str, Any] = {"sid": None}
_refused: Dict[str, Any] = {"error": None, "at": 0.0, "with_token": False}


def mark_confirmed(sid: str) -> None:
    """The NAS accepted this session just now."""
    _confirmed.update(sid=sid, at=time.monotonic())
    _refused.update(error=None, at=0.0)


def mark_saving(sid: Optional[str]) -> None:
    """A save runs with this session, or None when it has ended."""
    _saving["sid"] = sid


def is_confirmed(sid: Optional[str]) -> bool:
    if not sid or _confirmed["sid"] != sid:
        return False
    return _saving["sid"] == sid or time.monotonic() - _confirmed["at"] < _CONFIRMED_FOR


def forget_confirmed() -> None:
    _confirmed.update(sid=None, at=0.0)


def mark_refused(error: SynologyAuthError, with_token: bool = False) -> None:
    """The NAS refused a login that nobody typed a code for."""
    _refused.update(error=error, at=time.monotonic(), with_token=with_token)


def recent_refusal() -> Optional[SynologyAuthError]:
    """The last refusal, while it is too early to try the automatic login again."""
    if _refused["error"] and time.monotonic() - _refused["at"] < _REFUSED_PAUSE:
        return _refused["error"]
    return None


def recent_refusal_without_token() -> Optional[SynologyAuthError]:
    """Like recent_refusal, for a login that doesn't use the saved device token.

    400 for a login with the token can mean that DSM no longer knows the token. The
    login without it may work then, and is how the app gets a new one.
    """
    refusal = recent_refusal()
    if refusal and _refused["with_token"] and refusal.error_code == 400:
        return None
    return refusal


def reset() -> None:
    """Forget everything (for tests)."""
    forget_confirmed()
    _refused.update(error=None, at=0.0)
