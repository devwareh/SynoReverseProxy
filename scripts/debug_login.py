#!/usr/bin/env python3
"""Log in to the NAS the same way as the app, and show what happens.

Usage, with the environment of the backend:
    python scripts/debug_login.py             # With the saved device token, without a code
    python scripts/debug_login.py --otp CODE  # With a 2FA code; saves a new device token
"""
import argparse
import logging
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
if not (ROOT / "backend" / "config").exists():
    # start.sh was never used, so config and data are the folders of the Docker setup.
    # Without this, the app would create new ones inside backend.
    for name in ("config", "data", "logs"):
        os.environ.setdefault(f"SYNO_{name.upper()}_DIR", str(ROOT / name))

from app.core.auth import SynologyAuthError, get_new_session  # noqa: E402
from app.core.config import NasNotConfiguredError, get_settings  # noqa: E402
from app.core.nas_errors import LOGIN_ERRORS  # noqa: E402
from app.core.nas_http import NasRequestError  # noqa: E402
from app.utils.encryption import load_session  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--otp", help="current 2FA code")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")

    settings = get_settings()
    print(f"NAS:          {settings.synology_nas_url}")
    print(f"Account:      {settings.synology_username or 'not set'}")
    saved = load_session() or {}
    print(f"Device token: {'saved' if saved.get('did') else 'none'}")
    try:
        if args.otp:
            session = get_new_session(otp_code=args.otp)
        else:
            session = get_new_session(device_id=saved.get("did"), device_name=saved.get("device_name"))
    except SynologyAuthError as exc:
        known = LOGIN_ERRORS.get(exc.error_code)
        print(f"\n✗ DSM refused the login with error {exc.error_code}. {known.message if known else ''}")
        return 1
    except (NasRequestError, NasNotConfiguredError) as exc:
        print(f"\n✗ {exc}")
        return 1
    print(f"\n✓ Login works. Device token: {'yes' if session.get('did') else 'none, so 2FA is asked for each time'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
