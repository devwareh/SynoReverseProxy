"""What each change in the waiting line does on the NAS.

Every change of a rule or an access profile is made here, whichever route asked for it.
See app/core/save_line.py for the line itself.

A change can be made twice: after a restart, and when someone tries a failed one again.
So each of these first looks whether the NAS already has it.
"""
import logging
import uuid
from typing import Any, Dict, List, Optional

from fastapi import HTTPException

from app.api.dependencies import open_manager
from app.api.results import require_success
from app.core import rule_switch
from app.core.config import DATA_DIR
from app.core.nas_http import NasRequestError
from app.core.rule_match import frontend_key, rules_match_exactly
from app.core.save_line import Change, LineError, Problem, SaveLine
from app.core.synology import SynoReverseProxyManager, get_entries, get_entry_id

_logger = logging.getLogger(__name__)


def protect_off_profile(mgr: SynoReverseProxyManager, profile_id: str) -> None:
    """Refuse to change the profile that keeps rules turned off.

    Without it, the rules that are off could be reached by everyone again.
    """
    try:
        count = rule_switch.count_off_rules(mgr, profile_id)
    except rule_switch.SwitchError as exc:
        raise HTTPException(status_code=502, detail={"error": "nas_error", "message": str(exc)})
    if count:
        raise HTTPException(
            status_code=409,
            detail={
                "error": "profile_in_use",
                "message": f"This profile keeps {count} rule(s) turned off. Turn them on first.",
            }
        )


# ---------------------------------------------------------------------------
# Rules
# ---------------------------------------------------------------------------

