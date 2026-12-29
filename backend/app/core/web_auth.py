"""Web UI authentication and session management."""
import json
import logging
import secrets
import threading
import time
from typing import Any, Dict, List, Optional

import bcrypt

from app.core.config import CONFIG_DIR, DATA_DIR
from app.utils.encryption import FERNET
from app.utils.files import write_private_file

_logger = logging.getLogger(__name__)

MIN_PASSWORD_LENGTH = 8
# bcrypt only looks at the first 72 bytes. bcrypt 4 dropped the rest silently,
# bcrypt 5 raises instead.
MAX_PASSWORD_BYTES = 72

# Session storage (persisted to disk, encrypted). Requests run in a thread pool,
# so every read or change of the dict happens under the lock.
_sessions: Dict[str, Dict[str, Any]] = {}
_sessions_lock = threading.RLock()

# Rate limiting: times of recent failed attempts per IP/username
_failed_attempts: Dict[str, List[float]] = {}
_failed_attempts_lock = threading.Lock()
_MAX_TRACKED_IDENTIFIERS = 1000

# Serialises changes to the login file (setup, password change)
_auth_file_lock = threading.RLock()

# Web auth file path
WEB_AUTH_FILE = CONFIG_DIR / ".web_auth.json"
# Web sessions file path (encrypted, stored in data directory)
WEB_SESSIONS_FILE = DATA_DIR / "web_sessions.json.enc"


class WebAuthFileError(Exception):
    """The login file exists but can't be used.

    This must never be treated like a missing file: that would open the setup
    wizard and let anyone on the network choose the admin password.
    """


def _password_bytes(password: str) -> bytes:
    return password.encode('utf-8')[:MAX_PASSWORD_BYTES]


def password_problem(password: str) -> Optional[str]:
    """Return why ``password`` can't be a new password, or None when it can."""
    if not password or len(password) < MIN_PASSWORD_LENGTH:
        return f"must be at least {MIN_PASSWORD_LENGTH} characters long."
    if len(password.encode('utf-8')) > MAX_PASSWORD_BYTES:
        return f"must be at most {MAX_PASSWORD_BYTES} characters long (fewer with accents or emoji)."
    if '\x00' in password:
        return "contains a character that can't be used."
    return None


def hash_password(password: str) -> str:
    """Hash a password using bcrypt."""
    return bcrypt.hashpw(_password_bytes(password), bcrypt.gensalt()).decode('utf-8')


def verify_password(password: str, hashed: str) -> bool:
    """Verify a password against a hash."""
    try:
        return bcrypt.checkpw(_password_bytes(password), hashed.encode('utf-8'))
    except Exception:
        return False


def load_web_auth() -> Dict[str, Any]:
    """Load web authentication credentials from file.

    Returns an empty dict when no login was ever stored, and raises
    WebAuthFileError when there is a file but it is damaged or unreadable.
    """
    try:
        content = WEB_AUTH_FILE.read_bytes()
    except FileNotFoundError:
        return {}
    except OSError as exc:
        _logger.error("The web login file can't be read: %s", exc.strerror)
        raise WebAuthFileError("unreadable") from exc

    try:
        data = json.loads(content)
    except ValueError as exc:
        _logger.error("The web login file is damaged. See 'Password recovery' in the README.")
        raise WebAuthFileError("damaged") from exc
    if not isinstance(data, dict) or not data.get('username') or not data.get('password_hash'):
        _logger.error("The web login file is incomplete. See 'Password recovery' in the README.")
        raise WebAuthFileError("incomplete")
    return data


# Recorded for a login that was chosen in the setup wizard. Whatever APP_USERNAME and
# APP_PASSWORD are set to later is a change, so it takes effect.
NO_ENV_LOGIN = {"username": "", "password_hash": ""}


def save_web_auth(username: str, password_hash: str, env_login: Optional[Dict[str, str]] = None):
    """Save web authentication credentials to file.

    ``env_login`` records which APP_USERNAME/APP_PASSWORD were last taken over.
    """
    now = time.time()
    auth_data: Dict[str, Any] = {
        "username": username,
        "password_hash": password_hash,
        "created_at": now,
        "updated_at": now,
    }
    if env_login:
        auth_data["env_login"] = env_login

    # Ensure config directory exists
    CONFIG_DIR.mkdir(exist_ok=True, mode=0o755)
    write_private_file(WEB_AUTH_FILE, json.dumps(auth_data, indent=2).encode('utf-8'))


