"""Connecting to the NAS: login, session renewal and what the user is told."""
import socket
from concurrent.futures import ThreadPoolExecutor

import pytest
import requests

from app.core import config, nas_session
from app.core.nas_http import NasRequestError, _explain, nas_request
from app.utils.encryption import load_session, save_session

PASSWORD = "nas-pa$$word&1"


def _message(response):
    return response.json()["detail"]["message"]


def _expire_session(nas):
    """What a restart of the NAS does."""
    nas.sessions.clear()


class TestFirstLogin:
    def test_only_for_logged_in_users(self, anonymous, nas):
        assert anonymous.post("/auth/first-login", json={}).status_code == 401
        assert nas.requests == []

    def test_the_password_isnt_part_of_the_address(self, client, nas):
        assert client.post("/auth/first-login", json={}).status_code == 200
        (http_method, _, _, query, body), = nas.logins
        assert http_method == "POST"
        assert query == {}
        assert body["passwd"] == PASSWORD

    def test_account_with_2fa(self, client, nas):
        nas.otp = "123456"
        for _ in range(8):  # The UI asks without a code on each page load, which must not lock anyone out
            answer = client.post("/auth/first-login", json={})
            assert answer.status_code == 400 and answer.json()["detail"]["requires_otp"] is True
        assert client.post("/auth/first-login", json={"otp_code": "000000"}).status_code == 400
        assert client.post("/auth/first-login", json={"otp_code": "123456"}).json()["device_token_saved"] is True

    def test_wrong_codes_are_limited(self, client, nas):
        nas.otp = "123456"
        codes = [client.post("/auth/first-login", json={"otp_code": "000000"}).status_code for _ in range(6)]
        assert codes == [400] * 5 + [429]

    @pytest.mark.parametrize("code, text", [(400, "incorrect"), (402, "permission"), (407, "blocked")])
    def test_other_problems_arent_called_2fa(self, client, nas, code, text):
        """Issues 13 and 14: people without 2FA were asked for a code."""
        nas.login_error = code
        answer = client.post("/auth/first-login", json={})
        assert answer.json()["detail"]["requires_otp"] is False
        assert text in _message(answer)

    def test_an_old_code_in_the_settings_is_tried_once(self, client, nas, monkeypatch):
        nas.otp = "123456"
        monkeypatch.setenv("SYNOLOGY_OTP_CODE", "999999")
        monkeypatch.setattr(config, "_settings", None)
        for _ in range(8):
            assert client.post("/auth/first-login", json={}).json()["detail"]["requires_otp"] is True
        assert [login[4].get("otp_code") for login in nas.logins] == ["999999"] + [None] * 7
        assert client.post("/auth/first-login", json={"otp_code": "123456"}).status_code == 200

    def test_page_loads_dont_repeat_a_refused_login(self, client, nas):
        nas.login_error = 400
        answers = [client.post("/auth/first-login", json={}) for _ in range(5)]
        assert {a.status_code for a in answers} == {401}
        assert len(nas.logins) == 1

    def test_no_second_login_while_the_session_works(self, client, nas):
        nas.issue_device_ids = False  # Some accounts get no device token
        assert client.post("/auth/first-login", json={}).status_code == 200
        assert client.post("/auth/first-login", json={}).status_code == 200
        assert len(nas.logins) == 1


