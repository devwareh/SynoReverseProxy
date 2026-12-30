"""Which other websites may use the API with the user's cookie."""
import importlib

import pytest
from fastapi.testclient import TestClient

import app.main


@pytest.fixture
def allowed(monkeypatch):
    """Load the app with these variables and ask it like a browser would."""
    def ask(origin, **env):
        for name, value in env.items():
            monkeypatch.setenv(name, value)
        client = TestClient(importlib.reload(app.main).app)
        answer = client.options("/rules", headers={"Origin": origin, "Access-Control-Request-Method": "DELETE"})
        return answer.headers.get("access-control-allow-origin") == origin

    yield ask
    monkeypatch.undo()
    importlib.reload(app.main)


@pytest.mark.parametrize("origin", ["http://192.168.1.50:3000", "http://localhost:3000"])
def test_development_servers_only_in_development(allowed, origin):
    assert allowed(origin, ENVIRONMENT="development")
    assert not allowed(origin, ENVIRONMENT="production")


def test_production_is_the_default(allowed):
    assert not allowed("http://192.168.1.50:3000")
    assert not allowed("http://192.168.1.50:3000", ENVIRONMENT="")


def test_foreign_sites_never(allowed):
    assert not allowed("https://evil.example", ENVIRONMENT="development")
    assert not allowed("http://192.168.1.50.evil.example:3000", ENVIRONMENT="development")


def test_extra_origins(allowed):
    extra = "https://a.example, https://b.example,"
    assert allowed("https://b.example", ENVIRONMENT="production", CORS_ORIGINS=extra)
    assert not allowed("", ENVIRONMENT="production", CORS_ORIGINS=extra)
