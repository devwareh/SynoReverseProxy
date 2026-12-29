"""Turning rules off and on without deleting them (issue 33)."""
import copy
import threading
import time

import pytest

from app.core import rule_switch

OFF_NAME = rule_switch.OFF_PROFILE_NAME


def _switch(client, enabled, *ids):
    return client.post("/rules/switch", json={"ids": list(ids), "enabled": enabled})


def _acl(nas, rule_id):
    return nas.rules[rule_id]["frontend"]["acl"]


def _off_profile(nas):
    return next(p for p in nas.profiles.values() if p["name"] == OFF_NAME)


def _entry(client, rule_id):
    return client.get(f"/rules/{rule_id}").json()["data"]["entry"]


@pytest.mark.parametrize("restricted", [True, False])
def test_off_and_on(connected, nas, restricted):
    acl = nas.add_profile() if restricted else None
    rule_id = nas.add_rule(acl=acl)
    before = copy.deepcopy(nas.rules[rule_id])

    assert _switch(connected, False, rule_id).status_code == 200
    assert _off_profile(nas)["rules"] == [{"access": False, "address": ""}], "Refuses everyone"
    assert _acl(nas, rule_id) == _off_profile(nas)["UUID"]
    entry = _entry(connected, rule_id)
    assert entry["enabled"] is False and entry["acl_when_on"] == acl

    assert _switch(connected, True, rule_id).status_code == 200
    assert _entry(connected, rule_id)["enabled"] is True
    assert nas.rules[rule_id] == before, "Same ID, same settings"


def test_switching_twice_keeps_the_old_profile(connected, nas):
    acl = nas.add_profile()
    rule_id = nas.add_rule(acl=acl)
    for enabled in (False, False, True, True):
        assert _switch(connected, enabled, rule_id).status_code == 200
    assert _acl(nas, rule_id) == acl


def test_never_opens_a_rule_it_doesnt_know(connected, nas):
    """With a new data folder the old profile is unknown. Guessing "none" would let everyone in."""
    rule_id = nas.add_rule(acl=nas.add_profile())
    _switch(connected, False, rule_id)
    rule_switch.STORE_FILE.unlink()

    entry = _entry(connected, rule_id)
    assert entry["enabled"] is False and "acl_when_on" not in entry
    answer = _switch(connected, True, rule_id)
    assert answer.status_code == 409
    assert "choose one yourself" in answer.json()["detail"]["message"]
    assert _acl(nas, rule_id) == _off_profile(nas)["UUID"]


def test_a_deleted_profile_isnt_replaced_by_none(connected, nas):
    acl = nas.add_profile()
    rule_id = nas.add_rule(acl=acl)
    _switch(connected, False, rule_id)
    del nas.profiles[acl]
    answer = _switch(connected, True, rule_id)
    assert "was deleted" in answer.json()["detail"]["message"]
    assert _acl(nas, rule_id) == _off_profile(nas)["UUID"]


def test_a_changed_off_profile_is_repaired(connected, nas):
    nas.add_profile(OFF_NAME, [{"access": True, "address": ""}])
    rule_id = nas.add_rule()
    assert _switch(connected, False, rule_id).status_code == 200
    assert len(nas.profiles) == 1
    assert _off_profile(nas)["rules"] == [{"access": False, "address": ""}]


def test_the_off_profile_cant_be_changed_while_in_use(connected, nas):
    rule_id = nas.add_rule()
    _switch(connected, False, rule_id)
    uuid = _off_profile(nas)["UUID"]
    change = {"name": "Mine", "rules": []}
    assert connected.delete(f"/acl/{uuid}").status_code == 409
    assert connected.put(f"/acl/{uuid}", json=change).status_code == 409
    assert _off_profile(nas)["rules"]

    _switch(connected, True, rule_id)
    assert connected.delete(f"/acl/{uuid}").status_code == 200


def test_several_rules_and_one_failure(connected, nas):
    good = nas.add_rule()
    answer = _switch(connected, False, good, "gone")
    assert answer.status_code == 409
    detail = answer.json()["detail"]
    assert detail["message"].startswith("1 of 2 rules were switched")
    assert [r["success"] for r in detail["results"]] == [True, False]
    assert _entry(connected, good)["enabled"] is False


