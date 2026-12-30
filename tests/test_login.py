"""Logging in to the web UI."""
import threading
import time

import pytest
from fastapi.testclient import TestClient

from app.core import config, web_auth
from app.main import app
from tests.conftest import WEB_PASSWORD, WEB_USER


def _login(client, username=WEB_USER, password=WEB_PASSWORD, **extra):
    return client.post("/auth/login", json={"username": username, "password": password, **extra})


@pytest.fixture
def with_login():
    web_auth.save_web_auth(WEB_USER, web_auth.hash_password(WEB_PASSWORD))


@pytest.mark.usefixtures("with_login")
class TestLogin:
    def test_right_and_wrong_credentials(self, anonymous):
        assert anonymous.get("/auth/me").status_code == 401
        wrong_password = _login(anonymous, password="nope")
        wrong_user = _login(anonymous, username="nobody")
        assert wrong_password.status_code == wrong_user.status_code == 401
        assert wrong_password.json() == wrong_user.json(), "The answer must not tell which one was wrong"

        assert _login(anonymous).status_code == 200
        assert anonymous.get("/auth/me").json()["username"] == WEB_USER

    def test_logout_ends_the_session(self, anonymous):
        _login(anonymous)
        cookie = anonymous.cookies["web_session_id"]
        anonymous.post("/auth/logout")
        anonymous.cookies.set("web_session_id", cookie)
        assert anonymous.get("/auth/me").status_code == 401

    def test_session_length_comes_from_the_settings(self, anonymous, monkeypatch):
        monkeypatch.setenv("APP_SESSION_EXPIRY_SECS", "120")
        monkeypatch.setenv("APP_REMEMBER_ME_EXPIRY_SECS", "7200")
        assert "Max-Age=120;" in _login(anonymous).headers["set-cookie"]
        assert "Max-Age=7200;" in _login(anonymous, remember_me=True).headers["set-cookie"]
        ends = sorted(s["expires_at"] - time.time() for s in web_auth._sessions.values())
        assert ends == pytest.approx([120, 7200], abs=5)

    @pytest.mark.parametrize("https", [False, True])
    def test_the_cookie_is_protected(self, anonymous, monkeypatch, https):
        monkeypatch.setenv("APP_USE_HTTPS", str(https))
        monkeypatch.setattr(config, "_settings", None)
        web_auth.save_web_auth(WEB_USER, web_auth.hash_password(WEB_PASSWORD))
        answer = anonymous.post("/auth/login", json={"username": WEB_USER, "password": WEB_PASSWORD})
        flags = {part.strip().lower() for part in answer.headers["set-cookie"].split(";")}
        assert {"httponly", "samesite=lax", "path=/"} <= flags
        assert ("secure" in flags) is https

    def test_works_without_nas_settings(self, anonymous, monkeypatch):
        """A missing NAS password must show up as a message in the UI, not as a failed login."""
        monkeypatch.delenv("SYNOLOGY_PASSWORD")
        monkeypatch.setattr(config, "_settings", None)
        assert _login(anonymous).status_code == 200
        answer = anonymous.get("/rules")
        assert answer.status_code == 502
        assert "SYNOLOGY_PASSWORD" in answer.json()["detail"]["message"]


