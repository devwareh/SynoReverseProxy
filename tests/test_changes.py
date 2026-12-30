"""The waiting line: saves run in the background, one at a time.

The stand-in NAS is slow here, like a real one that redoes its certificate files after
each change. How long a real NAS takes, and what it answers meanwhile, can't be tested.
"""
import json
import threading
import time

import pytest

from app.api.routes import import_export
from app.api.saves import save_line
from app.core import nas_http, save_line as save_line_module
from tests.fake_nas import PROFILES, RULES

OFF_NAME = "SynoReverseProxy Off"


def _rule(fqdn="new.example.com", **values):
    return {"description": f"Rule {fqdn}", "backend_fqdn": "localhost", "backend_port": 81, "frontend_fqdn": fqdn, **values}


def _add(client, kind, *ids, **body):
    answer = client.post("/changes", json={"kind": kind, "ids": list(ids), **body})
    assert answer.status_code == 202, answer.text
    return answer.json()


def _changes(client):
    return client.get("/changes").json()["changes"]


def _statuses(client):
    return [change["status"] for change in _changes(client)]


def _until(check, seconds=5):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if check():
            return
        time.sleep(0.01)
    raise AssertionError("This took too long")


def _all_finished(client):
    _until(lambda: set(_statuses(client)) <= {"done", "failed"})


class Gate:
    """Holds every change on the NAS until the test lets it through."""

    def __init__(self, nas):
        self.nas = nas
        self.started = []       # (api, method) in order
        self.running = 0
        self.most_at_once = 0
        self._lock = threading.Lock()
        self._open = threading.Semaphore(0)
        nas.before_answer = self._enter
        nas.after_change = self._leave

    def _enter(self, api, method):
        if method not in ("create", "update", "delete"):
            return
        with self._lock:
            self.started.append((api, method))
            self.running += 1
            self.most_at_once = max(self.most_at_once, self.running)
        self._open.acquire(timeout=5)

    def _leave(self, *_):
        with self._lock:
            self.running -= 1

    def let_through(self, count=1):
        for _ in range(count):
            self._open.release()

    def wait_for(self, count):
        _until(lambda: len(self.started) >= count)


@pytest.fixture
def gate(nas, connected):
    gate = Gate(nas)
    yield gate
    gate.let_through(100)


def test_the_answer_comes_before_the_save(connected, nas, gate):
    snapshot = _add(connected, "create", rule=_rule())
    assert [(c["kind"], c["label"]) for c in snapshot["changes"]] == [("create", "Rule new.example.com")]
    gate.wait_for(1)
    assert _statuses(connected) == ["saving"]
    assert nas.rules == {}
    gate.let_through()
    _all_finished(connected)
    assert _statuses(connected) == ["done"]
    assert len(nas.rules) == 1


def test_one_change_at_a_time_and_in_order(connected, nas, gate):
    ids = [nas.add_rule(fqdn=f"{n}.example.com") for n in "abc"]
    _add(connected, "update", ids[0], rule=_rule("a2.example.com"))
    gate.wait_for(1)
    _add(connected, "create", rule=_rule())
    _add(connected, "delete", ids[1])
    _add(connected, "profile-create", profile={"name": "Family", "rules": []})
    assert _statuses(connected) == ["saving", "waiting", "waiting", "waiting"]
    gate.let_through(10)
    _all_finished(connected)
    assert gate.started == [(RULES, "update"), (RULES, "create"), (RULES, "delete"), (PROFILES, "create")]
    assert gate.most_at_once == 1
    assert _statuses(connected) == ["done"] * 4


def test_other_api_users_wait_for_their_turn(connected, nas, gate):
    _add(connected, "create", rule=_rule("a.example.com"))
    gate.wait_for(1)
    answers = []
    caller = threading.Thread(target=lambda: answers.append(connected.post("/rules", json=_rule("b.example.com"))))
    caller.start()
    _until(lambda: len(_changes(connected)) == 2)
    gate.let_through(10)
    caller.join(5)
    assert answers[0].status_code == 200
    assert gate.most_at_once == 1


def test_the_page_cant_cancel_what_another_api_user_waits_for(connected, nas, gate):
    _add(connected, "create", rule=_rule("a.example.com"))
    gate.wait_for(1)
    answers = []
    caller = threading.Thread(target=lambda: answers.append(connected.post("/rules", json=_rule("b.example.com"))), daemon=True)
    caller.start()
    _until(lambda: len(_changes(connected)) == 2)
    refused = connected.delete(f"/changes/{_changes(connected)[1]['id']}")
    gate.let_through(10)
    caller.join(5)
    assert answers and answers[0].status_code == 200, "It never got an answer"
    assert refused.status_code == 409 and "Another program" in refused.json()["detail"]["message"]


