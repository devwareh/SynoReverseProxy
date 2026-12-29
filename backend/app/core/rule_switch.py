"""Turn a rule off and on again without deleting it.

DSM has no on/off switch for reverse proxy rules. A rule that is "off" gets an
access control profile that refuses everyone. The rule keeps its ID, and with it
the certificate that DSM has assigned to it, which deleting and re-creating the
rule would lose. It also stays visible and editable in DSM.

The profile a rule had before is kept in ``data/disabled_rules.json``. When that is
unknown, turning the rule on is refused: guessing "no profile" would open a
restricted rule to everyone.
"""
import copy
import json
import logging
import threading
from typing import Any, Dict, List, Optional

from app.core.config import DATA_DIR
from app.core.nas_errors import nas_error_detail
from app.core.rule_match import rules_match_exactly
from app.core.synology import SynoReverseProxyManager, get_entries, get_entry_id
from app.utils.files import write_private_file

_logger = logging.getLogger(__name__)

STORE_FILE = DATA_DIR / "disabled_rules.json"
OFF_PROFILE_NAME = "SynoReverseProxy Off"
# An empty address is DSM's catch-all
OFF_PROFILE_RULES = [{"access": False, "address": ""}]

_lock = threading.RLock()


class SwitchError(Exception):
    """A rule couldn't be switched. ``str()`` is written for the user."""


class RuleGoneError(SwitchError):
    """The rule was deleted in the meantime."""


# ---------------------------------------------------------------------------
# What this app remembers
# ---------------------------------------------------------------------------

def _load(to_change: bool = False) -> Dict[str, Any]:
    """``{"off_profile": uuid or None, "previous_acl": {rule uuid: acl or None}}``

    With ``to_change``, a file that can't be read is an error, and a damaged one is
    set aside. Saving would otherwise erase what it still holds.
    """
    try:
        data = json.loads(STORE_FILE.read_bytes())
        return {"off_profile": data.get("off_profile"), "previous_acl": dict(data.get("previous_acl") or {})}
    except FileNotFoundError:
        pass
    except OSError as exc:
        _logger.error("The list of turned-off rules (%s) can't be read: %s", STORE_FILE.name, exc.strerror)
        if to_change:
            raise SwitchError(f"The file {STORE_FILE.name} in the data folder can't be read.") from None
    except (ValueError, AttributeError, TypeError):
        _logger.error("The list of turned-off rules (%s) is damaged.", STORE_FILE.name)
        if to_change:
            STORE_FILE.replace(STORE_FILE.with_suffix(".damaged"))
    return {"off_profile": None, "previous_acl": {}}


def _save(store: Dict[str, Any]) -> None:
    write_private_file(STORE_FILE, json.dumps(store, indent=2).encode("utf-8"))


# ---------------------------------------------------------------------------
# The profile that refuses everyone
# ---------------------------------------------------------------------------

def _acl_profiles(mgr: SynoReverseProxyManager) -> List[Dict[str, Any]]:
    result = mgr.list_acl_profiles()
    if not result.get("success"):
        raise SwitchError(nas_error_detail(result, "list the access control profiles")["message"])
    return get_entries(result)


def _refuses_everyone(profile: Dict[str, Any]) -> bool:
    rules = profile.get("rules") or []
    return bool(rules) and not any(rule.get("access") for rule in rules) and any(
        rule.get("address") == "" for rule in rules
    )


def _find_off_profile(mgr: SynoReverseProxyManager) -> Optional[Dict[str, Any]]:
    """The known off profile, even if it was renamed in DSM, or else one with its name."""
    known = _load()["off_profile"]
    named = None
    for profile in _acl_profiles(mgr):
        if known and profile.get("UUID") == known and _refuses_everyone(profile):
            return profile
        if profile.get("name") == OFF_PROFILE_NAME:
            named = profile
    return named


def ensure_off_profile(mgr: SynoReverseProxyManager) -> str:
    """Get the UUID of the profile that refuses everyone, creating or repairing it."""
    with _lock:
        return _ensure_off_profile(mgr)