@pytest.mark.usefixtures("with_login")
class TestRateLimit:
    def test_locks_after_five_wrong_passwords(self, anonymous):
        codes = [_login(anonymous, password="nope").status_code for _ in range(6)]
        assert codes == [401] * 5 + [429]
        assert _login(anonymous).status_code == 429

    @pytest.mark.parametrize("same_name", [True, False])
    def test_made_up_addresses_or_names_dont_help(self, monkeypatch, same_name):
        """Behind Docker's gateway, a visitor can claim any address."""
        web_auth.save_web_auth(WEB_USER, web_auth.hash_password(WEB_PASSWORD))
        codes = []
        for number in range(60):
            address = f"10.0.0.{number}" if same_name else "10.0.0.1"
            visitor = TestClient(app, client=(address, 1))
            name = WEB_USER if same_name else f"name{number}"
            codes.append(visitor.post("/auth/login", json={"username": name, "password": "wrong"}).status_code)
        assert codes == [401] * 50 + [429] * 10

    def test_a_success_clears_the_count(self, anonymous):
        for _ in range(4):
            _login(anonymous, password="nope")
        assert _login(anonymous).status_code == 200
        assert _login(anonymous, password="nope").status_code == 401

    def test_a_burst_gets_no_extra_guesses(self, monkeypatch):
        """All attempts arrive before the first password check is done."""
        guesses = 20
        everyone_ready = threading.Barrier(guesses)
        allowed = []

        def attempt():
            everyone_ready.wait()
            allowed.append(web_auth.check_rate_limit("1.2.3.4:pat"))

        threads = [threading.Thread(target=attempt) for _ in range(guesses)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        assert allowed.count(True) == 5

    def test_made_up_usernames_dont_fill_the_memory(self, monkeypatch):
        now = time.time()
        monkeypatch.setattr(web_auth.time, "time", lambda: now)
        for n in range(1500):
            web_auth.check_rate_limit(f"old:{n}")
        monkeypatch.setattr(web_auth.time, "time", lambda: now + 1000)
        web_auth.check_rate_limit("new")
        assert len(web_auth._failed_attempts) == 1


class TestPasswordRules:
    @pytest.mark.parametrize("password, problem", [
        ("short", "at least 8"),
        ("x" * 73, "at most 72"),
        ("\u00e9" * 40, "at most 72"),  # 80 bytes
        ("null\x00byte", "can't be used"),
        ("just fine!", None),
        ("x" * 72, None),
    ])
    def test_new_passwords(self, password, problem):
        found = web_auth.password_problem(password)
        assert found is None if problem is None else problem in found

    def test_a_long_password_saved_by_an_older_version_still_works(self):
        """bcrypt 4 cut passwords at 72 bytes without saying so."""
        old_hash = web_auth.bcrypt.hashpw(b"x" * 72, web_auth.bcrypt.gensalt()).decode()
        assert web_auth.verify_password("x" * 100, old_hash)

    def test_change_password(self, client):
        def change(current, new):
            return client.post("/auth/change-password", json={"current_password": current, "new_password": new})

        assert change(WEB_PASSWORD, "x" * 100).status_code == 400
        assert change(WEB_PASSWORD, WEB_PASSWORD).status_code == 400
        assert change("wrong", "a new password").status_code == 400
        assert change(WEB_PASSWORD, "a new password").status_code == 200
        assert client.get("/auth/me").status_code == 401, "Every session ends with the old password"
        assert _login(client, password="a new password").status_code == 200

    def test_guessing_the_current_password_is_limited(self, client):
        codes = [
            client.post("/auth/change-password", json={"current_password": f"guess {n}", "new_password": "a new one"})
            .status_code for n in range(6)
        ]
        assert codes == [400] * 5 + [429]


class TestLoginSwitchedOff:
    """APP_DISABLE_AUTH, for people who rely on an access control profile (issue 15)."""

    @pytest.fixture(autouse=True)
    def switched_off(self, monkeypatch):
        monkeypatch.setenv("APP_DISABLE_AUTH", "true")
        monkeypatch.setattr(config, "_settings", None)

    def test_no_login_and_no_setup(self, anonymous, nas):
        assert anonymous.get("/auth/setup/check").json()["setup_required"] is False
        assert anonymous.get("/auth/me").json()["auth_disabled"] is True
        assert anonymous.post("/auth/first-login", json={}).status_code == 200
        assert anonymous.get("/rules").status_code == 200

    def test_other_websites_cant_send_commands(self, anonymous, nas):
        anonymous.post("/auth/first-login", json={})
        assert anonymous.get("/rules", headers={"Origin": "https://evil.example"}).status_code == 403
        assert anonymous.get("/rules", headers={"Origin": "http://testserver:8889"}).status_code == 200


    def test_a_website_cant_pretend_to_be_the_app(self, anonymous, nas, monkeypatch):
        """DNS rebinding: its own name leads to the address of the app."""
        site = {"Host": "evil.example:8889", "Origin": "http://evil.example:8889"}
        assert anonymous.get("/rules", headers=site).status_code == 403
        assert anonymous.get("/rules", headers={"Host": "evil.example"}).status_code == 403
        assert nas.requests == []
        for host in ("192.168.1.2:8889", "nas.local:8889", "nas:8889", "localhost:8889"):
            assert anonymous.get("/rules", headers={"Host": host}).status_code == 401, "Reaches the NAS check"
        monkeypatch.setenv("CORS_ORIGINS", "no-scheme.example.com")
        assert anonymous.get("/rules", headers={"Host": "nas:8889", "Origin": "null"}).status_code == 403
        monkeypatch.setenv("CORS_ORIGINS", "https://proxy.example.com")
        assert anonymous.get("/rules", headers={"Host": "proxy.example.com"}).status_code == 401


def test_a_blank_password_doesnt_switch_the_login_off(anonymous, monkeypatch):
    monkeypatch.setenv("APP_USERNAME", "")
    monkeypatch.setenv("APP_PASSWORD", "")
    monkeypatch.setattr(config, "_settings", None)
    assert anonymous.get("/auth/setup/check").json()["setup_required"] is True
    assert anonymous.get("/rules").status_code == 401
