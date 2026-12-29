"""First setup, the login from the environment, and the login file."""
import json
import stat

import pytest
import yaml

from app.core import config, web_auth
from app.core.setup import complete_setup, is_setup_required


def _restart(monkeypatch, username=None, password=None):
    """Start the app again with these variables."""
    for name, value in (("APP_USERNAME", username), ("APP_PASSWORD", password)):
        if value is None:
            monkeypatch.delenv(name, raising=False)
        else:
            monkeypatch.setenv(name, value)
    monkeypatch.setattr(config, "_settings", None)
    return config.get_settings()


class TestSetup:
    def test_first_visit(self, anonymous):
        check = anonymous.get("/auth/setup/check").json()
        assert check["setup_required"] and check["needs_username"]
        assert check["default_username"] == "admin"

        def complete(**changes):
            body = {"username": "pat", "password": "long enough", "confirm_password": "long enough", **changes}
            return anonymous.post("/auth/setup/complete", json=body)

        assert complete(confirm_password="different").status_code == 400
        assert complete(username=" a ").status_code == 400
        assert complete(password="x" * 100, confirm_password="x" * 100).status_code == 400
        # The login page trims the name, so a trailing blank must not be stored
        assert complete(username=" pat ").status_code == 200
        assert web_auth.verify_web_credentials("pat", "long enough")
        assert complete().status_code == 400, "A second setup must not replace the login"

    def test_later_visits_dont_reveal_the_username(self, client):
        client.cookies.clear()
        assert "pat" not in client.get("/auth/setup/check").text

    def test_only_a_username_in_the_environment(self, monkeypatch):
        monkeypatch.setenv("APP_USERNAME", "chris")
        assert is_setup_required() == {
            "required": True, "needs_username": False, "needs_password": True, "env_username": "chris"
        }
        assert complete_setup(None, "long enough")
        assert web_auth.verify_web_credentials("chris", "long enough")


class TestDamagedLoginFile:
    """A file that can't be read must not look like a first start."""

    @pytest.mark.parametrize("content", [b"", b"{", b"[]", b'{"username": "pat"}'])
    def test_setup_stays_closed(self, anonymous, content):
        web_auth.WEB_AUTH_FILE.write_bytes(content)
        assert anonymous.get("/auth/setup/check").status_code == 503
        answer = anonymous.post("/auth/setup/complete", json={
            "username": "attacker", "password": "long enough", "confirm_password": "long enough"
        })
        assert answer.status_code == 503
        assert web_auth.WEB_AUTH_FILE.read_bytes() == content
        login = anonymous.post("/auth/login", json={"username": "pat", "password": "x"})
        assert login.status_code == 503
        assert "Password recovery" in login.json()["detail"]["message"]

    def test_a_login_from_the_environment_repairs_it(self, monkeypatch):
        web_auth.WEB_AUTH_FILE.write_bytes(b"")
        _restart(monkeypatch, "pat", "from the env")
        assert web_auth.verify_web_credentials("pat", "from the env")

    def test_a_full_disk_keeps_the_old_file(self, monkeypatch):
        web_auth.save_web_auth("pat", "hash")
        before = web_auth.WEB_AUTH_FILE.read_bytes()

        def disk_full(_):
            raise OSError(28, "No space left on device")

        monkeypatch.setattr("app.utils.files.os.fsync", disk_full)
        with pytest.raises(OSError):
            web_auth.save_web_auth("pat", "other")
        assert web_auth.WEB_AUTH_FILE.read_bytes() == before
        assert not list(web_auth.CONFIG_DIR.glob("*.tmp")), "No half-written copy stays behind"

    def test_only_the_owner_can_read_it(self):
        web_auth.save_web_auth("pat", "hash")
        assert stat.S_IMODE(web_auth.WEB_AUTH_FILE.stat().st_mode) == 0o600