def _ensure_off_profile(mgr: SynoReverseProxyManager) -> str:
    profile = _find_off_profile(mgr)
    if profile is None:
        result = mgr.confirmed(
            lambda: mgr.create_acl_profile(OFF_PROFILE_NAME, OFF_PROFILE_RULES),
            lambda: _find_off_profile(mgr) is not None,
        )
    elif not _refuses_everyone(profile):
        uuid = profile["UUID"]
        result = mgr.confirmed(
            lambda: mgr.update_acl_profile(uuid, OFF_PROFILE_NAME, OFF_PROFILE_RULES),
            lambda: _refuses_everyone(_find_off_profile(mgr) or {}),
        )
    else:
        result = {"success": True}
    if not result.get("success"):
        raise SwitchError(nas_error_detail(result, "create the access control profile")["message"])

    # Trust what the NAS shows, not what was sent
    profile = _find_off_profile(mgr)
    if profile is None or not _refuses_everyone(profile):
        raise SwitchError("The NAS didn't store the access control profile that blocks visitors.")

    store = _load(to_change=True)
    if store["off_profile"] != profile["UUID"]:
        store["off_profile"] = profile["UUID"]
        _save(store)
    return profile["UUID"]


def off_profile_uuid(mgr: SynoReverseProxyManager, entries: List[Dict[str, Any]]) -> Optional[str]:
    """The off profile's UUID, or None when no rule can be off."""
    known = _load()["off_profile"]
    if known or not any((e.get("frontend") or {}).get("acl") for e in entries):
        return known
    # Some rule has a profile, but this app doesn't know its own one. That is the
    # case when the data folder is new, so ask the NAS.
    try:
        profile = _find_off_profile(mgr)
    except SwitchError:
        return None
    return profile["UUID"] if profile else None


# ---------------------------------------------------------------------------
# Reading
# ---------------------------------------------------------------------------

