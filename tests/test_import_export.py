"""Importing and exporting rules, against a stand-in NAS."""
import copy
import threading
import time

import pytest

from app.api.routes.import_export import _rules_match_exactly

UNKNOWN = "599e36d8-f3cc-4e81-8f95-4e175ced9bdc"


def _rule(fqdn="new.example.com", port=443, **changes):
    frontend = {"fqdn": fqdn, "port": port, "protocol": 1, "https": {"hsts": True}, "acl": changes.pop("acl", None)}
    return {"description": f"Rule {fqdn}", "frontend": frontend,
            "backend": {"fqdn": "localhost", "port": 8080, "protocol": 0}, **changes}


def _import(client, rules):
    answer = client.post("/rules/import", json=rules)
    assert answer.status_code == 200, answer.text
    return answer.json()


def test_round_trip(connected, nas):
    nas.add_rule("One", "a.example.com", acl=nas.add_profile(), proxy_read_timeout=600,
                 customize_headers=[{"name": "X-A", "value": "1"}])
    nas.add_rule("Two", "b.example.com", 8443)
    exported = connected.get("/rules/export").json()
    assert exported["count"] == 2
    before = list(nas.rules.values())
    nas.rules.clear()

    assert _import(connected, exported)["created"] == 2
    for old, new in zip(before, nas.rules.values(), strict=True):
        assert _rules_match_exactly(old, new)


@pytest.mark.parametrize("body", [{}, {"rules": []}, [], {"rules": "text"}, {"rules": {"a": 1}}, "text"])
def test_nothing_to_import(connected, nas, body):
    assert connected.post("/rules/import", json=body).status_code == 400


def test_duplicates_are_skipped(connected, nas):
    nas.add_rule(fqdn="a.example.com")
    copy_of_a = copy.deepcopy(next(iter(nas.rules.values())))
    result = _import(connected, [copy_of_a, _rule("A.example.com"), _rule("b.example.com"), _rule("b.example.com")])
    assert (result["created"], result["skipped"], result["failed"]) == (1, 3, 0)
    assert [s["reason"] for s in result["skipped_rules"]] == ["exact_duplicate", "conflict", "exact_duplicate"]


@pytest.mark.parametrize("rule, text", [
    ("text", "isn't a rule"),
    (None, "isn't a rule"),
    ({"description": "x"}, "no frontend"),
    (_rule(""), "Frontend FQDN is required"),
    (_rule(port=0), "Frontend port"),
    (_rule(port="abc"), "frontend_port"),
    (_rule(customize_headers=[{"name": "X", "value": "a\nb"}]), "line breaks"),
    (_rule(acl="everyone"), "UUID"),
    (_rule(acl=UNKNOWN), "doesn't have the access control profile"),
])
def test_a_bad_rule_doesnt_stop_the_others(connected, nas, rule, text):
    result = _import(connected, [rule, _rule("good.example.com")])
    assert (result["created"], result["failed"]) == (1, 1)
    assert text in result["errors"][0]["error"]
    assert [r["frontend"]["fqdn"] for r in nas.rules.values()] == ["good.example.com"]


def test_no_import_when_the_rules_cant_be_read(connected, nas):
    """Duplicates can't be found then."""
    nas.fail[("SYNO.Core.AppPortal.ReverseProxy", "list")] = 105
    assert connected.post("/rules/import", json=[_rule()]).status_code == 502
    assert nas.rules == {}


def test_a_long_import_doesnt_freeze_the_app(connected, nas, anonymous):
    importing = threading.Event()

    def slow(api, method):
        if method == "create":
            importing.set()
            time.sleep(0.5)

    nas.before_answer = slow
    worker = threading.Thread(target=_import, args=(connected, [_rule("a.example.com"), _rule("b.example.com")]))
    worker.start()
    assert importing.wait(5)
    started = time.monotonic()
    assert anonymous.get("/").status_code == 200
    waited = time.monotonic() - started
    worker.join()
    assert waited < 0.3


def test_a_lost_connection_keeps_the_count(connected, nas):
    """The answer used to say only that the login was lost, not that rules had been created."""
    nas.otp = "123456"

    def lose_the_nas(api, method):
        if len(nas.rules) == 2:
            nas.sessions.clear()
            nas.devices.clear()

    nas.before_answer = lose_the_nas
    result = _import(connected, [_rule(f"{n}.example.com") for n in "abcde"])
    assert (result["created"], result["failed"]) == (2, 3)
    (error,) = result["errors"]
    assert "The 2 rule(s) after this one weren't tried" in error["error"]