def test_the_rest_of_the_app_works_during_a_save(connected, nas, gate):
    rule_id = nas.add_rule()
    _add(connected, "update", rule_id, rule=_rule("a.example.com"))
    gate.wait_for(1)
    assert len(connected.get("/rules").json()["data"]["entries"]) == 1
    assert connected.get(f"/rules/{rule_id}").status_code == 200
    assert connected.post("/rules/validate", json=_rule("c.example.com")).json()["valid"] is True


def test_a_check_doesnt_need_the_nas_while_it_saves(connected, nas, gate, monkeypatch):
    """Nobody knows whether DSM answers other questions in the middle of a save."""
    _add(connected, "create", rule=_rule())
    gate.wait_for(1)
    monkeypatch.setattr(nas_http, "NAS_TIMEOUT", (5, 0.1))
    nas.before_answer = lambda api, method: method == "list" and time.sleep(0.3)
    assert connected.post("/rules/validate", json=_rule("c.example.com")).json()["valid"] is True


# -- several changes of one rule ------------------------------------------------

def test_a_second_edit_replaces_the_one_that_waits(connected, nas, gate):
    busy, rule_id = nas.add_rule(), nas.add_rule(fqdn="b.example.com")
    _add(connected, "update", busy, rule=_rule("a.example.com"))
    gate.wait_for(1)
    _add(connected, "update", rule_id, rule=_rule("b.example.com", backend_port=1))
    changes = _add(connected, "update", rule_id, rule=_rule("b.example.com", backend_port=2))["changes"]
    assert [c["payload"]["rule"]["backend_port"] for c in changes[1:]] == [2]
    gate.let_through(10)
    _all_finished(connected)
    assert nas.rules[rule_id]["backend"]["port"] == 2
    assert len(gate.started) == 2


def test_an_edit_to_another_address_waits_until_the_address_is_free(connected, nas, gate):
    busy, moving, leaving = [nas.add_rule(fqdn=f"{n}.example.com") for n in ("busy", "a", "b")]
    _add(connected, "update", busy, rule=_rule("busy.example.com"))
    gate.wait_for(1)
    _add(connected, "update", moving, rule=_rule("a.example.com", backend_port=1))
    _add(connected, "delete", leaving)
    _add(connected, "update", moving, rule=_rule("b.example.com"))
    kinds = [change["kind"] for change in _add(connected, "update", moving, rule=_rule("B.example.com", backend_port=2))["changes"]]
    assert kinds == ["update", "update", "delete", "update"], "Not ahead of the delete, and no third one"
    # Back again: this one has to come last too, not in place of the first
    _add(connected, "update", moving, rule=_rule("a.example.com", backend_port=3))
    gate.let_through(10)
    _all_finished(connected)
    assert nas.rules[moving]["frontend"]["fqdn"] == "a.example.com"
    assert nas.rules[moving]["backend"]["port"] == 3


def test_a_corrected_address_replaces_the_wrong_one(connected, nas, gate):
    busy, rule_id = nas.add_rule(fqdn="busy.example.com"), nas.add_rule()
    _add(connected, "update", busy, rule=_rule("busy.example.com"))
    gate.wait_for(1)
    _add(connected, "update", rule_id, rule=_rule("tpyo.example.com"))
    changes = _add(connected, "update", rule_id, rule=_rule("typo.example.com"))["changes"]
    assert [c["payload"]["rule"]["frontend_fqdn"] for c in changes] == ["busy.example.com", "typo.example.com"]


def test_an_edit_during_the_save_waits_behind_it(connected, nas, gate):
    rule_id = nas.add_rule()
    _add(connected, "update", rule_id, rule=_rule("a.example.com", backend_port=1))
    gate.wait_for(1)
    _add(connected, "update", rule_id, rule=_rule("a.example.com", backend_port=2))
    assert _statuses(connected) == ["saving", "waiting"]
    gate.let_through(10)
    _all_finished(connected)
    assert nas.rules[rule_id]["backend"]["port"] == 2


