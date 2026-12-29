"""Authentication and session management for Synology DSM API."""
import logging
import time
from typing import Any, Dict, Optional

import requests

from app.core.config import get_settings
from app.core.nas_http import nas_request
from app.utils.encryption import save_session

_logger = logging.getLogger(__name__)
_ssl_warned = False
_refused_settings_otp: Optional[str] = None

DEFAULT_DEVICE_NAME = "SynoReverseProxy"


class SynologyAuthError(Exception):
    """Raised when the Synology DSM API rejects a login attempt with a structured error response."""

    def __init__(self, error_code: Optional[int], raw_response: dict):
        self.error_code = error_code
        self.raw_response = raw_response
        super().__init__(f"Synology authentication failed (code={error_code})")


def get_new_session(
    device_id: Optional[str] = None,
    otp_code: Optional[str] = None,
    device_name: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Authenticate with Synology DSM API v6.

    Args:
        device_id: Optional device ID to skip OTP for subsequent logins
        otp_code: Optional OTP code for first login (overrides settings.synology_otp_code)
        device_name: The name that ``device_id`` was issued for. None for a device ID
            saved by version 1.6.2 or older, which didn't store the name.

    Returns:
        Dictionary containing sid, did, synotoken, and expiry_time

    Raises:
        SynologyAuthError: DSM refused the login
        NasRequestError: the NAS couldn't be reached
    """
    settings = get_settings()
    settings.require_nas()
    global _ssl_warned
    if settings.synology_nas_url.startswith("https") and not settings.synology_ssl_verify and not _ssl_warned:
        _ssl_warned = True
        _logger.warning(
            "SSL certificate verification disabled (SYNOLOGY_SSL_VERIFY=false). "
            "Set SYNOLOGY_SSL_VERIFY=true if your NAS has a trusted certificate."
        )
    login_url = f"{settings.synology_nas_url}/webapi/entry.cgi"
    # Sent as the request body: a URL with the password in it would end up in the
    # NAS's access log and in error messages.
    login = {
        "api": "SYNO.API.Auth",
        "method": "login",
        "version": "6",
        "account": settings.synology_username,
        "passwd": settings.synology_password,
        "session": "Core",
        "format": "sid",
        "enable_syno_token": "yes"
    }

    if device_id:
        # DSM ties the device ID to the name it was issued for
        device_name = device_name or settings.synology_device_name or settings.legacy_device_name
        login["device_name"] = device_name
        login["device_id"] = device_id
    else:
        # Always try to enable device token on first login
        device_name = settings.synology_device_name or DEFAULT_DEVICE_NAME
        login["enable_device_token"] = "yes"
        login["device_name"] = device_name

        # Prefer the caller-supplied OTP; fall back to the settings value only as a
        # last resort.  SYNOLOGY_OTP_CODE is a static config knob — TOTP codes expire
        # after ~30 s so a value stored in .env will be stale on every restart after
        # the first.  Log a warning so the operator knows to remove it once the device
        # token has been established.
        # A code from the settings is only tried once: each refusal counts towards DSM
        # blocking this app's address.
        global _refused_settings_otp
        settings_otp = settings.synology_otp_code
        if settings_otp == _refused_settings_otp:
            settings_otp = None
        effective_otp = otp_code if otp_code is not None else settings_otp
        if effective_otp and otp_code is None:
            _logger.warning(
                "Using SYNOLOGY_OTP_CODE from settings for authentication. "
                "TOTP codes expire in ~30 s — this will fail on restarts after initial setup. "
                "Remove SYNOLOGY_OTP_CODE from your .env once the device token is saved."
            )

        if effective_otp:
            login["otp_code"] = effective_otp

    result = nas_request(
        requests.Session(), "post", login_url, data=login, verify=settings.synology_ssl_verify
    )

    if not result.get('success'):
        error = result.get('error')
        code = error.get('code') if isinstance(error, dict) else None
        _logger.warning("The NAS refused the login (DSM error %s)", code)
        if otp_code is None and login.get("otp_code"):
            _refused_settings_otp = login["otp_code"]
        raise SynologyAuthError(error_code=code, raw_response=result)

    data = result["data"]
    sid = data["sid"]
    # If API returns a new DID, use it. Otherwise, keep the one we used to login.
    # Some DSM versions call it device_id.
    did = data.get("did") or data.get("device_id") or device_id
    synotoken = data.get("synotoken")
    expiry_time = time.time() + settings.synology_session_expiry_secs

    save_session(sid, did, synotoken, expiry_time, device_name)

    return {
        'sid': sid,
        'did': did,
        'synotoken': synotoken,
        'expiry_time': expiry_time,
        'device_name': device_name,
    }


def is_session_valid(sid: Optional[str], synotoken: Optional[str] = None) -> bool:
    """
    Validate session by checking if SID is still valid.

    Args:
        sid: Session ID to validate (can be None if session expired but device token exists)
        synotoken: Optional SynoToken for CSRF protection

    Returns:
        True if session is valid, False if the NAS says otherwise (or if sid is None)

    Raises:
        NasRequestError: the NAS couldn't be asked. That says nothing about the
            session, and trying a new login wouldn't help.
    """
    # If sid is None, session is not valid (but device token may still exist)
    if not sid:
        return False

    settings = get_settings()
    params = {
        "api": "SYNO.Core.System",
        "method": "info",
        "version": "1",
        "_sid": sid
    }
    if synotoken:
        params["SynoToken"] = synotoken

    result = nas_request(
        requests.Session(), "get", f"{settings.synology_nas_url}/webapi/entry.cgi",
        params=params, verify=settings.synology_ssl_verify,
    )
    return bool(result.get('success', False))
