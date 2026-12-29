"""Shared test setup.

The environment is set before anything imports the app, so tests never touch the
login, the sessions or the .env file of a real installation.
"""
import os
import sys
import tempfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
os.chdir(ROOT)  # Some tests read files of the repository

_tmp = tempfile.TemporaryDirectory(prefix="syno-tests-")
for name in ("config", "data", "logs"):
    folder = Path(_tmp.name) / name
    folder.mkdir()
    os.environ[f"SYNO_{name.upper()}_DIR"] = str(folder)
for name in list(os.environ):
    if name.startswith(("APP_", "SYNOLOGY_", "CORS_")) or name in ("ENVIRONMENT", "SYNO_SESSION_FILE", "SYNO_KEY_FILE"):
        del os.environ[name]
os.environ.update(
    # Nothing listens here; tests that need a NAS use the `nas` fixture
    SYNOLOGY_NAS_URL="http://127.0.0.1:9",
    SYNOLOGY_USERNAME="nas-user",
    SYNOLOGY_PASSWORD="nas-pa$$word&1",
)

import bcrypt  # noqa: E402

# Real password hashing is slow on purpose, which only wastes time here
_gensalt = bcrypt.gensalt
bcrypt.gensalt = lambda rounds=4, prefix=b"2b": _gensalt(4, prefix)

from fastapi.testclient import TestClient  # noqa: E402

from app.core import auth, config, nas_http, nas_session, rule_switch, web_auth  # noqa: E402
from app.api.saves import save_line  # noqa: E402
from app.main import app  # noqa: E402
from tests.fake_nas import FakeNas  # noqa: E402

WEB_USER = "pat"
WEB_PASSWORD = "correct horse"


@pytest.fixture(autouse=True)
def clean_state(monkeypatch):
    """Start every test as a fresh installation."""
    def reset():
        save_line.reset()
        for path in (web_auth.WEB_AUTH_FILE, web_auth.WEB_SESSIONS_FILE, Path(config.SESSION_FILE),
                     rule_switch.STORE_FILE):
            path.unlink(missing_ok=True)
        web_auth._sessions.clear()
        web_auth._failed_attempts.clear()
        nas_session.reset()
        monkeypatch.setattr(config, "_settings", None)
        monkeypatch.setattr(auth, "_refused_settings_otp", None)

    monkeypatch.setattr(nas_http, "CHECK_PAUSES", (0, 0, 0.5))
    monkeypatch.setattr(nas_http, "MORE_TIME_PER_RULE", 0)
    reset()
    yield
    reset()


@pytest.fixture
def anonymous():
    """A browser that isn't logged in."""
    return TestClient(app)


@pytest.fixture
def client():
    """A browser that is logged in."""
    web_auth.save_web_auth(WEB_USER, web_auth.hash_password(WEB_PASSWORD))
    client = TestClient(app)
    assert client.post("/auth/login", json={"username": WEB_USER, "password": WEB_PASSWORD}).status_code == 200
    return client


@pytest.fixture
def nas(monkeypatch):
    """A stand-in for DSM that the app is configured for but not connected to yet."""
    with FakeNas(os.environ["SYNOLOGY_USERNAME"], os.environ["SYNOLOGY_PASSWORD"]) as fake:
        monkeypatch.setenv("SYNOLOGY_NAS_URL", fake.url)
        monkeypatch.setattr(config, "_settings", None)
        yield fake


@pytest.fixture
def connected(client, nas):
    """The logged-in browser, with the app connected to the stand-in NAS."""
    assert client.post("/auth/first-login", json={}).status_code == 200
    nas.requests.clear()
    return client