def _find_by_address(mgr: SynoReverseProxyManager, rule: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    key = frontend_key(rule["frontend"]["fqdn"], rule["frontend"]["port"])
    for entry in get_entries(mgr.list_rules()):
        frontend = entry.get("frontend") or {}
        if frontend_key(frontend.get("fqdn"), frontend.get("port")) == key:
            return entry
    return None


def _create(mgr: SynoReverseProxyManager, change: Change) -> Dict[str, Any]:
    fields = change.payload["rule"]
    rule = mgr.build_rule(**fields)
    rule_switch.check_profile(mgr, fields.get("acl"))
    starts_off = change.payload.get("enabled") is False
    if starts_off:
        rule["frontend"]["acl"] = rule_switch.ensure_off_profile(mgr)

    def is_stored() -> bool:
        stored = _find_by_address(mgr, rule)
        return bool(stored) and rules_match_exactly(rule, stored) and stored.get("description") == rule["description"]

    if change.attempts > 1 and is_stored():
        result = {"success": True}
    else:
        result = require_success(mgr.confirmed(lambda: mgr.create_rule(rule), is_stored), "create the rule")

    if starts_off and fields.get("acl") != rule["frontend"]["acl"]:
        try:
            stored = _find_by_address(mgr, rule)
            if stored:
                rule_switch.remember_off(get_entry_id(stored), fields.get("acl"))
        except (OSError, rule_switch.SwitchError, NasRequestError, HTTPException):
            _logger.warning("The access profile of an imported rule couldn't be saved.", exc_info=True)
            raise rule_switch.SwitchError(
                "Created and turned off, but its access control profile couldn't be saved. "
                "Choose it again before you turn the rule on."
            )
    return result


def _update(mgr: SynoReverseProxyManager, change: Change) -> Dict[str, Any]:
    rule = mgr.build_rule(**change.payload["rule"])
    return require_success(rule_switch.update_rule(mgr, change.ids[0], rule), "change the rule")


def _delete(mgr: SynoReverseProxyManager, batch: List[Change]) -> Dict[str, Any]:
    ids = list(dict.fromkeys(rule_id for change in batch for rule_id in change.ids))

    def still_there() -> List[str]:
        listed = require_success(mgr.list_rules(), "list the rules", status_code=502)
        stored = {get_entry_id(entry) for entry in get_entries(listed)}
        return [rule_id for rule_id in ids if rule_id in stored]

    left = still_there()
    result = {"success": True}
    if left:
        result = require_success(
            mgr.confirmed(lambda: mgr.delete_rules(left), lambda: not still_there()),
            "delete the rule" if len(left) == 1 else "delete the rules",
        )
    rule_switch.forget(ids)
    return result


def _switch(mgr: SynoReverseProxyManager, change: Change) -> Dict[str, Any]:
    switch = rule_switch.turn_on if change.kind == "turn-on" else rule_switch.turn_off
    switch(mgr, change.ids[0])
    return {"success": True}


# ---------------------------------------------------------------------------
# Access profiles
# ---------------------------------------------------------------------------

def _profiles(mgr: SynoReverseProxyManager) -> List[Dict[str, Any]]:
    return get_entries(require_success(mgr.list_acl_profiles(), "list the access control profiles", status_code=502))


def _save_profile(mgr: SynoReverseProxyManager, change: Change) -> Dict[str, Any]:
    name, rules = change.payload["profile"]["name"], change.payload["profile"]["rules"]
    profile_id = change.ids[0] if change.ids else None

    def is_stored() -> bool:
        return any(
            stored.get("name") == name and stored.get("rules") == rules
            for stored in _profiles(mgr) if profile_id in (None, stored.get("UUID"))
        )

    if profile_id:
        protect_off_profile(mgr, profile_id)
    if (profile_id or change.attempts > 1) and is_stored():
        return {"success": True}
    if profile_id:
        return require_success(
            mgr.confirmed(lambda: mgr.update_acl_profile(profile_id, name, rules), is_stored),
            "change the access control profile",
        )
    return require_success(
        mgr.confirmed(lambda: mgr.create_acl_profile(name, rules), is_stored), "create the access control profile"
    )


def _delete_profile(mgr: SynoReverseProxyManager, change: Change) -> Dict[str, Any]:
    profile_id = change.ids[0]
    protect_off_profile(mgr, profile_id)

    def is_gone() -> bool:
        return all(stored.get("UUID") != profile_id for stored in _profiles(mgr))

    if is_gone():
        return {"success": True}
    return require_success(
        mgr.confirmed(lambda: mgr.delete_acl_profiles([profile_id]), is_gone), "delete the access control profile"
    )


# ---------------------------------------------------------------------------
# The line
# ---------------------------------------------------------------------------

_HOW = {
    "create": _create,
    "update": _update,
    "turn-on": _switch,
    "turn-off": _switch,
    "profile-create": _save_profile,
    "profile-update": _save_profile,
    "profile-delete": _delete_profile,
}


def _save(mgr: SynoReverseProxyManager, batch: List[Change]) -> Dict[str, Any]:
    first = batch[0]
    return _delete(mgr, batch) if first.kind == "delete" else _HOW[first.kind](mgr, first)


def _explain(exc: Exception) -> Problem:
    """What went wrong, in words for the user, and whether the changes after it have to wait."""
    if isinstance(exc, HTTPException):
        detail = exc.detail if isinstance(exc.detail, dict) else {"message": str(exc.detail)}
        hold = {"nas_unavailable": "unreachable", "nas_login_refused": "login"}.get(detail.get("error"))
        if detail.get("requires_first_login"):
            hold = "login"
        return Problem(detail.get("message") or "The NAS refused this change.", hold)
    if isinstance(exc, NasRequestError):
        return Problem(str(exc), "unreachable" if exc.not_reached else None)
    if isinstance(exc, rule_switch.SwitchError):
        return Problem(str(exc))
    _logger.error("Unexpected error in a change", exc_info=exc)
    return Problem("Something went wrong in this app. The backend log has the details.")


save_line = SaveLine(DATA_DIR / "changes.json", open_manager, _save, _explain)


def refused_by_line(exc: LineError) -> HTTPException:
    return HTTPException(status_code=409, detail={"error": "change_refused", "message": str(exc)})


def add(changes: List[Change]) -> List[Change]:
    try:
        return save_line.add(changes)
    except LineError as exc:
        raise refused_by_line(exc)


def save_now(kind: str, label: str, payload: Dict[str, Any], ids: Optional[List[str]] = None) -> Dict[str, Any]:
    """Put a change in the line and wait for the answer. For callers of the API other than the page."""
    (change,) = add([Change(kind, label, payload, ids or [], awaited=True)])
    return save_line.wait(change)


def grouped(changes: List[Change], label: str) -> List[Change]:
    """Mark changes that were made with one click, so that the page can count them together."""
    if len(changes) > 1:
        group = {"id": uuid.uuid4().hex, "label": label, "size": len(changes)}
        for change in changes:
            change.group = group
    return changes


def with_waiting(mgr: SynoReverseProxyManager, entries: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """The rules as they will be once everything in the line is saved."""
    rules = list(entries)
    for change in save_line.unfinished():
        if change.kind == "delete":
            rules = [rule for rule in rules if get_entry_id(rule) not in change.ids]
        elif change.kind == "create":
            rules.append(mgr.build_rule(**change.payload["rule"]))
        elif change.kind == "update":
            edited = {**mgr.build_rule(**change.payload["rule"]), "UUID": change.ids[0]}
            rules = [edited if get_entry_id(rule) == change.ids[0] else rule for rule in rules]
    return rules
