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
_refused: Dict[str, Any] = {"error": None, "at": 0.0}


def mark_confirmed(sid: str) -> None:
    """The NAS accepted this session just now."""
    _confirmed.update(sid=sid, at=time.monotonic())
    _refused.update(error=None, at=0.0)


def is_confirmed(sid: Optional[str]) -> bool:
    return bool(sid) and _confirmed["sid"] == sid and time.monotonic() - _confirmed["at"] < _CONFIRMED_FOR


def forget_confirmed() -> None:
    _confirmed.update(sid=None, at=0.0)


def mark_refused(error: SynologyAuthError) -> None:
    """The NAS refused the automatic login."""
    _refused.update(error=error, at=time.monotonic())


def recent_refusal() -> Optional[SynologyAuthError]:
    """The last refusal, while it is too early to try the automatic login again."""
    if _refused["error"] and time.monotonic() - _refused["at"] < _REFUSED_PAUSE:
        return _refused["error"]
    return None


def reset() -> None:
    """Forget everything (for tests)."""
    forget_confirmed()
    _refused.update(error=None, at=0.0)
