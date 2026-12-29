"""API routes for authentication."""
import logging
from typing import Optional

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response
from pydantic import BaseModel

from app.api.dependencies import NO_LOGIN_USERNAME, SESSION_COOKIE_NAME, nas_unavailable
from app.api.dependencies import get_current_user as require_login
from app.api.saves import save_line
from app.core import nas_session
from app.core.auth import SynologyAuthError, get_new_session, is_session_valid
from app.core.config import NasNotConfiguredError, get_settings
from app.core.nas_errors import LOGIN_ERRORS
from app.core.nas_http import NasRequestError
from app.core.web_auth import (
    WebAuthFileError,
    check_rate_limit,
    clear_failed_attempts,
    create_session,
    delete_session,
    get_session_username,
    password_problem,
    release_attempt,
    session_lifetime,
    update_password,
    uses_default_login,
    verify_web_credentials,
)
from app.utils.encryption import load_session

_logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["authentication"])


def _error(status_code: int, error: str, message: str, **extra) -> HTTPException:
    return HTTPException(
        status_code=status_code,
        detail={"success": False, "error": error, "message": message, **extra}
    )


def _login_file_error() -> HTTPException:
    return _error(
        503, "Login file damaged",
        "The file with this app's login can't be read. See \"Password recovery\" in the README."
    )


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


class FirstLoginRequest(BaseModel):
    """Request model for first login endpoint."""
    otp_code: Optional[str] = None


class LoginRequest(BaseModel):
    """Request model for web UI login."""
    username: str
    password: str
    remember_me: bool = False


class ChangePasswordRequest(BaseModel):
    """Request model for password change."""
    current_password: str
    new_password: str


class SetupRequest(BaseModel):
    """Request model for first-run setup."""
    username: Optional[str] = None
    password: str
    confirm_password: str


@router.post("/first-login")
def first_login(request: FirstLoginRequest, client_request: Request, _: str = Depends(require_login)):
    """
    Perform first-time authentication with optional OTP.

    Uses the server-side NAS credentials to obtain a device token. The user has to be
    logged in to the web UI: each call can add a failed login on the NAS, which blocks
    the app's address after a few of them. Attempts are also limited per client IP.

    Handles both 2FA-enabled users (with OTP) and non-2FA users (without OTP).
    After successful login, the device token is saved for future logins.

    Args:
        request: FirstLoginRequest with optional otp_code
        client_request: Request (for client IP rate limiting)

    Returns:
        Success message with device token status
    """
    try:
        with nas_session.renew_lock:
            answer = _first_login(request, client_request)
    except (NasRequestError, NasNotConfiguredError) as exc:
        raise nas_unavailable(str(exc))
    save_line.resume()  # Changes may have been waiting for this login
    return answer


