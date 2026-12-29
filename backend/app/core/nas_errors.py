"""Meaning of the error codes that DSM returns."""
from typing import Any, Dict, NamedTuple, Optional


class LoginError(NamedTuple):
    http_status: int
    label: str
    message: str
    requires_otp: bool


# Reference: DSM Login Web API Guide (codes 400-410)
LOGIN_ERRORS: Dict[int, LoginError] = {
    400: LoginError(401, "Invalid credentials",
                    "Username or password is incorrect. Please check your credentials.", False),
    401: LoginError(401, "Account disabled",
                    "This account has been disabled. Please contact your administrator.", False),
    402: LoginError(403, "Permission denied",
                    "This account does not have permission to access the API.", False),
    403: LoginError(400, "2FA authentication required",
                    "Your account requires 2-factor authentication. Please provide an OTP code.", True),
    404: LoginError(400, "Invalid OTP code",
                    "The provided OTP code is incorrect or expired. Please generate a new OTP code and try again.",
                    True),
    406: LoginError(400, "2FA authentication required",
                    "Your account requires 2-factor authentication. Please provide an OTP code.", True),
    407: LoginError(403, "IP blocked",
                    "The NAS has blocked this app's IP address after too many failed logins. Remove it in DSM "
                    "under Control Panel > Security > Protection, and check the username and password.", False),
    408: LoginError(401, "Password expired",
                    "Your password has expired and cannot be changed through this interface. "
                    "Please contact your administrator.", False),
    409: LoginError(401, "Password expired",
                    "Your password has expired. Please change it through DSM before using this application.", False),
    410: LoginError(401, "Password change required",
                    "You must change your password through DSM before using this application.", False),
}

# The session is gone: timed out, replaced by another login, or unknown
SESSION_ERRORS = frozenset({106, 107, 119})

# Reference: DSM's list of common error codes
_COMMON_ERRORS = {
    102: "This DSM version doesn't offer the function that is needed.",
    103: "This DSM version doesn't offer the function that is needed.",
    104: "This DSM version doesn't offer the function that is needed.",
    105: "The NAS account isn't allowed to do this. It has to be a DSM administrator.",
    106: "The NAS session timed out. Please try again.",
    107: "The NAS session was ended by another login. Please try again.",
    119: "The NAS session is no longer valid. Please try again.",
}


def error_code(result: Any) -> Optional[int]:
    """The code in a ``{"success": false, "error": {"code": n}}`` answer."""
    error = result.get("error") if isinstance(result, dict) else None
    code = error.get("code") if isinstance(error, dict) else error
    return code if isinstance(code, int) else None


def nas_error_detail(result: Any, action: str) -> Dict[str, Any]:
    """Describe a refused request. ``action`` completes "The NAS refused to ..."."""
    code = error_code(result)
    message = _COMMON_ERRORS.get(code)
    if message is None:
        message = f"The NAS refused to {action} (DSM error {code if code is not None else 'unknown'})."
    return {"error": "nas_error", "code": code, "message": message}