def test_turning_off_and_on_again_saves_nothing(connected, nas, gate):
    busy, rule_id = nas.add_rule(), nas.add_rule(fqdn="b.example.com")
    _add(connected, "update", busy, rule=_rule("a.example.com"))
    gate.wait_for(1)
    _add(connected, "turn-off", rule_id)
    changes = _add(connected, "turn-on", rule_id)["changes"]
    assert [c["kind"] for c in changes[1:]] == ["turn-on"]
    gate.let_through(10)
    _all_finished(connected)
    assert len(gate.started) == 1


def test_deletes_go_together_and_replace_waiting_edits(connected, nas, gate):
    ids = [nas.add_rule(fqdn=f"{n}.example.com") for n in "abcd"]
    _add(connected, "update", ids[0], rule=_rule("a2.example.com"))
    gate.wait_for(1)
    _add(connected, "update", ids[1], rule=_rule("b2.example.com"))
    _add(connected, "delete", ids[1], names={ids[1]: "Photos"})
    _add(connected, "delete", ids[2], ids[3])
    assert [c["label"] for c in _changes(connected)][1:] == ["Photos", "2 rules"]
    refused = connected.post("/changes", json={"kind": "update", "ids": [ids[1]], "rule": _rule()})
    assert refused.status_code == 409 and "waiting to be deleted" in refused.json()["detail"]["message"]
    gate.let_through(10)
    _all_finished(connected)
    assert list(nas.rules) == [ids[0]]
    assert gate.started == [(RULES, "update"), (RULES, "delete")]


def test_the_same_new_rule_twice_is_one(connected, nas, gate):
    _add(connected, "delete", nas.add_rule())
    gate.wait_for(1)
    _add(connected, "create", rule=_rule())
    _add(connected, "create", rule=_rule())
    assert len(_changes(connected)) == 2


def test_a_waiting_rule_already_takes_its_address(connected, nas, gate):
    old = nas.add_rule(fqdn="old.example.com")
    _add(connected, "update", old, rule=_rule("moved.example.com"))
    gate.wait_for(1)
    _add(connected, "create", rule=_rule("next.example.com"))

    def valid(fqdn):
        return connected.post("/rules/validate", json=_rule(fqdn)).json()["valid"]

    assert [valid(f"{n}.example.com") for n in ("moved", "next", "old", "free")] == [False, False, True, True]
    result = connected.post("/rules/import?background=true", json=[
        {"description": "x", "backend": {"fqdn": "localhost", "port": 1}, "frontend": {"fqdn": "NEXT.example.com", "port": 443}}
    ]).json()
    assert (result["skipped"], result["queued"]) == (1, 0)


def test_the_check_of_the_form_doesnt_wait_for_a_busy_nas(connected, nas, gate, monkeypatch):
    monkeypatch.setattr(import_export, "_PATIENCE_DURING_A_SAVE", 0.1)
    _add(connected, "create", rule=_rule())
    gate.wait_for(1)
    held, enter = threading.Event(), nas.before_answer
    nas.before_answer = lambda api, method: held.wait(3) if method == "list" else enter(api, method)
    began = time.monotonic()
    answer = connected.post("/rules/validate", json=_rule("other.example.com")).json()
    held.set()
    assert time.monotonic() - began < 2
    assert answer == {"valid": True, "conflicts": [], "errors": []}


def test_a_waiting_change_can_be_cancelled_but_not_a_running_one(connected, nas, gate):
    _add(connected, "create", rule=_rule("a.example.com"))
    gate.wait_for(1)
    _add(connected, "create", rule=_rule("b.example.com"))
    running, waiting = _changes(connected)
    refused = connected.delete(f"/changes/{running['id']}")
    assert refused.status_code == 409 and "already saving" in refused.json()["detail"]["message"]
    assert connected.delete(f"/changes/{waiting['id']}").status_code == 200
    assert connected.delete(f"/changes/{waiting['id']}").status_code == 404
    gate.let_through(10)
    _all_finished(connected)
    assert len(nas.rules) == 1


# -- failures -------------------------------------------------------------------

def test_a_refusal_fails_that_change_only_and_can_be_tried_again(connected, nas):
    rule_id = nas.add_rule()
    nas.fail[(RULES, "update")] = 105
    _add(connected, "update", rule_id, rule=_rule("a.example.com", backend_port=5))
    _add(connected, "create", rule=_rule())
    _all_finished(connected)
    failed, done = _changes(connected)
    assert (failed["status"], done["status"]) == ("failed", "done")
    assert "isn't allowed" in failed["error"]
    assert failed["payload"]["rule"]["backend_port"] == 5
    assert nas.rules[rule_id]["backend"]["port"] == 8080

    nas.fail.clear()
    assert connected.post(f"/changes/{failed['id']}/retry").status_code == 200
    _all_finished(connected)
    assert "failed" not in _statuses(connected)
    assert nas.rules[rule_id]["backend"]["port"] == 5
    assert connected.post(f"/changes/{done['id']}/retry").status_code == 409