@pytest.mark.parametrize("api, method", [
    ("SYNO.Core.AppPortal.AccessControl", "create"),
    ("SYNO.Core.AppPortal.ReverseProxy", "update"),
])
def test_a_refusal_by_the_nas_isnt_reported_as_off(connected, nas, api, method):
    rule_id = nas.add_rule()
    nas.fail[(api, method)] = 105
    answer = _switch(connected, False, rule_id)
    assert answer.status_code == 409 and "isn't allowed" in answer.json()["detail"]["message"]
    assert _entry(connected, rule_id)["enabled"] is True


def test_editing_a_rule_that_is_off_keeps_it_off(connected, nas):
    acl = nas.add_profile()
    rule_id = nas.add_rule(acl=acl)
    _switch(connected, False, rule_id)
    change = {"description": "New name", "backend_fqdn": "localhost", "backend_port": 81,
              "frontend_fqdn": "a.example.com", "acl": _acl(nas, rule_id)}
    assert connected.put(f"/rules/{rule_id}", json=change).status_code == 200
    assert _entry(connected, rule_id)["enabled"] is False
    _switch(connected, True, rule_id)
    assert _acl(nas, rule_id) == acl
    assert nas.rules[rule_id]["description"] == "New name"


def test_deleting_forgets(connected, nas):
    rule_id = nas.add_rule()
    _switch(connected, False, rule_id)
    connected.delete(f"/rules/{rule_id}")
    assert rule_id not in rule_switch.STORE_FILE.read_text()


def test_export_and_import_keep_a_rule_off(connected, nas):
    acl = nas.add_profile()
    _switch(connected, False, nas.add_rule(acl=acl))
    exported = connected.get("/rules/export").json()
    (rule,) = exported["rules"]
    assert rule["enabled"] is False and rule["frontend"]["acl"] == acl

    nas.rules.clear()
    rule_switch.STORE_FILE.unlink()
    assert connected.post("/rules/import", json=exported).json()["created"] == 1
    (rule_id,) = nas.rules
    assert _entry(connected, rule_id)["enabled"] is False
    assert _switch(connected, True, rule_id).status_code == 200
    assert _acl(nas, rule_id) == acl


def test_only_for_logged_in_users(anonymous, nas):
    assert _switch(anonymous, True, "x").status_code == 401


def test_a_form_that_was_open_while_the_rule_was_switched(connected, nas):
    """The form still has the profile from before. Saving it must not turn the rule on or off."""
    acl, other = nas.add_profile(), nas.add_profile("Other")
    rule_id = nas.add_rule(acl=acl)
    form = {"description": "Edited", "backend_fqdn": "localhost", "backend_port": 81, "frontend_fqdn": "a.example.com"}

    _switch(connected, False, rule_id)
    off = _acl(nas, rule_id)
    assert connected.put(f"/rules/{rule_id}", json={**form, "acl": acl}).status_code == 200
    assert _acl(nas, rule_id) == off and nas.rules[rule_id]["description"] == "Edited"
    assert connected.put(f"/rules/{rule_id}", json={**form, "acl": other}).status_code == 200
    assert _entry(connected, rule_id)["acl_when_on"] == other

    _switch(connected, True, rule_id)
    assert _acl(nas, rule_id) == other
    assert connected.put(f"/rules/{rule_id}", json={**form, "acl": off}).status_code == 400
    assert _acl(nas, rule_id) == other


def test_choosing_a_profile_again_when_it_is_unknown(connected, nas):
    rule_id = nas.add_rule()
    _switch(connected, False, rule_id)
    rule_switch.STORE_FILE.unlink()
    form = {"description": "x", "backend_fqdn": "localhost", "backend_port": 81, "frontend_fqdn": "a.example.com"}
    assert connected.put(f"/rules/{rule_id}", json={**form, "acl": None}).status_code == 200
    assert _entry(connected, rule_id)["enabled"] is False
    assert _switch(connected, True, rule_id).status_code == 200
    assert _acl(nas, rule_id) is None


def test_a_renamed_off_profile_is_still_ours(connected, nas):
    acl = nas.add_profile()
    first, second = nas.add_rule(acl=acl), nas.add_rule(fqdn="b.example.com")
    _switch(connected, False, first)
    _off_profile(nas)["name"] = "Renamed in DSM"
    _switch(connected, False, second)
    assert len(nas.profiles) == 2
    assert _entry(connected, first)["enabled"] is False
    _switch(connected, True, first)
    assert _acl(nas, first) == acl


def test_a_damaged_list_is_kept(connected, nas):
    rule_id = nas.add_rule()
    rule_switch.STORE_FILE.write_text('{"previous_acl": {"other": "599e')
    assert _switch(connected, False, rule_id).status_code == 200
    kept = rule_switch.STORE_FILE.with_suffix(".damaged")
    assert "599e" in kept.read_text()
    kept.unlink()