def mark_login_as_chosen_here() -> None:
    """Note in a file from 1.6.2 or older that its login didn't come from APP_PASSWORD.

    Someone who forgets the password and sets APP_PASSWORD then gets in.
    """
    try:
        with _auth_file_lock:
            stored = load_web_auth()
            if stored and "env_login" not in stored:
                save_web_auth(stored["username"], stored["password_hash"], NO_ENV_LOGIN)
    except (OSError, WebAuthFileError):
        pass  # Not needed for anything now, and reported when it is


def sync_web_auth_from_env(username: Optional[str], password: str) -> None:
    """Take over APP_USERNAME/APP_PASSWORD on first start and whenever they change.

    A password changed in the web UI must survive a restart, so the environment
    only wins when it differs from the environment login that was applied last.
    """
    try:
        with _auth_file_lock:
            _apply_env_login(username, password)
    except OSError as exc:
        # A saved login keeps working, so don't stop the app from starting
        _logger.error("The web login can't be saved in the config folder: %s", exc.strerror)


def _apply_env_login(username: Optional[str], password: str) -> None:
    is_old_default = username in (None, "admin") and password == "admin"
    try:
        stored = load_web_auth()
    except WebAuthFileError as exc:
        # Unreadable can be over in a moment, and the password in there may be newer
        if str(exc) == "unreadable" or is_old_default:
            return
        _logger.warning("Replacing the damaged web login file with APP_USERNAME and APP_PASSWORD.")
        stored = {}

    username = username or stored.get("username") or "admin"
    applied = stored.get("env_login") or {}
    if applied:
        unchanged = (
            applied.get("username") == username
            and verify_password(password, applied.get("password_hash", ""))
        )
        if unchanged:
            return

    if stored and not applied:
        # Written by version 1.6.2 or older, which didn't record the environment login.
        if stored["username"] != username or not verify_password(password, stored["password_hash"]):
            _logger.warning(
                "APP_USERNAME or APP_PASSWORD differs from the saved web login. The saved login "
                "stays in use, because it may have been changed in the web UI. From now on, "
                "changing APP_PASSWORD changes the login."
            )
        env_login = {"username": username, "password_hash": hash_password(password)}
        save_web_auth(stored["username"], stored["password_hash"], env_login)
        return
    if stored and is_old_default:
        # What the compose file of 1.6.2 sets when nobody chose anything
        _logger.warning("APP_USERNAME and APP_PASSWORD are admin/admin. The saved login stays in use.")
        return

    password_hash = hash_password(password)
    save_web_auth(username, password_hash, {"username": username, "password_hash": password_hash})
    delete_all_sessions()
    if applied:
        _logger.warning("The web login was changed to the new APP_USERNAME and APP_PASSWORD.")


def uses_default_login() -> bool:
    """True while the login is still admin/admin, the default of older compose files."""
    try:
        stored = load_web_auth()
    except WebAuthFileError:
        return False
    return stored.get("username") == "admin" and verify_password("admin", stored.get("password_hash", ""))


# Compared against when the username is wrong, so both cases take equally long.
_DUMMY_HASH = hash_password(secrets.token_urlsafe(16))


def verify_web_credentials(username: str, password: str) -> bool:
    """Verify web UI credentials."""
    auth_data = load_web_auth()
    known_user = bool(auth_data) and secrets.compare_digest(
        username.encode('utf-8'), auth_data['username'].encode('utf-8')
    )
    matches = verify_password(password, auth_data['password_hash'] if known_user else _DUMMY_HASH)
    return known_user and matches


def update_password(current_password: str, new_password: str) -> bool:
    """Update web UI password. Returns False if the current one is wrong or the new one unusable."""
    with _auth_file_lock:
        auth_data = load_web_auth()
        if not auth_data or not verify_password(current_password, auth_data['password_hash']):
            return False
        if password_problem(new_password):
            return False
        save_web_auth(auth_data['username'], hash_password(new_password), auth_data.get('env_login'))

    # Invalidate all existing sessions (force re-login)
    delete_all_sessions()
    return True