class TestRenewal:
    def test_nothing_reaches_the_nas_for_strangers(self, connected, nas, anonymous):
        for path in ("/rules", "/acl", "/rules/export"):
            answer = anonymous.get(path)
            assert answer.status_code == 401
            assert "requires_first_login" not in answer.json()["detail"]
        assert nas.requests == []

    def test_the_session_check_isnt_repeated_for_every_request(self, connected, nas):
        for _ in range(5):
            assert connected.get("/rules").status_code == 200
        assert nas.calls("SYNO.Core.System", "info") == []

    def test_a_lost_session_is_renewed_on_the_fly(self, connected, nas):
        nas.otp = "123456"  # The device token makes the code unnecessary
        nas.add_rule()
        _expire_session(nas)
        answer = connected.get("/rules")
        assert answer.status_code == 200
        assert len(answer.json()["data"]["entries"]) == 1

    def test_requests_at_the_same_time_renew_once(self, connected, nas):
        _expire_session(nas)
        nas_session.reset()
        with ThreadPoolExecutor(6) as pool:
            codes = list(pool.map(lambda _: connected.get("/rules").status_code, range(6)))
        assert codes == [200] * 6
        assert len(nas.logins) == 1

    def test_the_device_name_stays_the_same(self, connected, nas, monkeypatch):
        """In Docker the hostname is the container ID and changes with every update."""
        nas.otp = "123456"
        _expire_session(nas)
        nas_session.reset()
        monkeypatch.setattr(socket, "gethostname", lambda: "another-container")
        monkeypatch.setattr(config, "_settings", None)
        assert connected.get("/rules").status_code == 200

    def test_a_token_from_an_older_version_uses_the_hostname(self, client, nas, monkeypatch):
        nas.otp = "123456"
        nas.devices["old-did"] = "old-container"
        save_session("gone", "old-did", None, 0)
        monkeypatch.setattr(socket, "gethostname", lambda: "old-container")
        monkeypatch.setattr(config, "_settings", None)
        assert client.get("/rules").status_code == 200
        assert load_session()["device_name"] == "old-container"

    def test_a_rejected_token_asks_for_a_new_login(self, connected, nas):
        nas.otp = "123456"
        nas.devices.clear()
        _expire_session(nas)
        nas_session.reset()
        answer = connected.get("/rules")
        assert answer.status_code == 401
        assert answer.json()["detail"]["requires_first_login"] is True

    def test_a_token_that_dsm_refuses_with_400_is_replaced(self, connected, nas):
        """The same page load asks for the rules, and then logs in without the token."""
        nas.sessions.clear()
        nas_session.reset()
        nas.refuse_tokens = True
        for _ in range(2):
            assert connected.get("/rules").json()["detail"]["requires_first_login"] is True
        assert connected.post("/auth/first-login", json={}).status_code == 200
        assert connected.get("/rules").status_code == 200

    def test_a_blocked_address_isnt_made_worse(self, connected, nas):
        """DSM blocks an address after a few failed logins, so don't keep trying."""
        _expire_session(nas)
        nas_session.reset()
        nas.login_error = 407
        for _ in range(4):
            answer = connected.get("/rules")
            assert answer.status_code == 502
            assert "requires_first_login" not in answer.json()["detail"]
            assert "blocked" in _message(answer)
        assert len(nas.logins) == 1


class TestUnreachableNas:
    def _set_url(self, monkeypatch, url):
        monkeypatch.setenv("SYNOLOGY_NAS_URL", url)
        monkeypatch.setattr(config, "_settings", None)

    def test_connection_refused(self, client, monkeypatch):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        self._set_url(monkeypatch, f"http://127.0.0.1:{port}")
        answer = client.post("/auth/first-login", json={"otp_code": "123456"})
        assert answer.status_code == 502
        assert "refused the connection" in _message(answer)
        assert "requires_otp" not in answer.json()["detail"]
        assert "nas-" not in answer.text and "123456" not in answer.text

    @pytest.mark.parametrize("raw, text", [
        ((200, {}, b"<html>router login</html>"), "not like DSM"),
        ((403, {}, b"denied"), "access control"),
        ((500, {}, b""), "HTTP 500"),
        ((200, {}, b"[]"), "not like DSM"),
    ])
    def test_something_else_answers(self, client, nas, raw, text):
        nas.raw_answer = raw
        answer = client.post("/auth/first-login", json={})
        assert answer.status_code == 502
        assert text in _message(answer)

    def test_an_outage_doesnt_cost_the_session(self, connected, nas):
        nas_session.reset()
        nas.raw_answer = (503, {}, b"")
        assert connected.get("/rules").status_code == 502
        nas.raw_answer = None
        assert connected.get("/rules").status_code == 200
        assert nas.logins == []

    def test_a_typo_in_the_port(self, client, monkeypatch):
        self._set_url(monkeypatch, "http://192.168.1.2:50O0")
        answer = client.post("/auth/first-login", json={})
        assert answer.status_code == 502
        assert "Check SYNOLOGY_NAS_URL" in _message(answer)

    def test_placeholder_settings(self, client, monkeypatch):
        monkeypatch.delenv("SYNOLOGY_NAS_URL")
        monkeypatch.setattr(config, "_settings", None)
        assert "SYNOLOGY_NAS_URL" in _message(client.post("/auth/first-login", json={}))

    @pytest.mark.parametrize("error, text", [
        (requests.exceptions.SSLError("CERTIFICATE_VERIFY_FAILED"), "certificate"),
        (requests.exceptions.ConnectTimeout("timed out"), "in time"),
        (requests.exceptions.ConnectionError("Failed to resolve 'nas'"), "can't be found"),
        (requests.exceptions.ConnectionError("Connection reset by peer"), "failed"),
        (requests.exceptions.InvalidURL("bad"), "can't be used"),
    ])
    def test_every_cause_has_its_own_message(self, error, text):
        assert text in _explain(error, "https://user:secret@nas:5001/webapi/entry.cgi?_sid=1")
        assert "secret" not in _explain(error, "https://user:secret@nas:5001/x")


