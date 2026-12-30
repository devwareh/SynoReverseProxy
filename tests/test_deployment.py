"""The Docker setup: nginx in front of the API, and the Compose file."""
import json
import os
import re
import shutil
import socket
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
import requests
import yaml

NGINX = shutil.which("nginx") or shutil.which("nginx", path="/usr/sbin")
API_PATHS = ["/auth/me", "/rules", "/rules/export", "/acl", "/changes", "/version", "/docs", "/redoc", "/openapi.json"]


def _free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class _Backend(BaseHTTPRequestHandler):
    """Answers with the request headers it got from nginx."""

    def do_GET(self):
        content = json.dumps(dict(self.headers.items())).encode()
        self.send_response(200)
        self.send_header("X-Backend", "yes")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def log_message(self, *_):
        pass


@pytest.fixture(scope="module")
def site(tmp_path_factory):
    """nginx with the configuration of the frontend image."""
    if not NGINX:
        pytest.skip("nginx isn't installed")
    folder = tmp_path_factory.mktemp("nginx")
    html = folder / "html"
    (html / "static" / "js").mkdir(parents=True)
    (html / "index.html").write_text("<title>app</title>")
    (html / "static" / "js" / "main.123.js").write_text("1")

    backend = ThreadingHTTPServer(("127.0.0.1", 0), _Backend)
    threading.Thread(target=backend.serve_forever, daemon=True).start()
    port = _free_port()
    conf = Path("frontend/nginx.conf.template").read_text()
    for name, value in {
        "${NGINX_PORT}": f"127.0.0.1:{port}",
        "http://backend:${BACKEND_PORT}": f"http://127.0.0.1:{backend.server_port}",
        "/usr/share/nginx/html": str(html),
        "/var/log/nginx/access.log": str(folder / "access.log"),
    }.items():
        assert name in conf
        conf = conf.replace(name, value)
    temp = "".join(f"{kind}_temp_path {folder}/{kind};" for kind in ("client_body", "proxy", "fastcgi", "uwsgi", "scgi"))
    (folder / "nginx.conf").write_text(
        # As root, nginx would switch to a user who can't read the temporary folder
        f"{'user root;' if os.geteuid() == 0 else ''} pid {folder}/pid; error_log stderr; events {{}}\nhttp {{ access_log off; {temp}\n"
        f"types {{ text/html html; application/javascript js; }}\n{conf}\n}}"
    )
    process = subprocess.Popen(
        [NGINX, "-p", str(folder), "-c", str(folder / "nginx.conf"), "-g", "daemon off;"], stderr=subprocess.PIPE
    )
    url = f"http://127.0.0.1:{port}"
    for _ in range(100):
        try:
            requests.get(url, timeout=1)
            break
        except requests.ConnectionError:
            if process.poll() is not None:
                pytest.fail(process.stderr.read().decode())
            time.sleep(0.05)
    yield url
    log = (folder / "access.log").read_text()
    assert "GET /rules " in log and "GET /changes " not in log
    process.terminate()
    process.wait(5)
    backend.shutdown()
    backend.server_close()


class TestNginx:
    @pytest.mark.parametrize("path", ["/", "/index.html", "/some/page", "/static/js/main.123.js", "/static/gone.js", *API_PATHS])
    def test_security_headers_everywhere(self, site, path):
        headers = requests.get(site + path, timeout=5).headers
        assert headers["X-Content-Type-Options"] == "nosniff"
        assert headers["X-Frame-Options"] == "SAMEORIGIN"
        assert "object-src 'none'" in headers["Content-Security-Policy"]
        assert "Referrer-Policy" in headers and "Permissions-Policy" in headers
        assert headers["Server"] == "nginx", "No version number"
        assert "Strict-Transport-Security" not in headers, "It would block http on DSM's own ports"

    def test_only_the_docs_may_load_foreign_scripts(self, site):
        def scripts(path):
            policy = requests.get(site + path, timeout=5).headers["Content-Security-Policy"]
            return re.search(r"script-src ([^;]*)", policy).group(1)

        assert scripts("/") == scripts("/index.html") == scripts("/rules") == "'self'"
        assert "cdn.jsdelivr.net" in scripts("/docs")

    def test_caching(self, site):
        def cache(path):
            return requests.get(site + path, timeout=5).headers.get("Cache-Control")

        assert "immutable" in cache("/static/js/main.123.js")
        assert cache("/") == cache("/index.html") == cache("/some/page") == "no-cache"
        assert cache("/rules") == "no-store"

    def test_a_missing_script_isnt_answered_with_the_page(self, site):
        answer = requests.get(f"{site}/static/js/old.js", timeout=5)
        assert answer.status_code == 404
        assert "immutable" not in answer.headers.get("Cache-Control", "")

    @pytest.mark.parametrize("path", API_PATHS)
    def test_api_paths_reach_the_backend(self, site, path):
        assert requests.get(site + path, timeout=5).headers.get("X-Backend") == "yes"

    def test_every_path_of_the_api_is_passed_on(self):
        from app.main import app

        (passed_on,) = re.findall(r"location ~ (\S+) \{", Path("frontend/nginx.conf.template").read_text())
        paths = [path for path in app.openapi()["paths"] if path != "/"]
        assert "/changes" in paths
        assert [path for path in paths if not re.match(passed_on, path)] == []

    @pytest.mark.parametrize("path", ["/", "/rulesets", "/docsearch", "/authors.html", "/openapi_json"])
    def test_other_paths_are_the_web_ui(self, site, path):
        assert "<title>app</title>" in requests.get(site + path, timeout=5).text

    def test_what_the_backend_learns_about_the_visitor(self, site):
        seen = requests.get(f"{site}/version", timeout=5, headers={"X-Forwarded-For": "1.2.3.4"}).json()
        assert seen["Host"] == site.removeprefix("http://"), "With the port"
        assert seen["X-Forwarded-For"] == "1.2.3.4, 127.0.0.1"
        assert "Upgrade" not in seen