def load_web_sessions() -> Dict[str, Dict[str, Any]]:
    """Load web UI sessions from encrypted file, without the expired ones."""
    try:
        encrypted_data = WEB_SESSIONS_FILE.read_bytes()
    except FileNotFoundError:
        return {}
    except OSError as exc:
        _logger.warning("The saved web sessions can't be read: %s", exc.strerror)
        return {}
    if not encrypted_data:
        return {}

    try:
        sessions_data = json.loads(FERNET.decrypt(encrypted_data))
        now = time.time()
        return {
            session_id: info
            for session_id, info in sessions_data.items()
            if info.get('expires_at', 0) > now
        }
    except Exception:
        # Damaged, or encrypted with another key. Everyone logs in again and the
        # next login rewrites the file.
        _logger.warning("The saved web sessions can't be read. A new login is needed.")
        return {}


def save_web_sessions():
    """Save web UI sessions to encrypted file."""
    try:
        DATA_DIR.mkdir(exist_ok=True, mode=0o755)
        with _sessions_lock:
            sessions_json = json.dumps(_sessions)
            write_private_file(WEB_SESSIONS_FILE, FERNET.encrypt(sessions_json.encode('utf-8')))
    except Exception:
        # Don't fail the request: sessions keep working until the next restart
        _logger.error("Failed to save web sessions", exc_info=True)


def _drop_expired_sessions() -> None:
    """Remove expired sessions from memory. The caller holds the lock."""
    now = time.time()
    expired = [sid for sid, info in _sessions.items() if info.get('expires_at', 0) <= now]
    for session_id in expired:
        del _sessions[session_id]


def delete_all_sessions():
    """Delete all sessions (useful for password change)."""
    with _sessions_lock:
        _sessions.clear()
        save_web_sessions()


def session_lifetime(remember_me: bool) -> int:
    """How long a new session lasts, in seconds."""
    from app.core.config import get_settings
    settings = get_settings()
    return settings.app_remember_me_expiry_secs if remember_me else settings.app_session_expiry_secs


def create_session(username: str, remember_me: bool = False) -> str:
    """Create a new session and return session ID."""
    session_id = secrets.token_urlsafe(32)
    now = time.time()
    with _sessions_lock:
        _drop_expired_sessions()
        _sessions[session_id] = {
            "username": username,
            "created_at": now,
            "expires_at": now + session_lifetime(remember_me),
            "remember_me": remember_me
        }
        save_web_sessions()
    return session_id


def get_session_username(session_id: str) -> Optional[str]:
    """Get the username of a session, or None if it doesn't exist or has expired."""
    if not session_id:
        return None
    with _sessions_lock:
        session = _sessions.get(session_id)
        if session is None:
            return None
        if time.time() > session["expires_at"]:
            del _sessions[session_id]
            save_web_sessions()
            return None
        return session["username"]


def delete_session(session_id: str):
    """Delete a session."""
    with _sessions_lock:
        if _sessions.pop(session_id, None) is not None:
            save_web_sessions()


def check_rate_limit(identifier: str, allowance: int = 1) -> bool:
    """Take one of the allowed attempts for ``identifier``.

    Checking and counting happen in one step, before the password is verified.
    Counting afterwards would let a burst of parallel requests all pass the check.
    Call clear_failed_attempts after a success, or release_attempt when the
    attempt shouldn't count.

    Args:
        identifier: IP address or username to check
        allowance: How many times APP_RATE_LIMIT_MAX_ATTEMPTS to allow

    Returns:
        True if within rate limit, False if exceeded
    """
    from app.core.config import get_settings
    settings = get_settings()

    if not settings.app_rate_limit_enabled:
        return True

    now = time.time()
    window_start = now - settings.app_rate_limit_window
    with _failed_attempts_lock:
        if len(_failed_attempts) >= _MAX_TRACKED_IDENTIFIERS:
            # The key contains a username the caller picked, so forget what has aged out
            for key in [k for k, times in _failed_attempts.items() if not times or times[-1] <= window_start]:
                del _failed_attempts[key]
        recent = [t for t in _failed_attempts.get(identifier, []) if t > window_start]
        if len(recent) >= settings.app_rate_limit_max_attempts * allowance:
            _failed_attempts[identifier] = recent
            return False
        recent.append(now)
        _failed_attempts[identifier] = recent
    return True


def release_attempt(identifier: str):
    """Give back the attempt taken by check_rate_limit."""
    with _failed_attempts_lock:
        times = _failed_attempts.get(identifier)
        if times:
            times.pop()
        if not times:
            _failed_attempts.pop(identifier, None)


def clear_failed_attempts(identifier: str):
    """Clear failed attempts for an identifier (on successful login)."""
    with _failed_attempts_lock:
        _failed_attempts.pop(identifier, None)


# Load sessions from disk on module initialization, without the expired ones
_sessions.update(load_web_sessions())
