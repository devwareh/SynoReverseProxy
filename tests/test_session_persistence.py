"""Web sessions and NAS sessions on disk."""
import stat
import time
from pathlib import Path

from app.core import config, web_auth
from app.utils import encryption


def _mode(path):
    return stat.S_IMODE(Path(path).stat().st_mode)


class TestWebSessions:
    def test_a_session_survives_a_restart(self):
        session_id = web_auth.create_session("pat")
        content = web_auth.WEB_SESSIONS_FILE.read_bytes()
        assert b"pat" not in content and session_id.encode() not in content, "The file is encrypted"
        assert _mode(web_auth.WEB_SESSIONS_FILE) == 0o600
        assert web_auth.load_web_sessions()[session_id]["username"] == "pat"

    def test_expired_sessions_go_away(self, monkeypatch):
        expired = web_auth.create_session("pat")
        web_auth._sessions[expired]["expires_at"] = time.time() - 1
        assert web_auth.get_session_username(expired) is None
        assert expired not in web_auth._sessions

        expired = web_auth.create_session("pat")
        web_auth._sessions[expired]["expires_at"] = time.time() - 1
        valid = web_auth.create_session("pat")
        assert set(web_auth._sessions) == {valid}
        assert set(web_auth.load_web_sessions()) == {valid}

    def test_a_password_change_ends_all_sessions(self):
        web_auth.save_web_auth("pat", web_auth.hash_password("old password"))
        sessions = [web_auth.create_session("pat", remember_me=r) for r in (False, True)]
        assert web_auth.update_password("old password", "new password")
        assert not any(web_auth.get_session_username(s) for s in sessions)
        assert web_auth.load_web_sessions() == {}

    def test_a_damaged_file_means_no_sessions(self):
        for content in (b"", b"corrupted"):
            web_auth.WEB_SESSIONS_FILE.write_bytes(content)
            assert web_auth.load_web_sessions() == {}
        web_auth.WEB_SESSIONS_FILE.unlink()
        assert web_auth.load_web_sessions() == {}


class TestNasSession:
    def test_only_the_owner_can_read_the_files(self):
        encryption.save_session("sid", "did", "token", time.time() + 60, "name")
        assert _mode(config.SESSION_FILE) == 0o600
        assert _mode(config.KEY_FILE) == 0o600

    def test_files_of_older_versions_are_tightened(self, tmp_path):
        old = tmp_path / "old"
        old.write_text("x")
        old.chmod(0o644)
        encryption.restrict_to_owner(old)
        assert _mode(old) == 0o600

    def test_the_device_token_outlives_the_session(self):
        encryption.save_session("sid", "did", "token", time.time() - 1, "name")
        assert encryption.load_session() == {
            "sid": None, "did": "did", "synotoken": None, "expiry_time": None, "device_name": "name"
        }

    def test_a_damaged_key_is_replaced(self, monkeypatch, tmp_path):
        key_file = tmp_path / "key"
        key_file.write_bytes(b"")
        monkeypatch.setattr(encryption, "KEY_FILE", str(key_file))
        key = encryption.load_or_generate_key()
        assert encryption.load_or_generate_key() == key
        assert (tmp_path / "key.damaged").exists()
