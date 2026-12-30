"""Secrets must not reach the browser or the logs."""
import logging

import pytest
import requests

from app.core import logs
from app.utils.redact import RedactingFormatter, redact

URL_ERROR = (
    "HTTPConnectionPool(host='192.168.1.2', port=5000): Max retries exceeded with url: "
    "/webapi/entry.cgi?api=SYNO.API.Auth&account=boss&passwd=hunter2%26&otp_code=123456"
    "&_sid=SECRETSID&SynoToken=SECRETTOKEN&device_id=SECRETDID (Caused by X)"
)
SECRETS = ("boss", "hunter2", "123456", "SECRETSID", "SECRETTOKEN", "SECRETDID")


def test_redact():
    cleaned = redact(URL_ERROR)
    assert not any(secret in cleaned for secret in SECRETS)
    assert "192.168.1.2" in cleaned and "api=SYNO.API.Auth" in cleaned, "The useful part stays"
    assert redact("https://user:pw@nas:5001/") == "https://***@nas:5001/"


def test_tracebacks_in_the_log_are_redacted():
    formatter = RedactingFormatter(logging.Formatter("%(message)s"))
    try:
        raise requests.ConnectionError(URL_ERROR)
    except requests.ConnectionError as exc:
        record = logging.LogRecord("app", logging.ERROR, "", 0, "failed: %s", (exc,), (type(exc), exc, exc.__traceback__))
    output = formatter.format(record)
    assert "Traceback" in output
    assert not any(secret in output for secret in SECRETS)


@pytest.mark.parametrize("method, path, body", [
    ("get", "/rules", None),
    ("get", "/rules/some-id", None),
    ("get", "/rules/export", None),
    ("get", "/acl", None),
    ("post", "/rules/import", {"rules": [{"description": "x"}]}),
    ("post", "/rules/bulk-delete", ["some-id"]),
    ("post", "/auth/first-login", {}),
])
def test_no_request_reveals_the_error_text(connected, nas, monkeypatch, caplog, method, path, body):
    def fail(*_, **__):
        raise requests.ConnectionError(URL_ERROR)

    monkeypatch.setattr(requests.Session, "request", fail)
    answer = connected.request(method.upper(), path, **({"json": body} if body is not None else {}))
    assert answer.status_code in (502, 504)
    assert not any(secret in answer.text for secret in SECRETS)
    assert "192.168.1.2" not in answer.text
    assert not any(secret in caplog.text for secret in SECRETS)


def test_a_bug_in_the_app_gives_a_plain_answer(connected, monkeypatch):
    from fastapi.testclient import TestClient

    def broken(self):
        raise RuntimeError("internal detail")

    monkeypatch.setattr("app.core.synology.SynoReverseProxyManager.list_rules", broken)
    browser = TestClient(connected.app, raise_server_exceptions=False, cookies=connected.cookies)
    answer = browser.get("/rules")
    assert answer.status_code == 500
    assert "message" in answer.json()["detail"]
    assert "internal detail" not in answer.text


def test_the_log_file_gets_the_messages(monkeypatch, tmp_path):
    app_logger = logging.getLogger("app")
    monkeypatch.setattr(app_logger, "handlers", [])
    monkeypatch.setattr(app_logger, "propagate", True)
    monkeypatch.setattr(logs, "LOGS_DIR", tmp_path)
    monkeypatch.setenv("LOG_LEVEL", "nonsense")
    logs.configure_logging()
    logging.getLogger("app.test").info("hello passwd=hunter2")
    content = (tmp_path / "backend.log").read_text()
    assert "hello" in content and "hunter2" not in content
    for handler in app_logger.handlers:
        handler.close()