def test_a_new_edit_replaces_the_one_that_failed(connected, nas):
    rule_id = nas.add_rule()
    nas.fail[(RULES, "update")] = 105
    _add(connected, "update", rule_id, rule=_rule("a.example.com"))
    _all_finished(connected)
    nas.fail.clear()
    _add(connected, "update", rule_id, rule=_rule("b.example.com"))
    _all_finished(connected)
    assert _statuses(connected) == ["done"]


def test_a_failed_edit_doesnt_stay_beside_a_newer_one(connected, nas, gate):
    """"Try again" on the old one would undo the new one."""
    rule_id = nas.add_rule()
    _add(connected, "update", rule_id, rule=_rule("a.example.com", backend_port=1))
    gate.wait_for(1)
    _add(connected, "update", rule_id, rule=_rule("a.example.com", backend_port=2))
    nas.fail[(RULES, "update")] = 105
    gate.let_through()
    _until(lambda: "saving" in _statuses(connected)[-1:])
    nas.fail.clear()
    gate.let_through()
    _all_finished(connected)
    assert _statuses(connected) == ["done"]
    assert nas.rules[rule_id]["backend"]["port"] == 2


def test_a_change_the_nas_ignored_isnt_called_saved(connected, nas):
    rule_id = nas.add_rule()
    nas.ignore_updates = True
    _add(connected, "turn-off", rule_id)
    _all_finished(connected)
    assert _statuses(connected) == ["failed"]


def test_a_slow_save_is_checked_before_it_counts(connected, nas, monkeypatch):
    """The time limit passes while DSM is still working. The change shows up later."""
    monkeypatch.setattr(nas_http, "NAS_CHANGE_TIMEOUT", (5, 0.1))
    monkeypatch.setattr(nas_http, "CHECK_PAUSES", (0.1, 0.1, 0.1, 0.1, 0.1, 0.1))
    nas.before_answer = lambda api, method: method == "create" and time.sleep(0.4)
    _add(connected, "create", rule=_rule())
    seen = set()

    def finished():
        seen.update(_statuses(connected))
        return seen & {"done", "failed"}

    _until(finished)
    assert seen >= {"checking", "done"} and "failed" not in seen


def test_a_lost_save_fails_and_trying_again_doesnt_make_two(connected, nas):
    nas.after_change = lambda *_: "drop the connection"
    nas.ignore_updates = True
    rule_id = nas.add_rule()
    _add(connected, "update", rule_id, rule=_rule("a.example.com", backend_port=5))
    _all_finished(connected)
    (failed,) = _changes(connected)
    assert failed["status"] == "failed" and "didn't confirm" in failed["error"]

    # Meanwhile DSM did finish it
    nas.rules[rule_id]["backend"]["port"] = 5
    nas.rules[rule_id]["description"] = "Rule a.example.com"
    sent = len(nas.calls(RULES, "update"))
    connected.post(f"/changes/{failed['id']}/retry")
    _all_finished(connected)
    assert _statuses(connected) == ["done"]
    assert len(nas.calls(RULES, "update")) == sent


def test_an_unchanged_rule_isnt_saved_again(connected, nas):
    rule_id = nas.add_rule()
    for _ in range(2):
        _add(connected, "update", rule_id, rule=_rule("a.example.com"))
        _all_finished(connected)
    assert _statuses(connected) == ["done", "done"]
    assert len(nas.calls(RULES, "update")) == 1


@pytest.mark.parametrize("kind", ["delete", "create", "profile-create", "turn-off"])
def test_the_time_limit_grows_with_the_rules(connected, nas, monkeypatch, kind):
    """100 rules take longer than the two minutes that used to be the limit."""
    monkeypatch.setattr(nas_http, "NAS_CHANGE_TIMEOUT", (5, 0.1))
    monkeypatch.setattr(nas_http, "MORE_TIME_PER_RULE", 0.2)
    ids = [nas.add_rule(fqdn=f"{n}.example.com") for n in "abc"]
    nas.before_answer = lambda api, method: method in ("create", "update", "delete") and time.sleep(0.3)
    body = {"create": {"rule": _rule()}, "profile-create": {"profile": {"name": "Family", "rules": []}}}
    _add(connected, kind, *([] if kind in body else ids[:1]), **body.get(kind, {}))
    seen = set()
    _until(lambda: seen.update(_statuses(connected)) or "done" in seen)
    assert "checking" not in seen