@pytest.mark.skipif(not shutil.which("envsubst"), reason="envsubst isn't installed")
def test_entrypoint_fills_in_only_the_ports(tmp_path):
    script = Path("frontend/docker-entrypoint.sh").read_text()
    for path in ("/etc/nginx/templates", "/etc/nginx/conf.d"):
        assert path in script
        script = script.replace(path, str(tmp_path))
    template = Path("frontend/nginx.conf.template").read_text()
    (tmp_path / "default.conf.template").write_text(template)
    script = script.replace("exec nginx", "exec echo")
    subprocess.run(["sh", "-c", script], check=True, env={"PATH": os.environ["PATH"], "BACKEND_PORT": "1234", "NGINX_PORT": ""})
    expected = template.replace("${NGINX_PORT}", "8889").replace("${BACKEND_PORT}", "1234")
    assert (tmp_path / "default.conf").read_text() == expected


class TestCompose:
    @pytest.fixture
    def services(self):
        return yaml.safe_load(Path("docker-compose.yml").read_text())["services"]

    def test_every_setting_can_be_set(self, services):
        """SYNOLOGY_SSL_VERIFY was documented, but never reached the container."""
        passed = {line.split("=")[0] for line in services["backend"]["environment"]}
        used = set()
        for path in Path("backend/app").rglob("*.py"):
            used |= set(re.findall(r"(?:env_\w+|getenv)\(\s*[\"']([A-Z_]+)[\"']", path.read_text()))
        # Set by the build, or only meant for tests
        used -= {"APP_VERSION", "SYNO_CONFIG_DIR", "SYNO_DATA_DIR", "SYNO_LOGS_DIR", "SYNO_SESSION_FILE", "SYNO_KEY_FILE"}
        assert used - passed == set()

    def test_documented_settings_exist(self, services):
        passed = {line.split("=")[0] for service in services.values() for line in service["environment"]}
        documented = set(re.findall(r"^#? ?([A-Z_]+)=", Path("config/.env.example").read_text(), re.M))
        assert documented - passed - {"FRONTEND_PORT"} == set()

    def test_images_check_their_own_health(self):
        for name in ("backend", "frontend"):
            dockerfile = Path(name, "Dockerfile").read_text()
            assert "HEALTHCHECK" in dockerfile and "$$" not in dockerfile

    def test_the_backend_is_only_reachable_through_the_web_ui(self, services):
        assert "ports" not in services["backend"]

    @pytest.mark.parametrize("peer, forwarded, visitor", [
        ("172.20.0.3", "192.168.1.20", "192.168.1.20"),
        ("172.20.0.3", "6.6.6.6, 192.168.1.20", "192.168.1.20"),            # Made up by the visitor
        ("172.20.0.3", "192.168.1.20, 172.20.0.1", "192.168.1.20"),         # Through DSM's reverse proxy
        ("192.168.1.20", "6.6.6.6", "192.168.1.20"),                        # Not through the web UI
    ])
    def test_who_the_visitor_is(self, services, peer, forwarded, visitor):
        """Without this, one person's failed logins locked out everyone."""
        from starlette.applications import Starlette
        from starlette.responses import PlainTextResponse
        from starlette.routing import Route
        from starlette.testclient import TestClient
        from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

        (line,) = [v for v in services["backend"]["environment"] if v.startswith("FORWARDED_ALLOW_IPS")]
        trusted = re.search(r":-(.*)}", line).group(1)
        app = Starlette(routes=[Route("/", lambda request: PlainTextResponse(request.client.host))])
        client = TestClient(ProxyHeadersMiddleware(app, trusted_hosts=trusted), client=(peer, 1234))
        assert client.get("/", headers={"X-Forwarded-For": forwarded}).text == visitor