def _first_login(request: FirstLoginRequest, client_request: Request):
    # Nothing to do while the saved session still works. An account for which DSM
    # issues no device token has a session without a "did".
    existing_session = load_session()
    if existing_session and is_session_valid(existing_session.get('sid'), existing_session.get('synotoken')):
        nas_session.mark_confirmed(existing_session['sid'])
        return {
            "success": True,
            "message": "The NAS session already exists and is valid. No login needed.",
            "device_token_saved": existing_session.get('did') is not None,
            "requires_otp": False
        }

    if not request.otp_code:
        # The web UI asks on every page load. Don't let that add up to a blocked address.
        refusal = nas_session.recent_refusal_without_token()
        known = LOGIN_ERRORS.get(refusal.error_code) if refusal else None
        if known and not known.requires_otp:
            raise _error(known.http_status, known.label, known.message, requires_otp=False)

    # Rate limit by client IP to prevent OTP brute-force
    rate_limit_id = f"first_login:{_client_ip(client_request)}"
    if not check_rate_limit(rate_limit_id):
        raise _error(429, "Too many attempts", "Too many login attempts. Please try again later.", requires_otp=None)

    try:
        session_data = get_new_session(otp_code=request.otp_code)
    except (NasRequestError, NasNotConfiguredError):
        release_attempt(rate_limit_id)  # Nothing was tried on the NAS
        raise
    except SynologyAuthError as auth_err:
        error_code = auth_err.error_code
        _logger.warning(
            "/first-login NAS auth failed: code=%s otp_provided=%s",
            error_code, bool(request.otp_code),
        )

        known = LOGIN_ERRORS.get(error_code)
        if known:
            if not known.requires_otp:
                nas_session.mark_refused(auth_err)
            if error_code in (403, 406) and not request.otp_code:
                # The web UI asks without a code first, to learn whether one is needed.
                # That is no failed attempt.
                release_attempt(rate_limit_id)
            raise _error(known.http_status, known.label, known.message, requires_otp=known.requires_otp)

        if not request.otp_code:
            raise _error(
                400, "Authentication failed",
                f"Synology login failed (error code: {error_code if error_code is not None else 'unknown'}). "
                "Please verify your credentials.",
                requires_otp=None,
            )

        # Unknown error code with an OTP: retry without it.
        # Guards against OTP being sent to a non-2FA account.
        try:
            session_data = get_new_session(otp_code=None)
        except SynologyAuthError:
            raise _error(
                400, "Authentication failed",
                "Login failed with and without OTP. Please verify your credentials and OTP code if 2FA is enabled.",
                requires_otp=None,
            )

    clear_failed_attempts(rate_limit_id)
    nas_session.mark_confirmed(session_data['sid'])
    device_token_saved = session_data.get('did') is not None
    return {
        "success": True,
        "message": "First login successful. Device token saved." if device_token_saved else "First login successful.",
        "device_token_saved": device_token_saved,
        "requires_otp": False
    }


@router.post("/login")
def web_login(request: LoginRequest, response: Response, client_request: Request):
    """
    Web UI login endpoint.

    Authenticates user with username/password and creates a session.
    Sets an HTTP-only cookie with the session ID.
    """
    # The address alone isn't enough: Docker on a NAS can show every visitor with the
    # address of its gateway, and behind that the address can be made up. The two wider
    # limits hold then. The last one also keeps a flood of made-up names from using up
    # the processor.
    address, username = _client_ip(client_request), request.username[:128]
    limits = [(f"{address}:{username}", 1), (f"user:{username}", 10), (f"address:{address}", 10)]
    taken = []
    for identifier, allowance in limits:
        if not check_rate_limit(identifier, allowance):
            for other in taken:
                release_attempt(other)
            raise _error(429, "Too many attempts", "Too many failed login attempts. Please try again later.")
        taken.append(identifier)

    try:
        accepted = verify_web_credentials(request.username, request.password)
    except WebAuthFileError:
        for identifier in taken:
            release_attempt(identifier)
        raise _login_file_error()
    if not accepted:
        raise _error(401, "Invalid credentials", "Username or password is incorrect.")

    # Clear failed attempts on successful login
    clear_failed_attempts(f"{address}:{username}")
    clear_failed_attempts(f"user:{username}")
    release_attempt(f"address:{address}")

    session_id = create_session(request.username, request.remember_me)
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=session_id,
        max_age=session_lifetime(request.remember_me),
        httponly=True,
        secure=get_settings().app_use_https,  # Use secure flag if HTTPS enabled
        samesite="lax",
        path="/"
    )

    return {
        "success": True,
        "message": "Login successful",
        "username": request.username,
        "remember_me": request.remember_me,
        # The web UI asks for a new password when this is true
        "default_login": uses_default_login()
    }


@router.post("/logout")
def web_logout(request: Request, response: Response, session_id: Optional[str] = Cookie(None, alias=SESSION_COOKIE_NAME)):
    """
    Web UI logout endpoint.
    
    Deletes the session and clears the cookie.
    """
    if session_id:
        delete_session(session_id)
    
    # Clear cookie
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/",
        samesite="lax"
    )
    
    return {
        "success": True,
        "message": "Logout successful"
    }