# -- the NAS login and the connection ----------------------------------------------

def test_a_nas_login_that_ends_keeps_the_changes(connected, nas, gate):
    nas.otp = "123456"
    _add(connected, "create", rule=_rule("a.example.com"))
    gate.wait_for(1)
    _add(connected, "create", rule=_rule("b.example.com"))
    nas.sessions.clear()
    nas.devices.clear()
    gate.let_through(10)
    _until(lambda: connected.get("/changes").json()["hold"])
    snapshot = connected.get("/changes").json()
    assert snapshot["hold"]["reason"] == "login"
    assert [c["status"] for c in snapshot["changes"]] == ["waiting", "waiting"]

    assert connected.post("/auth/first-login", json={"otp_code": "123456"}).status_code == 200
    _all_finished(connected)
    assert _statuses(connected) == ["done", "done"]
    assert connected.get("/changes").json()["hold"] is None
    assert len(nas.rules) == 2


def test_a_lost_answer_and_then_a_lost_login_dont_make_two(connected, nas):
    """The NAS did make the profile, so the next try has to look for it first."""
    nas.otp = "123456"

    def lose_both(*_):
        nas.after_change = None
        nas.sessions.clear()
        nas.devices.clear()
        return "drop the connection"

    nas.after_change = lose_both
    _add(connected, "profile-create", profile={"name": "Family", "rules": []})
    _until(lambda: connected.get("/changes").json()["hold"])
    assert connected.post("/auth/first-login", json={"otp_code": "123456"}).status_code == 200
    _all_finished(connected)
    assert _statuses(connected) == ["done"]
    assert len(nas.profiles) == 1


def test_a_web_login_that_ends_stops_nothing(connected, nas, gate, anonymous):
    _add(connected, "create", rule=_rule("a.example.com"))
    gate.wait_for(1)
    _add(connected, "create", rule=_rule("b.example.com"))
    connected.post("/auth/logout")
    assert connected.get("/changes").status_code == 401
    assert anonymous.post("/changes", json={"kind": "delete", "ids": ["x"]}).status_code == 401
    gate.let_through(10)
    _until(lambda: len(nas.rules) == 2)


def test_changes_wait_while_the_nas_is_off(connected, nas, monkeypatch):
    monkeypatch.setattr(save_line_module, "_TRY_AGAIN_AFTER", 0.2)
    from app.core.synology import SynoReverseProxyManager
    real, calls = SynoReverseProxyManager.create_rule, []

    def unreachable(self, rule):
        calls.append(rule)
        if len(calls) == 1:
            raise nas_http.NasRequestError("The connection failed.", not_reached=True)
        return real(self, rule)

    monkeypatch.setattr(SynoReverseProxyManager, "create_rule", unreachable)
    _add(connected, "create", rule=_rule())
    _until(lambda: connected.get("/changes").json()["hold"])
    assert connected.get("/changes").json()["hold"] == {"reason": "unreachable", "message": "The connection failed."}
    _all_finished(connected)
    assert _statuses(connected) == ["done"] and len(calls) == 2
    assert _changes(connected)[0]["attempts"] == 1, "Three tries that a restart broke off end it, and this was none"


def test_a_restarting_web_server_doesnt_fail_a_change(connected, nas, monkeypatch):
    """Something in front of DSM can answer for it, just after another save."""
    monkeypatch.setattr(save_line_module, "_TRY_AGAIN_AFTER", 0.2)
    rule_id = nas.add_rule()
    nas.raw_answer = (502, {}, b"<html>Bad Gateway</html>")
    _add(connected, "update", rule_id, rule=_rule("a.example.com"))
    _until(lambda: connected.get("/changes").json()["hold"])
    assert _statuses(connected) == ["waiting"]
    nas.raw_answer = None
    _all_finished(connected)
    assert _statuses(connected) == ["done"]


def test_on_hold_a_waiting_caller_gets_an_answer(connected, nas):
    save_line._hold = {"reason": "login", "message": "x", "until": None}
    assert connected.post("/rules", json=_rule()).status_code == 200
    assert save_line._hold is None


