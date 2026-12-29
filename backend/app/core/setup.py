"""First-run setup functionality for web authentication."""
import os
from typing import Any, Dict, Optional

from app.core.web_auth import (
    NO_ENV_LOGIN,
    _auth_file_lock,
    delete_all_sessions,
    hash_password,
    load_web_auth,
    password_problem,
    save_web_auth,
)


def is_setup_required() -> Dict[str, Any]:
    """Check if first-run setup is required.

    Raises WebAuthFileError when a login exists but can't be read. That is not
    a first run, and the wizard must stay closed.

    Returns:
        Dict with:
        - required: bool - Whether setup is needed
        - needs_username: bool - Whether username needs to be set
        - needs_password: bool - Whether password needs to be set
        - env_username: Optional[str] - Username from env if set
    """
    env_username = os.getenv('APP_USERNAME') or None
    env_password = os.getenv('APP_PASSWORD') or None

    # If both env vars are set, no setup needed
    if env_username and env_password:
        return {
            "required": False,
            "needs_username": False,
            "needs_password": False,
            "env_username": env_username
        }

    auth_data = load_web_auth()
    if auth_data:
        return {
            "required": False,
            "needs_username": False,
            "needs_password": False,
            "env_username": auth_data.get('username')
        }

    # Setup is required - determine what's needed
    return {
        "required": True,
        "needs_username": not env_username,
        "needs_password": not env_password,
        "env_username": env_username
    }


def complete_setup(username: Optional[str], password: str) -> bool:
    """Complete first-run setup by creating admin credentials.

    Args:
        username: Username to create (if not set via env)
        password: Password to set (if not set via env)

    Returns:
        True if setup completed successfully, False if a login already exists
    """
    with _auth_file_lock:
        setup_info = is_setup_required()
        if not setup_info["required"]:
            return False

        final_username = username if setup_info["needs_username"] else setup_info["env_username"]
        final_username = (final_username or "").strip()
        if not final_username:
            raise ValueError("Username is required")

        problem = password_problem(password)
        if problem:
            raise ValueError(f"Password {problem}")

        save_web_auth(final_username, hash_password(password), NO_ENV_LOGIN)
        # Setup also runs after a password reset, which must end every old session
        delete_all_sessions()
        return True
