"""API routes for import, export, and validation operations."""
import time
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query
from pydantic import ValidationError

from app.api.dependencies import get_current_user, get_mgr
from app.api.results import require_success
from app.api.saves import add, grouped, save_line, with_waiting
from app.core import rule_switch
from app.core.nas_errors import nas_error_detail
from app.core.nas_http import NasRequestError
from app.core.rule_match import NUMERIC_DEFAULTS, check_duplicate_rule, frontend_key
from app.core.save_line import Change
from app.core.synology import SynoReverseProxyManager, get_entries, get_entry_id
from app.models.schemas import ReverseProxyRule, ReverseProxyRuleDraft

router = APIRouter(prefix="/rules", tags=["import-export"])

# Seconds. Nobody knows how fast DSM answers questions while it saves a rule.
_PATIENCE_DURING_A_SAVE = 5


def _problems(exc: ValidationError) -> List[str]:
    """What is wrong with a rule, one line per problem."""
    lines = []
    for problem in exc.errors():
        message = problem["msg"].removeprefix("Value error, ")
        if problem["type"] != "value_error":
            message = f"{'.'.join(str(part) for part in problem['loc'])}: {message}"
        lines.append(message)
    return lines


def _parse_imported_rule(rule: Any) -> ReverseProxyRule:
    """Check a rule from an import file, which has the shape that DSM and the export use."""
    if not isinstance(rule, dict):
        raise ValueError("This isn't a rule")
    frontend = rule.get("frontend")
    backend = rule.get("backend")
    if not isinstance(frontend, dict) or not isinstance(backend, dict):
        raise ValueError("The rule has no frontend or no backend")
    https = frontend.get("https")
    values = {
        "description": rule.get("description") or "Imported Rule",
        "backend_fqdn": backend.get("fqdn") or "",
        "backend_port": backend.get("port", 5000),
        "backend_protocol": backend.get("protocol", 0),
        "frontend_fqdn": frontend.get("fqdn") or "",
        "frontend_port": frontend.get("port", 443),
        "frontend_protocol": frontend.get("protocol", 1),
        "frontend_hsts": (https.get("hsts") or False) if isinstance(https, dict) else False,
        "acl": frontend.get("acl") or None,
        "customize_headers": rule.get("customize_headers") or [],
        "proxy_intercept_errors": rule.get("proxy_intercept_errors") or False,
    }
    for field, default in NUMERIC_DEFAULTS.items():
        value = rule.get(field)
        values[field] = value if value is not None else default
    try:
        return ReverseProxyRule(**values)
    except ValidationError as exc:
        raise ValueError("; ".join(_problems(exc))) from None


@router.get("/export")
def export_rules(
    mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user)
):
    """Export all rules as JSON.

    A rule that is turned off is exported with ``"enabled": false`` and the access
    control profile it normally has, so the file doesn't depend on the profile this
    app uses for turned-off rules.
    """
    result = require_success(mgr.list_rules(), "list the rules", status_code=502)
    rules = rule_switch.annotate(mgr, get_entries(result))
    for rule in rules:
        if rule.pop("enabled"):
            continue
        rule["enabled"] = False
        if "acl_when_on" in rule:
            rule["frontend"] = {**rule["frontend"], "acl": rule.pop("acl_when_on")}
    return {
        "success": True,
        "count": len(rules),
        "exported_at": time.time(),
        "rules": rules
    }


def _plan_import(mgr: SynoReverseProxyManager, rules: List[Any], results: Dict[str, Any]) -> List[Change]:
    """Sort out the rules that can't be imported, and turn the others into changes."""
    # Without the existing rules, duplicates can't be recognised, so this must work
    listed = require_success(mgr.list_rules(), "list the rules", status_code=502)
    existing_rules = with_waiting(mgr, get_entries(listed))
    known_profiles = None
    changes = []
    for rule in rules:
        label = (rule.get("description") if isinstance(rule, dict) else None) or "Unknown"
        try:
            parsed = _parse_imported_rule(rule)
            rule_obj = mgr.build_rule(**parsed.model_dump())

            # Check for duplicates before attempting to create
            duplicate_check = check_duplicate_rule(rule_obj, existing_rules)
            if duplicate_check["is_conflict"]:
                results["skipped"] += 1
                results["skipped_rules"].append({
                    "rule": label,
                    "reason": duplicate_check["reason"],
                    "existing_rule_id": duplicate_check["existing_rule_id"],
                    "frontend": duplicate_check["frontend"]
                })
                continue

            if parsed.acl:
                if known_profiles is None:
                    profiles = mgr.list_acl_profiles()
                    if not profiles.get("success"):
                        raise ValueError(nas_error_detail(profiles, "list the access control profiles")["message"])
                    known_profiles = {p.get("UUID") for p in get_entries(profiles)}
                if parsed.acl not in known_profiles:
                    # Never create a restricted rule without its restriction
                    raise ValueError(
                        "This NAS doesn't have the access control profile of this rule. Remove \"acl\" from "
                        "the rule in the file, import it again and then choose a profile."
                    )
        except ValueError as exc:
            results["failed"] += 1
            results["errors"].append({"rule": label, "error": str(exc)})
            continue
        # Also catches two rules in the file that clash with each other
        existing_rules.append(rule_obj)
        payload = {"rule": parsed.model_dump(), "enabled": rule.get("enabled") is not False}
        changes.append(Change("create", label, payload))
    return changes