# -- restarts --------------------------------------------------------------------

def _restart(monkeypatch, usual=0.0):
    """Stop the line in the middle of what it does, and start a new one from its file."""
    stored = save_line.file.read_text()
    line = save_line_module.SaveLine(save_line.file, save_line._open_manager, save_line._save, save_line._explain)
    data = json.loads(stored)
    data["seconds"] = [usual]
    save_line.file.write_text(json.dumps(data))
    monkeypatch.setattr("app.api.saves.save_line", line)
    line.start()
    return line


def test_a_restart_goes_on_with_what_waited(connected, nas, gate, monkeypatch):
    _add(connected, "create", rule=_rule("a.example.com"))
    gate.wait_for(1)
    _add(connected, "create", rule=_rule("b.example.com"))
    _add(connected, "delete", nas.add_rule(fqdn="c.example.com"))
    assert save_line.file.stat().st_mode & 0o077 == 0
    _restart(monkeypatch)
    gate.let_through(10)
    _all_finished(connected)
    assert sorted(r["frontend"]["fqdn"] for r in nas.rules.values()) == ["a.example.com", "b.example.com"]


def test_after_a_restart_a_finished_save_isnt_repeated(connected, nas, gate, monkeypatch):
    """The NAS had saved the rule, but the app stopped before the answer came."""
    _add(connected, "create", rule=_rule())
    gate.wait_for(1)
    stored = save_line.file.read_text()
    gate.let_through()
    _all_finished(connected)
    save_line.file.write_text(stored)
    line = _restart(monkeypatch, usual=0.4)
    assert [c.status for c in line.unfinished()] == ["checking"]
    _all_finished(connected)
    assert _statuses(connected) == ["done"]
    assert gate.started == [(RULES, "create")]


def test_a_change_that_stops_the_app_each_time_ends_as_failed(connected, nas, monkeypatch):
    save_line.file.write_text(json.dumps({"changes": [
        {"kind": "create", "label": "x", "payload": {"rule": _rule()}, "status": "saving", "attempts": 3}
    ]}))
    line = save_line_module.SaveLine(save_line.file, save_line._open_manager, save_line._save, save_line._explain)
    line.start()
    assert [c["status"] for c in line.snapshot()["changes"]] == ["failed"]


def _start_with(monkeypatch, *changes):
    """Start the app with these in its file."""
    save_line.file.write_text(json.dumps({"changes": [{"label": "x", "payload": {}, **change} for change in changes]}))
    return _restart(monkeypatch)


@pytest.mark.parametrize("hours, is_made", [(23, True), (25, False)])
def test_a_change_that_waited_over_a_day_isnt_made_by_itself(connected, nas, monkeypatch, hours, is_made):
    """The rule may have been changed with DSM or an older version meanwhile."""
    rule_id = nas.add_rule()
    _start_with(monkeypatch, {"kind": "delete", "ids": [rule_id], "created_at": time.time() - hours * 3600})
    _all_finished(connected)
    assert (rule_id not in nas.rules) is is_made
    if not is_made:
        (change,) = _changes(connected)
        assert change["status"] == "failed" and "waited for 1 day." in change["error"]


def test_an_old_change_can_be_made_or_dropped(connected, nas, monkeypatch):
    first, second = nas.add_rule(fqdn="a.example.com"), nas.add_rule(fqdn="b.example.com")
    old = {"kind": "turn-off", "created_at": time.time() - 3 * 86400}
    _start_with(monkeypatch, {**old, "id": "1", "ids": [first]}, {**old, "id": "2", "ids": [second]})
    _all_finished(connected)
    assert ["waited for 3 days." in change["error"] for change in _changes(connected)] == [True, True]
    _restart(monkeypatch)
    assert _statuses(connected) == ["failed", "failed"], "Another restart must not make them either"
    assert connected.post("/changes/1/retry").status_code == 200
    assert connected.delete("/changes/2").status_code == 200
    _all_finished(connected)
    assert _statuses(connected) == ["done"]
    assert nas.rules[first]["frontend"]["acl"] and not nas.rules[second]["frontend"]["acl"]