def annotate(mgr: SynoReverseProxyManager, entries: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Add ``enabled`` to each rule, and ``acl_when_on`` to the ones that are off.

    ``acl_when_on`` is missing when the profile the rule had before isn't known.
    """
    off_uuid = off_profile_uuid(mgr, entries)
    previous = _load()["previous_acl"]
    annotated = []
    for entry in entries:
        entry = dict(entry)
        is_off = bool(off_uuid) and (entry.get("frontend") or {}).get("acl") == off_uuid
        entry["enabled"] = not is_off
        rule_id = get_entry_id(entry)
        if is_off and rule_id in previous:
            entry["acl_when_on"] = previous[rule_id]
        annotated.append(entry)
    return annotated


def count_off_rules(mgr: SynoReverseProxyManager, profile_uuid: str) -> int:
    """How many rules are off through this profile. 0 if it isn't the off profile."""
    result = mgr.list_rules()
    if not result.get("success"):
        raise SwitchError(nas_error_detail(result, "list the rules")["message"])
    entries = get_entries(result)
    if off_profile_uuid(mgr, entries) != profile_uuid:
        return 0
    return sum(1 for e in entries if (e.get("frontend") or {}).get("acl") == profile_uuid)


# ---------------------------------------------------------------------------
# Switching
# ---------------------------------------------------------------------------

def _get_entry(mgr: SynoReverseProxyManager, rule_id: str) -> Dict[str, Any]:
    result = mgr.get_rule(rule_id)
    if not result.get("success"):
        if (result.get("error") or {}).get("code") == 404:
            raise RuleGoneError("This rule no longer exists on the NAS.")
        raise SwitchError(nas_error_detail(result, "read the rule")["message"])
    return result["data"]["entry"]


def _set_acl(mgr: SynoReverseProxyManager, rule_id: str, acl: Optional[str]) -> None:
    """Change only the profile of a rule, and check that the NAS did it."""
    rule = copy.deepcopy(_get_entry(mgr, rule_id))
    for field in ("UUID", "uuid", "id", "_key"):
        rule.pop(field, None)
    rule.setdefault("frontend", {})["acl"] = acl

    def has_acl() -> bool:
        return ((_get_entry(mgr, rule_id).get("frontend") or {}).get("acl") or None) == acl

    result = mgr.confirmed(lambda: mgr.update_rule(rule_id, rule), has_acl)
    if not result.get("success"):
        raise SwitchError(nas_error_detail(result, "change the rule")["message"])
    if not has_acl():
        raise SwitchError("The NAS accepted the change, but the rule still has its old access profile.")


def turn_off(mgr: SynoReverseProxyManager, rule_id: str) -> None:
    """Refuse all visitors of a rule."""
    with _lock:
        off_uuid = ensure_off_profile(mgr)
        previous = (_get_entry(mgr, rule_id).get("frontend") or {}).get("acl") or None
        if previous == off_uuid:
            return
        # Remember the old profile first: losing it later would be worse than an
        # entry for a rule that stayed on, which nothing looks at.
        store = _load(to_change=True)
        store["previous_acl"][rule_id] = previous
        _save(store)
        _set_acl(mgr, rule_id, off_uuid)


def turn_on(mgr: SynoReverseProxyManager, rule_id: str) -> None:
    """Give a rule back the profile it had before it was turned off."""
    with _lock:
        entry = _get_entry(mgr, rule_id)
        off_uuid = off_profile_uuid(mgr, [entry])
        if not off_uuid or (entry.get("frontend") or {}).get("acl") != off_uuid:
            return

        store = _load()
        if rule_id not in store["previous_acl"]:
            raise SwitchError(
                "This app doesn't know which access control profile the rule had before. "
                "Edit the rule and choose one yourself, or None to let everyone in. Then turn it on."
            )
        acl = store["previous_acl"][rule_id]
        if acl and not any(p.get("UUID") == acl for p in _acl_profiles(mgr)):
            raise SwitchError(
                "The access control profile this rule had before was deleted. "
                "Edit the rule and choose another one, or None to let everyone in. Then turn it on."
            )
        _set_acl(mgr, rule_id, acl)
        forget([rule_id])


def check_profile(mgr: SynoReverseProxyManager, acl: Optional[str]) -> None:
    """Refuse a profile that the NAS doesn't have."""
    if acl and not any(p.get("UUID") == acl for p in _acl_profiles(mgr)):
        raise SwitchError("The access control profile you chose no longer exists. Choose another one, or None.")


def update_rule(mgr: SynoReverseProxyManager, rule_id: str, rule: Dict[str, Any]) -> Dict[str, Any]:
    """Change a rule without turning it off or on. Returns DSM's answer.

    The profile in ``rule`` is the one it has while it is on. The form it comes from
    may have been open while the rule was turned off or on.
    """
    with _lock:
        current = (_get_entry(mgr, rule_id).get("frontend") or {}).get("acl") or None
        wanted = rule["frontend"].get("acl") or None
        off_uuid = off_profile_uuid(mgr, [{"frontend": {"acl": current or wanted}}])
        is_off = bool(off_uuid) and current == off_uuid
        if off_uuid and wanted == off_uuid and not is_off:
            raise SwitchError(
                f"The profile \"{OFF_PROFILE_NAME}\" is for rules that are turned off. Choose another one, "
                "and use the power button to turn the rule off."
            )
        if wanted != current:
            check_profile(mgr, wanted)

        rule = {**rule, "frontend": {**rule["frontend"], "acl": current if is_off else wanted}}
        def is_stored() -> bool:
            stored = _get_entry(mgr, rule_id)
            return rules_match_exactly(rule, stored) and rule["description"] == stored.get("description")

        result = mgr.confirmed(lambda: mgr.update_rule(rule_id, rule), is_stored)
        if is_off and wanted != off_uuid and result.get("success"):
            remember_off(rule_id, wanted)
        return result


def remember_off(rule_id: str, acl_when_on: Optional[str]) -> None:
    """Record the profile that a rule gets back when it is turned on."""
    with _lock:
        store = _load(to_change=True)
        store["previous_acl"][rule_id] = acl_when_on
        _save(store)


def forget(rule_ids: List[str]) -> None:
    """Drop what is remembered about rules that were turned on or deleted."""
    with _lock:
        store = _load()
        kept = {k: v for k, v in store["previous_acl"].items() if k not in set(rule_ids)}
        if kept != store["previous_acl"]:
            store["previous_acl"] = kept
            _save(store)
