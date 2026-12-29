"""Encryption utilities for session management."""
import json
import logging
import os
import time
from typing import Any, Dict, Optional

from cryptography.fernet import Fernet

from app.core.config import KEY_FILE, SESSION_FILE
from app.utils.files import restrict_to_owner, write_private_file

_logger = logging.getLogger(__name__)


def load_or_generate_key() -> bytes:
    """Load the existing encryption key or generate a new one.

    A key file that isn't a valid key (for example an empty one after a full
    disk) is set aside and replaced. The sessions encrypted with it can't be read
    any more either way, and the app would otherwise not start at all.
    """
    if os.path.exists(KEY_FILE):
        with open(KEY_FILE, 'rb') as f:
            key = f.read().strip()
        try:
            Fernet(key)
        except ValueError:
            _logger.error(
                "The encryption key file is damaged. A new key is being created, "
                "so everyone has to log in again."
            )
            os.replace(KEY_FILE, f"{KEY_FILE}.damaged")
        else:
            restrict_to_owner(KEY_FILE)
            return key
    key = Fernet.generate_key()
    write_private_file(KEY_FILE, key)
    return key


# Initialize Fernet with the key
FERNET = Fernet(load_or_generate_key())
# Files written by older versions could be read by every user on the NAS.
restrict_to_owner(SESSION_FILE)


def save_session(
    sid: str,
    did: Optional[str],
    synotoken: Optional[str],
    expiry_time: float,
    device_name: Optional[str] = None,
):
    """Save session data including SID, device ID, and SynoToken.

    ``device_name`` is the name the device ID was issued for. DSM ties the two
    together, so later logins have to send the same name.
    """
    data = {
        'sid': sid,
        'did': did,
        'synotoken': synotoken,
        'expiry_time': expiry_time,
        'device_name': device_name,
    }
    write_private_file(SESSION_FILE, FERNET.encrypt(json.dumps(data).encode('utf-8')))


def load_session() -> Optional[Dict[str, Any]]:
    """Load session data including SID, device ID, and SynoToken.

    Even if the session expires, the device_id (DID) is preserved
    so it can be used to get a new session without OTP.
    """
    if not os.path.exists(SESSION_FILE):
        return None
    try:
        with open(SESSION_FILE, 'rb') as f:
            decrypted = FERNET.decrypt(f.read())
        data = json.loads(decrypted)
        sid = data.get('sid')
        did = data.get('did')  # Extract device_id - this is permanent
        synotoken = data.get('synotoken')
        expiry = data.get('expiry_time')
        device_name = data.get('device_name')

        # Check if session is valid
        is_valid = sid and (not expiry or time.time() <= expiry)

        if is_valid:
            # Session is valid, return everything
            return {
                'sid': sid,
                'did': did,
                'synotoken': synotoken,
                'expiry_time': expiry,
                'device_name': device_name,
            }
        elif did:
            # Session expired but we have device_id - preserve it for OTP-less login
            return {
                'sid': None,
                'did': did,
                'synotoken': None,
                'expiry_time': None,
                'device_name': device_name,
            }
        else:
            # No valid session and no device_id
            return None
    except Exception as exc:
        _logger.warning("The saved NAS session can't be read (%s). A new login is needed.", type(exc).__name__)
        return None