@router.get("/me")
def get_current_user(session_id: Optional[str] = Cookie(None, alias=SESSION_COOKIE_NAME)):
    """
    Get current authenticated user info.

    Returns user info if authenticated, 401 if not.
    """
    if get_settings().app_auth_disabled:
        return {"success": True, "username": NO_LOGIN_USERNAME, "authenticated": True, "auth_disabled": True}

    username = get_session_username(session_id)
    if not username:
        raise _error(401, "Not authenticated", "No valid session found. Please log in.")

    return {
        "success": True,
        "username": username,
        "authenticated": True,
        "auth_disabled": False
    }


@router.post("/change-password")
def change_password(
    request: ChangePasswordRequest,
    client_request: Request,
    session_id: Optional[str] = Cookie(None, alias=SESSION_COOKIE_NAME)
):
    """
    Change web UI password.

    Requires authentication and current password verification.
    """
    # Verify user is authenticated
    if get_settings().app_auth_disabled:
        raise _error(400, "Login disabled", "The login is switched off (APP_DISABLE_AUTH), so there is no password.")
    if not get_session_username(session_id):
        raise _error(401, "authentication_required", "Please log in to change your password.")

    # Validate new password (8 characters min, 72 bytes max)
    problem = password_problem(request.new_password)
    if problem:
        raise _error(400, "Invalid password", f"New password {problem}")
    if request.new_password == request.current_password:
        raise _error(400, "Invalid password", "New password must be different from the current one.")

    # An open browser must not allow guessing the password
    rate_limit_id = f"change_password:{_client_ip(client_request)}"
    if not check_rate_limit(rate_limit_id):
        raise _error(429, "Too many attempts", "Too many failed attempts. Please try again later.")
    try:
        changed = update_password(request.current_password, request.new_password)
    except WebAuthFileError:
        raise _login_file_error()
    if not changed:
        raise _error(400, "Invalid password", "Current password is incorrect.")
    clear_failed_attempts(rate_limit_id)

    return {
        "success": True,
        "message": "Password changed successfully. Please log in again."
    }


@router.get("/setup/check")
def check_setup():
    """Check if first-run setup is required.

    Returns setup status and what needs to be configured.
    """
    from app.core.setup import is_setup_required

    # Takes over APP_USERNAME and APP_PASSWORD if this is the first request
    if get_settings().app_auth_disabled:
        setup_info = {"required": False, "needs_username": False, "needs_password": False}
    else:
        try:
            setup_info = is_setup_required()
        except WebAuthFileError:
            raise _login_file_error()

    answer = {
        "success": True,
        "setup_required": setup_info["required"],
        "needs_username": setup_info["needs_username"],
        "needs_password": setup_info["needs_password"],
    }
    if setup_info["required"]:
        # Only during setup: afterwards this would tell any visitor the login name
        answer["default_username"] = setup_info["env_username"] or "admin"
    return answer


@router.post("/setup/complete")
def complete_setup(request: SetupRequest):
    """Complete first-run setup by creating admin credentials.

    This endpoint is only available when setup is required.
    """
    from app.core.setup import complete_setup, is_setup_required

    if get_settings().app_auth_disabled:
        raise _error(400, "Login disabled", "The login is switched off (APP_DISABLE_AUTH).")
    try:
        setup_info = is_setup_required()
    except WebAuthFileError:
        raise _login_file_error()

    # Check if setup is actually required
    if not setup_info["required"]:
        raise _error(400, "Setup not required", "Admin account already exists.")

    if request.password != request.confirm_password:
        raise _error(400, "Password mismatch", "Passwords do not match.")
    problem = password_problem(request.password)
    if problem:
        raise _error(400, "Invalid password", f"Password {problem}")
    if setup_info["needs_username"] and len((request.username or "").strip()) < 3:
        raise _error(400, "Invalid username", "Username must be at least 3 characters long.")

    if not complete_setup(username=request.username, password=request.password):
        # Someone else finished the setup a moment earlier
        raise _error(400, "Setup not required", "Admin account already exists.")

    return {
        "success": True,
        "message": "Setup completed successfully. You can now log in."
    }