# A plain function, so that FastAPI runs it in a worker thread. As a coroutine it
# would block every other request until the import is done.
@router.post("/import")
def import_rules(
    rules_data: Any = Body(...),
    background: bool = Query(False),
    mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user)
):
    """Import rules from JSON. Expects {'rules': [list of rule objects]} or just the list.

    Checks for duplicates before creating rules:
    - Skips rules with conflicts (same frontend FQDN + port)
    - Skips exact duplicates (all fields match)
    - Reports skipped rules in results

    With ``background`` the answer comes at once. ``queued`` is the number of rules that then
    wait in /changes. Without it, the answer comes when all of them are saved.
    """
    rules = rules_data.get("rules") if isinstance(rules_data, dict) else rules_data
    if not rules:
        raise HTTPException(status_code=400, detail="No rules provided in import data")
    if not isinstance(rules, list):
        raise HTTPException(status_code=400, detail="The rules in the import data must be a list")

    results = {
        "success": True,
        "total": len(rules),
        "created": 0,
        "skipped": 0,
        "failed": 0,
        "errors": [],
        "skipped_rules": []
    }
    changes = _plan_import(mgr, rules, results)
    if background:
        add(grouped(changes, f"{len(changes)} imported rules"))
        return {**results, "queued": len(changes)}

    for number, change in enumerate(changes):
        change.awaited = True
        try:
            add([change])
            save_line.wait(change)
            results["created"] += 1
        except (NasRequestError, HTTPException) as exc:
            message = exc.detail["message"] if isinstance(exc, HTTPException) else str(exc)
            if isinstance(exc, HTTPException) and exc.status_code == 400:
                results["failed"] += 1
                results["errors"].append({"rule": change.label, "error": message})
                continue
            if not number and isinstance(exc, HTTPException):
                raise  # Nothing was done, so the answer that asks for a new NAS login is right
            # Say what was imported so far instead of losing it
            left = len(changes) - number - 1
            results["failed"] += left + 1
            if left:
                message += f" The {left} rule(s) after this one weren't tried."
            results["errors"].append({"rule": change.label, "error": message})
            break
        except rule_switch.SwitchError as exc:
            results["failed"] += 1
            results["errors"].append({"rule": change.label, "error": str(exc)})
    return results


@router.post("/validate")
def validate_rule(
    rule: ReverseProxyRuleDraft,
    exclude_rule_id: Optional[str] = Query(None),
    mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user)
):
    """Validate a rule and check for conflicts (duplicate frontend FQDN+port)."""
    try:
        ReverseProxyRule(**rule.model_dump())
        errors = []
    except ValidationError as exc:
        errors = _problems(exc)

    # Check for conflicts: same frontend FQDN + port combination
    if save_line.is_busy():
        mgr.read_timeout = _PATIENCE_DURING_A_SAVE
    try:
        listed = require_success(mgr.list_rules(), "list the rules", status_code=502)
    except NasRequestError:
        if not save_line.is_busy():
            raise
        # The NAS is too busy with a save to answer. It refuses a clash itself, later.
        return {"valid": not errors, "conflicts": [], "errors": errors}
    entries = get_entries(listed)
    wanted = frontend_key(rule.frontend_fqdn, rule.frontend_port)
    conflicts = []
    for entry in with_waiting(mgr, entries):
        frontend = entry.get("frontend") or {}
        entry_id = get_entry_id(entry)
        # Skip the rule being updated
        if exclude_rule_id and entry_id == exclude_rule_id:
            continue
        if frontend_key(frontend.get("fqdn"), frontend.get("port")) == wanted:
            conflicts.append({
                "rule_id": entry_id,
                "description": entry.get("description") or "Unnamed Rule",
                "frontend": f"{rule.frontend_fqdn}:{rule.frontend_port}"
            })

    current = next((e for e in entries if exclude_rule_id and get_entry_id(e) == exclude_rule_id), {})
    if rule.acl and rule.acl != (current.get("frontend") or {}).get("acl"):
        try:
            rule_switch.check_profile(mgr, rule.acl)
        except rule_switch.SwitchError as exc:
            errors.append(str(exc))

    return {"valid": not errors and not conflicts, "conflicts": conflicts, "errors": errors}
