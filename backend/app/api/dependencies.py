"""API dependencies for dependency injection."""
import ipaddress
from typing import Any, Dict, Optional
from urllib.parse import urlsplit

from fastapi import Cookie, Depends, HTTPException, Request

from app.core import nas_session
from app.core.auth import SynologyAuthError, get_new_session, is_session_valid
from app.core.config import NasNotConfiguredError, cors_origins, get_settings
from app.core.nas_errors import LOGIN_ERRORS
from app.core.nas_http import NasRequestError
from app.core.synology import SynoReverseProxyManager
from app.core.web_auth import get_session_username
from app.utils.encryption import load_session

# Cookie name for web session
SESSION_COOKIE_NAME = "web_session_id"

# Shown as the user when the login is switched off
NO_LOGIN_USERNAME = "local"


def _is_local_name(host: str) -> bool:
    """A name that nobody can register on the internet, or an IP address."""
    if "." not in host or host.endswith((".local", ".lan", ".home.arpa", ".internal")):
        return True
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        return False


def _reject_foreign_site(request: Request) -> None:
    """With the login switched off, only accept requests that this app's own page sends.

    Normally the session cookie does that. Without it, any website open in the user's
    browser could send commands to the app. The website could also point its own name
    to the address of the app, so the name has to be one that the user has listed.
    """
    host = (request.url.hostname or "").lower()
    listed = {urlsplit(origin).hostname for origin in cors_origins()} - {None}
    if not _is_local_name(host) and host not in listed:
        raise HTTPException(
            status_code=403,
            detail={
                "error": "unknown_host",
                "message": f"Without a login, this app has to know its own address. Add https://{host} to CORS_ORIGINS.",
            }
        )
    origin = request.headers.get("origin")
    if origin and urlsplit(origin).hostname != host and urlsplit(origin).hostname not in listed:
        raise HTTPException(
            status_code=403,
            detail={"error": "foreign_origin", "message": "This request came from another website."}
        )


def get_current_user(
    request: Request,
    session_id: Optional[str] = Cookie(None, alias=SESSION_COOKIE_NAME),
) -> str:
    """
    Get current authenticated user from session cookie.

    Raises HTTPException(401) if not authenticated.
    """
    if get_settings().app_auth_disabled:
        _reject_foreign_site(request)
        return NO_LOGIN_USERNAME

    username = get_session_username(session_id)
    if not username:
        raise HTTPException(
            status_code=401,
            detail={
                "error": "authentication_required",
                "message": "Please log in to access this resource."
            }
        )

    return username


def nas_unavailable(message: str) -> HTTPException:
    """The answer for a NAS that can't be reached or isn't configured."""
    return HTTPException(status_code=502, detail={"error": "nas_unavailable", "message": message})


def _first_login_needed(message: str) -> HTTPException:
    return HTTPException(
        status_code=401,
        detail={
            "error": "authentication_required",
            "message": message,
            "requires_first_login": True
        }
    )


def _login_refused(error: SynologyAuthError) -> HTTPException:
    """Explain why the login with the saved device token failed.

    The web UI answers requires_first_login with another login attempt. That is
    right for a rejected token, but for a blocked address or a disabled account it
    would only add another failed login.
    """
    known = LOGIN_ERRORS.get(error.error_code)
    if known and not known.requires_otp and error.error_code != 400:
        return HTTPException(status_code=502, detail={"error": "nas_login_refused", "message": known.message})
    return _first_login_needed("The NAS no longer accepts the saved login. Please connect to the NAS again.")


def _renew(session_data: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Log in with the saved device token. The caller holds the lock."""
    device_id = session_data.get('did') if session_data else None
    if not device_id:
        # No device token - user needs to call /auth/first-login first
        raise _first_login_needed("This app isn't connected to the NAS yet. Please connect to the NAS.")

    refusal = nas_session.recent_refusal()
    if refusal:
        raise _login_refused(refusal)
    try:
        renewed = get_new_session(device_id=device_id, device_name=session_data.get('device_name'))
    except SynologyAuthError as exc:
        nas_session.mark_refused(exc, with_token=True)
        raise _login_refused(exc)
    nas_session.mark_confirmed(renewed['sid'])
    return renewed


def _current_session() -> Dict[str, Any]:
    """The saved NAS session if the NAS still accepts it, otherwise a new one."""
    with nas_session.renew_lock:
        session_data = load_session()
        sid = session_data.get('sid') if session_data else None
        if nas_session.is_confirmed(sid):
            return session_data
        if sid and is_session_valid(sid, session_data.get('synotoken')):
            nas_session.mark_confirmed(sid)
            return session_data
        return _renew(session_data)


def _session_after_refusal(refused_sid: str) -> Dict[str, Any]:
    """Get a working session after the NAS refused ``refused_sid`` in a request."""
    with nas_session.renew_lock:
        session_data = load_session()
        sid = session_data.get('sid') if session_data else None
        if sid and sid != refused_sid and nas_session.is_confirmed(sid):
            return session_data  # Another request has renewed it already
        nas_session.forget_confirmed()
        return _renew(session_data)


# get_current_user is a dependency of get_mgr, and not only of the routes, so that
# nothing is sent to the NAS for a visitor who isn't logged in.
def get_mgr(_: str = Depends(get_current_user)) -> SynoReverseProxyManager:
    """
    Get or create a SynoReverseProxyManager with valid session.
    Handles session validation and renewal with device tokens.

    Note: This will fail if no session exists and no device token is available.
    For first-time setup, use the /auth/first-login endpoint instead.
    """
    return open_manager()


def open_manager() -> SynoReverseProxyManager:
    """Like get_mgr, for work that no request waits for."""
    settings = get_settings()
    try:
        settings.require_nas()
        session_data = _current_session()
    except (NasRequestError, NasNotConfiguredError) as exc:
        raise nas_unavailable(str(exc))

    mgr = SynoReverseProxyManager(
        settings.synology_nas_url,
        session_data['sid'],
        synotoken=session_data.get('synotoken'),
        ssl_verify=settings.synology_ssl_verify,
        renew_session=lambda: _session_after_refusal(mgr.sid),
    )
    return mgr