class TestRequests:
    def test_every_request_has_a_time_limit(self, connected, nas, monkeypatch):
        limits = []
        real = requests.Session.request

        def spy(self, *args, **kwargs):
            limits.append(kwargs.get("timeout"))
            return real(self, *args, **kwargs)

        monkeypatch.setattr(requests.Session, "request", spy)
        nas_session.reset()
        connected.get("/rules")
        connected.post("/acl", json={"name": "Family", "rules": []})
        assert len(limits) >= 3 and all(limits)

    def test_a_redirected_change_keeps_its_content(self, nas):
        """DSM can redirect http to https; requests would send an empty GET there."""
        from tests.fake_nas import FakeNas

        with FakeNas("u", "p") as front:
            front.raw_answer = (302, {"Location": f"{nas.url}/webapi/entry.cgi"}, b"")
            result = nas_request(requests.Session(), "post", f"{front.url}/webapi/entry.cgi", data={
                "api": "SYNO.API.Auth", "method": "login", "account": nas.username, "passwd": nas.password,
            })
        assert result["success"] is True

    def test_the_login_isnt_sent_to_another_machine(self, nas):
        nas.raw_answer = (302, {"Location": "http://elsewhere.example/webapi/entry.cgi"}, b"")
        with pytest.raises(NasRequestError, match="elsewhere.example"):
            nas_request(requests.Session(), "post", f"{nas.url}/webapi/entry.cgi", data={"passwd": "x"})

    def test_no_redirect_from_https_to_http(self):
        class Http:
            def post(self, *_, **__):
                answer = requests.Response()
                answer.status_code = 302
                answer.headers["Location"] = "http://nas:5000/webapi/entry.cgi"
                return answer

        with pytest.raises(NasRequestError, match="http://nas:5000"):
            nas_request(Http(), "post", "https://nas:5001/webapi/entry.cgi", data={"passwd": "x"})

    def test_endless_redirects(self, nas):
        nas.raw_answer = (302, {"Location": "/webapi/entry.cgi"}, b"")
        with pytest.raises(NasRequestError, match="redirecting"):
            nas_request(requests.Session(), "get", f"{nas.url}/webapi/entry.cgi")


@pytest.mark.parametrize("value, verify", [(None, False), ("", False), ("false", False), ("true", True)])
def test_certificate_check(client, nas, monkeypatch, value, verify):
    """Off by default, because most NAS use a certificate they made themselves."""
    seen = []
    real = requests.Session.request

    def spy(self, *args, **kwargs):
        seen.append(kwargs.get("verify"))
        return real(self, *args, **kwargs)

    monkeypatch.setattr(requests.Session, "request", spy)
    if value is not None:
        monkeypatch.setenv("SYNOLOGY_SSL_VERIFY", value)
    monkeypatch.setattr(config, "_settings", None)
    client.post("/auth/first-login", json={})
    client.get("/rules")
    assert seen == [verify, verify]
