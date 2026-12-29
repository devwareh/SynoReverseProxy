"""Creating, changing and deleting rules, against a stand-in NAS."""
import json

import pytest

RULES_API = "SYNO.Core.AppPortal.ReverseProxy"
RULE = {
    "description": "Photos", "backend_fqdn": "localhost", "backend_port": 2342,
    "frontend_fqdn": "photos.example.com", "frontend_port": 443,
    "customize_headers": [{"name": "Upgrade", "value": "$http_upgrade"}],
}


def _rule(**changes):
    return {**RULE, **changes}


def test_create_and_list(connected, nas):
    assert connected.post("/rules", json=RULE).status_code == 200
    (entry,) = connected.get("/rules").json()["data"]["entries"]
    assert entry["frontend"]["fqdn"] == "photos.example.com"
    assert entry["customize_headers"] == RULE["customize_headers"]
    assert entry["enabled"] is True
    assert connected.get(f"/rules/{entry['UUID']}").json()["data"]["entry"]["description"] == "Photos"


def test_unknown_rule(connected, nas):
    assert connected.get("/rules/nope").status_code == 404
    assert connected.put("/rules/nope", json=RULE).status_code == 404


def test_update(connected, nas):
    rule_id = nas.add_rule(acl=nas.add_profile())
    assert connected.put(f"/rules/{rule_id}", json=_rule(acl=None)).status_code == 200
    stored = nas.rules[rule_id]
    assert stored["description"] == "Photos"
    assert stored["_key"] == f"key-{rule_id}"
    (call,) = nas.calls(RULES_API, "update")
    assert json.loads(call[4]["entry"])["frontend"]["acl"] is None, "Removing the profile is sent, not left out"


def test_update_keeps_what_this_app_doesnt_know(connected, nas):
    rule_id = nas.add_rule(new_in_dsm_8={"a": 1})
    nas.rules[rule_id]["frontend"]["https"]["http2"] = True
    assert connected.put(f"/rules/{rule_id}", json=_rule(frontend_hsts=True)).status_code == 200
    stored = nas.rules[rule_id]
    assert stored["new_in_dsm_8"] == {"a": 1}
    assert stored["frontend"]["https"] == {"hsts": True, "http2": True}


def test_a_deleted_profile_is_refused(connected, nas):
    gone = "599e36d8-f3cc-4e81-8f95-4e175ced9bdc"
    assert connected.post("/rules", json=_rule(acl=gone)).status_code == 400
    rule_id = nas.add_rule()
    answer = connected.put(f"/rules/{rule_id}", json=_rule(acl=gone))
    assert answer.status_code == 400 and "no longer exists" in answer.json()["detail"]["message"]
    # A rule that already has one can still be edited
    rule_id = nas.add_rule(fqdn="b.example.com", acl=gone)
    assert connected.put(f"/rules/{rule_id}", json=_rule(acl=gone)).status_code == 200


def test_delete(connected, nas):
    first, second, third = (nas.add_rule(fqdn=f"{n}.example.com") for n in "abc")
    assert connected.delete(f"/rules/{first}").status_code == 200
    assert connected.post("/rules/bulk-delete", json=[second]).status_code == 200
    assert list(nas.rules) == [third]
    assert connected.post("/rules/bulk-delete", json=[]).status_code == 400


@pytest.mark.parametrize("nas_method, verb, path, body", [
    ("list", "GET", "/rules", None),
    ("create", "POST", "/rules", RULE),
    ("update", "PUT", "/rules/{id}", RULE),
    ("delete", "DELETE", "/rules/{id}", None),
    ("delete", "POST", "/rules/bulk-delete", ["{id}"]),
])
def test_a_refusal_by_the_nas_is_an_error(connected, nas, nas_method, verb, path, body):
    """DSM answers HTTP 200 with success: false, which used to look like it worked."""
    rule_id = nas.add_rule()
    nas.fail[(RULES_API, nas_method)] = 105
    body = [rule_id] if isinstance(body, list) else body
    answer = connected.request(verb, path.format(id=rule_id), **({"json": body} if body else {}))
    assert answer.status_code >= 400
    assert "isn't allowed" in answer.json()["detail"]["message"]
    assert rule_id in nas.rules


def test_a_taken_address(connected, nas):
    nas.add_rule(fqdn="photos.example.com")
    answer = connected.post("/rules", json=RULE)
    assert answer.status_code == 400
    assert len(nas.rules) == 1


@pytest.mark.parametrize("change", [
    {"frontend_fqdn": ""}, {"frontend_fqdn": "   "}, {"backend_fqdn": "http://localhost/path"},
    {"frontend_fqdn": "a.example.com; return 200"}, {"backend_fqdn": "a\nb"},
    {"frontend_port": 0}, {"backend_port": 65536}, {"backend_port": "abc"},
    {"frontend_protocol": 2}, {"proxy_read_timeout": 0}, {"acl": "not-a-uuid"},
    {"customize_headers": [{"name": "X-Test", "value": "a\r\nInjected: yes"}]},
    {"customize_headers": [{"name": "Bad Name", "value": "a"}]},
    {"customize_headers": [{"value": "a"}]},
])
def test_bad_values_never_reach_the_nas(connected, nas, change):
    rule_id = nas.add_rule()
    assert connected.post("/rules", json=_rule(**change)).status_code == 422
    assert connected.put(f"/rules/{rule_id}", json=_rule(**change)).status_code == 422
    assert nas.requests == []


@pytest.mark.parametrize("change", [
    {"frontend_fqdn": "*.example.com"}, {"frontend_fqdn": "*"}, {"frontend_fqdn": "bücher.example"},
    {"backend_fqdn": "192.168.1.5"}, {"backend_fqdn": "fd00::1"}, {"backend_fqdn": "my_container"},
    {"customize_headers": None}, {"customize_headers": [{"name": "X-Empty", "value": ""}]},
])
def test_unusual_values_that_dsm_takes(connected, nas, change):
    assert connected.post("/rules", json=_rule(**change)).status_code == 200


class TestValidate:
    def test_free_address(self, connected, nas):
        assert connected.post("/rules/validate", json=RULE).json() == {"valid": True, "conflicts": [], "errors": []}

    def test_taken_address(self, connected, nas):
        rule_id = nas.add_rule("Old", "Photos.example.com")
        answer = connected.post("/rules/validate", json=RULE).json()
        assert answer["valid"] is False
        assert answer["conflicts"][0]["rule_id"] == rule_id
        same = connected.post(f"/rules/validate?exclude_rule_id={rule_id}", json=RULE).json()
        assert same["valid"] is True

    def test_a_deleted_profile(self, connected, nas):
        gone = "599e36d8-f3cc-4e81-8f95-4e175ced9bdc"
        answer = connected.post("/rules/validate", json=_rule(acl=gone)).json()
        assert answer["valid"] is False and "no longer exists" in answer["errors"][0]
        rule_id = nas.add_rule(acl=gone)
        answer = connected.post(f"/rules/validate?exclude_rule_id={rule_id}", json=_rule(acl=gone)).json()
        assert answer["valid"] is True

    def test_problems_are_listed(self, connected, nas):
        answer = connected.post("/rules/validate", json=_rule(frontend_fqdn="", backend_port=0)).json()
        assert answer["valid"] is False
        assert answer["errors"] == ["Backend port must be between 1 and 65535", "Frontend FQDN is required"]
