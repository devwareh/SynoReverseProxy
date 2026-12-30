"""Reading the settings."""
import pytest

from app.core import config
from app.core.config import NasNotConfiguredError, Settings


@pytest.mark.parametrize("given, used", [
    ("http://192.168.1.2:5000", "http://192.168.1.2:5000"),
    ("http://192.168.1.2:5000/", "http://192.168.1.2:5000"),
    (" 'https://nas:5001/' ", "https://nas:5001"),
    ("http:192.168.1.2:5000", "http://192.168.1.2:5000"),
    ("https:/nas:5001", "https://nas:5001"),
    ("192.168.1.2:5000", "http://192.168.1.2:5000"),
])
def test_nas_address(monkeypatch, given, used):
    monkeypatch.setenv("SYNOLOGY_NAS_URL", given)
    assert Settings().synology_nas_url == used


def test_blank_and_broken_numbers_use_the_default(monkeypatch):
    """Compose passes a blank value for every variable that isn't set."""
    monkeypatch.setenv("APP_SESSION_EXPIRY_SECS", "")
    monkeypatch.setenv("APP_RATE_LIMIT_WINDOW", "five minutes")
    monkeypatch.setenv("APP_RATE_LIMIT_MAX_ATTEMPTS", "0")
    monkeypatch.setenv("APP_RATE_LIMIT_ENABLED", "")
    settings = Settings()
    assert settings.app_session_expiry_secs == 3600
    assert settings.app_rate_limit_window == 300
    assert settings.app_rate_limit_max_attempts == 5
    assert settings.app_rate_limit_enabled is True


def test_env_file(monkeypatch, tmp_path):
    """A blank variable doesn't hide the file."""
    env_file = tmp_path / ".env"
    env_file.write_text("SYNOLOGY_PASSWORD='pa$HOME $$(id) `id`#*'\nSYNOLOGY_USERNAME=from-file\nSYNOLOGY_OTP_CODE=\n")
    monkeypatch.setenv("SYNOLOGY_PASSWORD", "")
    monkeypatch.setenv("SYNOLOGY_USERNAME", "from-environment")
    monkeypatch.setenv("SYNOLOGY_OTP_CODE", "")
    config._load_env_file(env_file)
    settings = Settings()
    assert settings.synology_password == "pa$HOME $$(id) `id`#*"
    assert settings.synology_username == "from-environment"
    assert settings.synology_otp_code is None


def test_env_file_fills_in_variables(monkeypatch, tmp_path):
    """${NAME} works as it did up to 1.6.2. Nothing is ever run."""
    env_file = tmp_path / ".env"
    env_file.write_text("NAS_IP=192.168.1.5\nSYNOLOGY_NAS_URL=http://${NAS_IP}:${NAS_PORT}\nSYNOLOGY_PASSWORD='$(id)${NAS_IP}'\n")
    monkeypatch.setenv("NAS_PORT", "5000")
    monkeypatch.setenv("NAS_IP", "")
    monkeypatch.setenv("SYNOLOGY_NAS_URL", "")
    monkeypatch.setenv("SYNOLOGY_PASSWORD", "")
    config._load_env_file(env_file)
    settings = Settings()
    assert settings.synology_nas_url == "http://192.168.1.5:5000"
    assert settings.synology_password == "$(id)192.168.1.5", "Also in single quotes"


def test_missing_nas_login(monkeypatch):
    monkeypatch.delenv("SYNOLOGY_USERNAME")
    with pytest.raises(NasNotConfiguredError, match="SYNOLOGY_USERNAME in"):
        Settings().require_nas()


def test_version_comes_from_the_docker_build(monkeypatch):
    from app.core import version

    expected = open("VERSION").read().strip()
    assert version._read_version() == expected
    monkeypatch.setenv("APP_VERSION", "9.9.9")
    assert version._read_version() == "9.9.9"