def test_an_old_change_that_was_cut_off_isnt_repeated_by_itself(connected, nas, monkeypatch):
    """Looking whether the NAS has it isn't enough: a newer edit looks like a lost one."""
    rule_id = nas.add_rule(fqdn="new.example.com")
    then = time.time() - 2 * 86400
    _start_with(monkeypatch, {"kind": "update", "ids": [rule_id], "payload": {"rule": _rule(backend_port=1111)},
                              "status": "saving", "attempts": 1, "created_at": then, "started_at": then})
    _all_finished(connected)
    (change,) = _changes(connected)
    assert change["status"] == "failed" and "may already have been made" in change["error"]
    assert nas.rules[rule_id]["backend"]["port"] == 8080


def test_a_new_change_goes_past_an_old_one(connected, nas, monkeypatch):
    """An old delete must not stand in the way of an edit."""
    rule_id = nas.add_rule(fqdn="new.example.com")
    _start_with(monkeypatch, {"kind": "delete", "ids": [rule_id], "created_at": time.time() - 2 * 86400})
    _all_finished(connected)
    _add(connected, "update", rule_id, rule=_rule(backend_port=2222))
    _until(lambda: nas.rules[rule_id]["backend"]["port"] == 2222)


def test_a_day_without_a_nas_login_also_counts(connected, nas):
    """The app ran all the time, but nobody connected it to the NAS again."""
    rule_id = nas.add_rule()
    nas.sessions.clear()
    nas.login_error = 400
    _add(connected, "delete", rule_id)
    _until(lambda: connected.get("/changes").json()["hold"])
    save_line.unfinished()[0].created_at -= 2 * 86400
    nas.login_error = None
    connected.post("/changes/resume")
    _all_finished(connected)
    assert _statuses(connected) == ["failed"]
    assert rule_id in nas.rules


@pytest.fixture
def on_hold(connected):
    """Everything waits, as after a refused NAS login, until the returned function is called."""
    save_line._hold = {"reason": "login", "message": "", "until": None}

    def go_on():
        connected.post("/changes/resume")
        _all_finished(connected)
    return go_on


def _make_older(hours):
    for change in save_line.unfinished():
        change.created_at -= hours * 3600


@pytest.mark.parametrize("kind", ["create", "update", "delete"])
def test_asking_for_the_same_again_counts_from_then(connected, nas, on_hold, kind):
    rule_id = nas.add_rule(fqdn="a.example.com")
    ids = [] if kind == "create" else [rule_id]
    body = {} if kind == "delete" else {"rule": _rule("b.example.com" if kind == "create" else "a.example.com")}
    _add(connected, kind, *ids, **body)
    _make_older(20)
    _add(connected, kind, *ids, **body)
    _make_older(20)
    on_hold()
    assert [(c["kind"], c["status"]) for c in _changes(connected)] == [(kind, "done")]


def test_a_new_delete_doesnt_bring_back_an_old_bigger_one(connected, nas, on_hold):
    first, second = nas.add_rule(fqdn="a.example.com"), nas.add_rule(fqdn="b.example.com")
    _add(connected, "delete", first, second)
    _make_older(48)
    _add(connected, "delete", first)
    on_hold()
    assert first not in nas.rules and second in nas.rules


def test_an_old_edit_doesnt_stay_beside_a_newer_one(connected, nas, on_hold):
    """Trying the old one again would undo the newer one."""
    rule_id, other = nas.add_rule(fqdn="a.example.com"), nas.add_rule(fqdn="b.example.com")
    _add(connected, "update", rule_id, rule=_rule("a.example.com", backend_port=1111))
    _add(connected, "update", other, rule=_rule("b.example.com", backend_port=1))
    _make_older(20)
    _add(connected, "update", rule_id, rule=_rule("c.example.com", backend_port=2222))
    _make_older(10)
    on_hold()
    assert nas.rules[rule_id]["backend"]["port"] == 2222
    assert [c["ids"] for c in _changes(connected) if c["status"] == "failed"] == [[other]]


def test_a_damaged_file_is_kept(connected, nas):
    save_line.file.write_text('{"changes": [{"ki')
    save_line.start()
    kept = save_line.file.with_suffix(".damaged")
    assert kept.exists()
    kept.unlink()


# -- several rules at once -------------------------------------------------------------

def test_switching_several_rules_reports_each(connected, nas):
    ids = [nas.add_rule(fqdn=f"{n}.example.com") for n in "ab"]
    snapshot = _add(connected, "turn-off", *ids, "gone", names={ids[0]: "Photos"})
    assert snapshot["changes"][0]["label"] == "Photos"
    assert {(c["group"]["label"], c["group"]["size"]) for c in snapshot["changes"]} == {("3 rules", 3)}
    _all_finished(connected)
    assert _statuses(connected) == ["done", "done", "failed"]