def test_an_unreadable_list_stops_the_switch(connected, nas):
    rule_id = nas.add_rule()
    rule_switch.STORE_FILE.mkdir()  # Reading it is an OSError, also for root
    try:
        assert _switch(connected, False, rule_id).status_code == 409
        assert _acl(nas, rule_id) is None
    finally:
        rule_switch.STORE_FILE.rmdir()


def test_the_old_profile_is_saved_before_the_rule_changes(connected, nas):
    acl = nas.add_profile()
    rule_id = nas.add_rule(acl=acl)
    saved = []

    def look(api, method):
        if method == "update":
            saved.append(acl in rule_switch.STORE_FILE.read_text())

    nas.before_answer = look
    _switch(connected, False, rule_id)
    assert saved == [True]


def test_a_change_that_the_nas_ignores_is_an_error(connected, nas):
    rule_id = nas.add_rule()
    nas.ignore_updates = True
    answer = _switch(connected, False, rule_id)
    assert answer.status_code == 409
    assert "still has its old" in answer.json()["detail"]["message"]


def test_a_slow_change_is_checked_and_not_called_failed(connected, nas, monkeypatch):
    rule_id = nas.add_rule()
    _slow_changes(nas, monkeypatch)
    assert _switch(connected, False, rule_id).status_code == 200
    assert _entry(connected, rule_id)["enabled"] is False


def _slow_changes(nas, monkeypatch):
    """DSM applies a change and answers after the time limit."""
    monkeypatch.setattr("app.core.nas_http.NAS_CHANGE_TIMEOUT", (5, 0.2))
    nas.after_change = lambda api, method: api.endswith("ReverseProxy") and time.sleep(0.4)


def _restarting_web_server(nas):
    """DSM applies a change, cuts the connection and is back a moment later."""
    def cut(*_):
        nas.raw_answer = (503, {}, b"")
        threading.Timer(0.1, setattr, (nas, "raw_answer", None)).start()
        return "drop the connection"

    nas.after_change = cut


def test_a_cut_connection_isnt_a_failure(connected, nas):
    rules = [nas.add_rule(fqdn=f"{n}.example.com") for n in "ab"]
    nas.add_profile(OFF_NAME, [{"access": False, "address": ""}])
    _restarting_web_server(nas)
    assert _switch(connected, False, *rules).status_code == 200
    nas.after_change = None
    assert [e["enabled"] for e in connected.get("/rules").json()["data"]["entries"]] == [False, False]

    _restarting_web_server(nas)
    imported = connected.post("/rules/import", json=[{
        "description": "c", "backend": {"fqdn": "localhost", "port": 1}, "frontend": {"fqdn": "c.example.com", "port": 443}
    }]).json()
    assert (imported["created"], imported["failed"]) == (1, 0)


def test_the_off_profile_isnt_a_choice_in_the_form(connected, nas):
    rule_id, other = nas.add_rule(), nas.add_rule(fqdn="b.example.com")
    _switch(connected, False, other)
    form = {"description": "x", "backend_fqdn": "localhost", "backend_port": 81, "frontend_fqdn": "a.example.com"}
    answer = connected.put(f"/rules/{rule_id}", json={**form, "acl": _acl(nas, other)})
    assert answer.status_code == 400 and "power button" in answer.json()["detail"]["message"]


def test_a_slow_create_is_looked_up(connected, nas, monkeypatch):
    _slow_changes(nas, monkeypatch)
    rule = {"description": "x", "backend_fqdn": "localhost", "backend_port": 81, "frontend_fqdn": "a.example.com"}
    answer = connected.post("/rules", json=rule)
    assert answer.status_code == 200
    imported = connected.post("/rules/import", json=[{
        "description": "y", "backend": {"fqdn": "localhost", "port": 1}, "frontend": {"fqdn": "b.example.com", "port": 443}
    }]).json()
    assert (imported["created"], imported["failed"]) == (1, 0)


def test_a_create_that_never_shows_up_says_that_it_may_have_worked(connected, nas):
    def lose(api, method):
        nas.rules.clear()
        return "drop the connection"

    nas.after_change = lose
    rule = {"description": "x", "backend_fqdn": "localhost", "backend_port": 81, "frontend_fqdn": "a.example.com"}
    answer = connected.post("/rules", json=rule)
    assert answer.status_code == 504
    assert "may still have been made" in answer.json()["detail"]["message"]
