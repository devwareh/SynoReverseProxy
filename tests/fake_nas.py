"""A small HTTP server that behaves like the parts of DSM this app uses.

It keeps rules and access profiles in memory. It is a stand-in built from the calls
that are known to work, so it can't prove how a real NAS reacts.
"""
import json
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl, urlsplit

RULES = "SYNO.Core.AppPortal.ReverseProxy"
PROFILES = "SYNO.Core.AppPortal.AccessControl"


class FakeNas:
    def __init__(self, username, password):
        self.username = username
        self.password = password
        self.otp = None             # A code makes the account a 2FA account
        self.issue_device_ids = True
        self.devices = {}           # device id -> device name
        self.sessions = {}          # sid -> synotoken
        self.rules = {}
        self.profiles = {}
        self.requests = []          # (method, api, api method, query, body)
        self.fail = {}              # (api, method) -> error code, for every call
        self.login_error = None
        self.refuse_tokens = False
        self.raw_answer = None      # (status, headers, body) instead of DSM's API
        self.before_answer = None   # Called with (api, method)
        self.after_change = None    # Called with (api, method). "drop the connection" sends no answer
        self.ignore_updates = False # Says success, but changes nothing

    # -- server ---------------------------------------------------------
    def __enter__(self):
        nas = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def _handle(self):
                query = dict(parse_qsl(urlsplit(self.path).query, keep_blank_values=True))
                length = int(self.headers.get("Content-Length") or 0)
                body = dict(parse_qsl(self.rfile.read(length).decode(), keep_blank_values=True))
                answer = nas._answer(self.command, urlsplit(self.path).path, query, body)
                if answer is None:
                    self.connection.close()
                    self.close_connection = True
                    return
                status, headers, content = answer
                self.send_response(status)
                for name, value in headers.items():
                    self.send_header(name, value)
                self.send_header("Content-Length", str(len(content)))
                try:
                    self.end_headers()
                    self.wfile.write(content)
                except ConnectionError:
                    pass  # The app didn't wait for the answer

            do_GET = do_POST = _handle

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self._server.server_port}"
        threading.Thread(target=self._server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()
        return self

    def __exit__(self, *_):
        self._server.shutdown()
        self._server.server_close()

    # -- helpers for tests ----------------------------------------------
    def calls(self, api, method):
        return [r for r in self.requests if r[1:3] == (api, method)]

    @property
    def logins(self):
        return self.calls("SYNO.API.Auth", "login")

    def add_rule(self, description="Rule", fqdn="a.example.com", port=443, acl=None, **extra):
        rule_id = str(uuid.uuid4())
        self.rules[rule_id] = {
            "UUID": rule_id, "_key": f"key-{rule_id}", "description": description,
            "frontend": {"acl": acl, "fqdn": fqdn, "port": port, "protocol": 1, "https": {"hsts": False}},
            "backend": {"fqdn": "localhost", "port": 8080, "protocol": 0},
            "customize_headers": [], "proxy_connect_timeout": 60, "proxy_read_timeout": 60,
            "proxy_send_timeout": 60, "proxy_http_version": 1, "proxy_intercept_errors": False, **extra,
        }
        return rule_id

    def add_profile(self, name="Family", rules=None):
        profile_id = str(uuid.uuid4())
        self.profiles[profile_id] = {
            "UUID": profile_id, "_key": profile_id, "name": name,
            "rules": rules or [{"access": True, "address": "192.168.1.0/24"}, {"access": False, "address": ""}],
        }
        return profile_id

    # -- DSM ------------------------------------------------------------
    def _answer(self, http_method, path, query, body):
        if self.raw_answer:
            self.requests.append((http_method, None, None, query, body))
            status, headers, content = self.raw_answer
            return status, headers, content
        params = {**query, **body}
        api, method = params.get("api"), params.get("method")
        self.requests.append((http_method, api, method, query, body))
        if self.before_answer:
            self.before_answer(api, method)
        result = self._call(api, method, params) if path == "/webapi/entry.cgi" else None
        if self.after_change and method in ("create", "update", "delete"):
            if self.after_change(api, method) == "drop the connection":
                return None
        if result is None:
            return 404, {}, b"<html>Not found</html>"
        return 200, {"Content-Type": "application/json"}, json.dumps(result).encode()

    @staticmethod
    def _error(code):
        return {"success": False, "error": {"code": code}}

    def _call(self, api, method, params):
        if api == "SYNO.API.Auth" and method == "login":
            return self._login(params)
        if params.get("_sid") not in self.sessions:
            return self._error(119)
        if (api, method) in self.fail:
            return self._error(self.fail[(api, method)])
        if api == "SYNO.Core.System":
            return {"success": True, "data": {}}
        store = {RULES: self.rules, PROFILES: self.profiles}.get(api)
        if store is None:
            return self._error(102)
        return self._crud(store, method, params)

    def _login(self, params):
        if self.login_error:
            return self._error(self.login_error)
        if (params.get("account"), params.get("passwd")) != (self.username, self.password):
            return self._error(400)
        device_id = params.get("device_id")
        if device_id and self.refuse_tokens:
            return self._error(400)
        if self.otp and not (device_id in self.devices and self.devices[device_id] == params.get("device_name")):
            if "otp_code" not in params:
                return self._error(403)
            if params["otp_code"] != self.otp:
                return self._error(404)
        sid, token = f"sid-{uuid.uuid4()}", f"token-{uuid.uuid4()}"
        self.sessions[sid] = token
        data = {"sid": sid, "synotoken": token}
        if params.get("enable_device_token") == "yes" and self.issue_device_ids:
            data["did"] = f"did-{uuid.uuid4()}"
            self.devices[data["did"]] = params.get("device_name")
        return {"success": True, "data": data}

    def _crud(self, store, method, params):
        if method == "list":
            return {"success": True, "data": {"entries": list(store.values())}}
        if method == "delete":
            for entry_id in json.loads(params["uuids"]):
                store.pop(entry_id, None)
            return {"success": True}
        entry = json.loads(params["entry"])
        if method == "create":
            if store is self.rules and any(
                (r["frontend"]["fqdn"], r["frontend"]["port"]) == (entry["frontend"]["fqdn"], entry["frontend"]["port"])
                for r in store.values()
            ):
                return self._error(4154)
            entry["UUID"] = str(uuid.uuid4())
            entry["_key"] = f"key-{entry['UUID']}"
        elif entry.get("UUID") not in store or entry.get("_key") != store[entry["UUID"]]["_key"]:
            return self._error(4155)
        if not (method == "update" and self.ignore_updates):
            store[entry["UUID"]] = entry
        return {"success": True}