def test_an_import_answers_at_once(connected, nas, gate):
    taken = nas.add_rule(fqdn="a.example.com")
    file = [
        {"description": n, "backend": {"fqdn": "localhost", "port": 1}, "frontend": {"fqdn": f"{n}.example.com", "port": 443}}
        for n in "aabcb"
    ]
    file[3]["enabled"] = False
    result = connected.post("/rules/import?background=true", json={"rules": [*file, {"description": "broken"}]}).json()
    assert (result["queued"], result["skipped"], result["failed"]) == (2, 3, 1)
    assert result["skipped_rules"][0]["existing_rule_id"] == taken
    gate.wait_for(1)
    gate.let_through(10)
    _all_finished(connected)
    entries = connected.get("/rules").json()["data"]["entries"]
    assert sorted((e["description"], e["enabled"]) for e in entries) == [("Rule", True), ("b", True), ("c", False)]


def test_a_long_import_is_counted_whole(connected, nas, gate):
    """Each save takes most of a minute, and finished changes are listed for one minute."""
    connected.post("/rules/import?background=true", json=[
        {"description": n, "backend": {"fqdn": "localhost", "port": 1}, "frontend": {"fqdn": f"{n}.example.com", "port": 443}}
        for n in "ab"
    ])
    gate.wait_for(1)
    gate.let_through()
    gate.wait_for(2)
    save_line._changes[0].finished_at -= 61
    gate.let_through()
    _all_finished(connected)
    assert _statuses(connected) == ["done", "done"]
    save_line._changes[1].finished_at -= 61
    assert _changes(connected) == []


# -- access profiles -------------------------------------------------------------------

def test_access_profiles_go_through_the_line(connected, nas):
    uuid = nas.add_profile()
    _add(connected, "profile-update", uuid, profile={"name": "Home", "rules": []})
    _all_finished(connected)
    assert nas.profiles[uuid]["name"] == "Home"
    _add(connected, "profile-delete", uuid, names={uuid: "Home"})
    _all_finished(connected)
    assert nas.profiles == {}
    assert [c["label"] for c in _changes(connected)] == ["Home", "Home"]


def test_the_off_profile_is_refused_at_once(connected, nas):
    connected.post("/rules/switch", json={"ids": [nas.add_rule()], "enabled": False})
    (uuid,) = nas.profiles
    answer = connected.post("/changes", json={"kind": "profile-delete", "ids": [uuid]})
    assert answer.status_code == 409 and "turned off" in answer.json()["detail"]["message"]


# -- what the page shows ----------------------------------------------------------------

def test_the_estimate_comes_from_measured_saves(connected, nas, gate):
    assert connected.get("/changes").json()["estimate"] is None
    save_line._seconds = [40.0, 50.0, 45.0]
    for n in "ab":
        _add(connected, "create", rule=_rule(f"{n}.example.com"))
    gate.wait_for(1)
    estimate = connected.get("/changes").json()["estimate"]
    assert estimate["usual"] == 45 and 43 <= estimate["current"] <= 45 and 88 <= estimate["all"] <= 90
    save_line._changes[0].started_at -= 60
    late = connected.get("/changes").json()
    assert late["estimate"]["current"] is None and late["estimate"]["all"] == 45
    assert late["changes"][0]["seconds"] >= 60


def test_the_revision_tells_other_pages_to_load_the_rules(connected, nas):
    before = connected.get("/changes").json()["revision"]
    assert connected.get("/changes").json()["revision"] == before
    _add(connected, "create", rule=_rule())
    _all_finished(connected)
    assert connected.get("/changes").json()["revision"] != before


def test_finished_changes_disappear_after_a_while(connected, nas):
    _add(connected, "create", rule=_rule())
    _all_finished(connected)
    save_line._changes[0].finished_at -= 61
    assert _changes(connected) == []


@pytest.mark.parametrize("body", [
    {"kind": "explode"}, {"kind": "create"}, {"kind": "update", "ids": ["a", "b"], "rule": _rule()},
    {"kind": "delete"}, {"kind": "profile-delete", "ids": ["not a uuid"]}, {"kind": "profile-create"},
])
def test_incomplete_changes_are_refused(connected, nas, body):
    assert connected.post("/changes", json=body).status_code == 422
    assert _changes(connected) == []