class TestLoginFromTheEnvironment:
    def test_first_start_and_later_changes(self, monkeypatch):
        _restart(monkeypatch, "pat", "first password")
        assert web_auth.verify_web_credentials("pat", "first password")
        session = web_auth.create_session("pat")

        _restart(monkeypatch, "pat", "first password")
        assert web_auth.get_session_username(session), "An ordinary restart keeps everyone logged in"

        _restart(monkeypatch, "chris", "second password")
        assert web_auth.verify_web_credentials("chris", "second password")
        assert not web_auth.verify_web_credentials("pat", "first password")
        assert not web_auth.get_session_username(session)

    def test_a_password_changed_in_the_ui_survives_a_restart(self, monkeypatch):
        _restart(monkeypatch, "pat", "from the env")
        assert web_auth.update_password("from the env", "changed in the ui")
        _restart(monkeypatch, "pat", "from the env")
        assert web_auth.verify_web_credentials("pat", "changed in the ui")

    def test_upgrade_keeps_the_saved_login(self, monkeypatch):
        """Files from 1.6.2 don't say where the login came from."""
        web_auth.WEB_AUTH_FILE.write_text(json.dumps({
            "username": "pat", "password_hash": web_auth.hash_password("saved password"),
            "created_at": 1.0, "updated_at": 1.0,
        }))
        _restart(monkeypatch, "pat", "something else")
        assert web_auth.verify_web_credentials("pat", "saved password")
        # From here on a change of the variable counts
        _restart(monkeypatch, "pat", "changed again")
        assert web_auth.verify_web_credentials("pat", "changed again")

    def test_a_password_set_after_the_setup_page_counts(self, monkeypatch):
        """Someone who forgot the password sets APP_PASSWORD."""
        complete_setup("pat", "forgotten one")
        _restart(monkeypatch, "pat", "from the env")
        assert web_auth.verify_web_credentials("pat", "from the env")

    @pytest.mark.parametrize("old_version", [True, False])
    def test_only_a_password_keeps_the_username(self, monkeypatch, old_version):
        if old_version:  # A file from 1.6.2 that has run without APP_PASSWORD since
            web_auth.save_web_auth("pat", web_auth.hash_password("forgotten one"))
            _restart(monkeypatch)
        else:
            complete_setup("pat", "forgotten one")
        _restart(monkeypatch, None, "from the env")
        assert web_auth.verify_web_credentials("pat", "from the env")
        _restart(monkeypatch, None, "from the env")
        assert web_auth.verify_web_credentials("pat", "from the env")

    def test_the_old_default_never_replaces_a_login(self, monkeypatch):
        """The compose file of 1.6.2 passes admin/admin when nobody chose anything."""
        complete_setup("pat", "long enough")
        _restart(monkeypatch, "admin", "admin")
        assert web_auth.verify_web_credentials("pat", "long enough")

        web_auth.WEB_AUTH_FILE.write_bytes(b"{")
        _restart(monkeypatch, "admin", "admin")
        assert web_auth.WEB_AUTH_FILE.read_bytes() == b"{", "Stays locked"

    def test_an_unreadable_file_isnt_replaced(self, monkeypatch):
        web_auth.save_web_auth("pat", "hash")
        before = web_auth.WEB_AUTH_FILE.read_bytes()

        def denied(_):
            raise web_auth.WebAuthFileError("unreadable")

        with monkeypatch.context() as patch:
            patch.setattr(web_auth, "load_web_auth", lambda: denied(None))
            _restart(patch, "pat", "from the env")
        assert web_auth.WEB_AUTH_FILE.read_bytes() == before

    def test_a_read_only_config_folder_doesnt_stop_the_start(self, monkeypatch):
        web_auth.WEB_AUTH_FILE.write_text(json.dumps({
            "username": "pat", "password_hash": web_auth.hash_password("saved password")
        }))

        def read_only(*_):
            raise PermissionError(13, "Permission denied")

        monkeypatch.setattr(web_auth, "write_private_file", read_only)
        _restart(monkeypatch, "admin", "admin")
        assert web_auth.verify_web_credentials("pat", "saved password")

    def test_a_reset_ends_the_old_sessions(self, monkeypatch):
        session = web_auth.create_session("pat", remember_me=True)
        complete_setup("pat", "long enough")
        assert web_auth.get_session_username(session) is None

    def test_upgrade_without_variables(self, monkeypatch):
        web_auth.WEB_AUTH_FILE.write_text(json.dumps({
            "username": "pat", "password_hash": web_auth.hash_password("saved password")
        }))
        _restart(monkeypatch)
        assert not is_setup_required()["required"]
        assert web_auth.verify_web_credentials("pat", "saved password")


class TestDefaultLogin:
    def test_compose_file_has_no_default_login(self):
        environment = yaml.safe_load(open("docker-compose.yml"))["services"]["backend"]["environment"]
        assert "APP_USERNAME=${APP_USERNAME:-}" in environment
        assert "APP_PASSWORD=${APP_PASSWORD:-}" in environment

    def test_an_installation_that_still_has_admin_admin_is_warned(self, anonymous):
        web_auth.save_web_auth("admin", web_auth.hash_password("admin"))
        answer = anonymous.post("/auth/login", json={"username": "admin", "password": "admin"})
        assert answer.json()["default_login"] is True
        web_auth.save_web_auth("admin", web_auth.hash_password("something else"))
        answer = anonymous.post("/auth/login", json={"username": "admin", "password": "something else"})
        assert answer.json()["default_login"] is False
