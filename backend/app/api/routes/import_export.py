"""API routes for import, export, and validation operations."""
import copy
import logging
import time
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Body, Depends, HTTPException, Query
from pydantic import ValidationError

from app.api.dependencies import get_current_user, get_mgr
from app.api.results import require_success
from app.core import rule_switch
from app.core.nas_errors import nas_error_detail
from app.core.nas_http import NasRequestError, check_unconfirmed
from app.core.synology import SynoReverseProxyManager, get_entries, get_entry_id
from app.models.schemas import ReverseProxyRule, ReverseProxyRuleDraft

_logger = logging.getLogger(__name__)

router = APIRouter(prefix="/rules", tags=["import-export"])

_NUMERIC_DEFAULTS = {
    "proxy_connect_timeout": 60,
    "proxy_read_timeout": 60,
    "proxy_send_timeout": 60,
    "proxy_http_version": 1,
}


def _frontend_key(fqdn: Any, port: Any) -> Tuple[str, str]:
    """What makes a rule unique. Hostnames don't distinguish upper and lower case."""
    return str(fqdn or "").strip().lower(), str(port)


def _normalize_rule_for_comparison(rule: Dict[str, Any]) -> Dict[str, Any]:
    """Normalize a copy of a rule dictionary for comparison.

    Handles None vs empty lists/objects, sorts headers, and normalizes data types.
    """
    normalized = copy.deepcopy(rule)

    # Sort headers by name for consistent comparison; None counts as no headers
    normalized["customize_headers"] = sorted(
        ({"name": h.get("name", ""), "value": h.get("value", "")}
         for h in normalized.get("customize_headers") or [] if isinstance(h, dict)),
        key=lambda h: (h["name"], h["value"])
    )

    for side in ("frontend", "backend"):
        part = normalized.get(side)
        normalized[side] = part if isinstance(part, dict) else {}
        normalized[side]["fqdn"] = str(normalized[side].get("fqdn") or "").strip().lower()
    https = normalized["frontend"].get("https")
    normalized["frontend"]["https"] = {"hsts": bool(https.get("hsts")) if isinstance(https, dict) else False}

    for field, default in _NUMERIC_DEFAULTS.items():
        value = normalized.get(field)
        normalized[field] = int(value) if value is not None else default
    normalized["proxy_intercept_errors"] = bool(normalized.get("proxy_intercept_errors", False))

    return normalized


def _rules_match_exactly(rule1: Dict[str, Any], rule2: Dict[str, Any]) -> bool:
    """Check if two rules match exactly (all fields identical)."""
    norm1 = _normalize_rule_for_comparison(rule1)
    norm2 = _normalize_rule_for_comparison(rule2)
    
    # Compare backend
    backend1 = norm1.get("backend", {})
    backend2 = norm2.get("backend", {})
    if (backend1.get("fqdn") != backend2.get("fqdn") or
        backend1.get("port") != backend2.get("port") or
        backend1.get("protocol") != backend2.get("protocol")):
        return False
    
    # Compare frontend
    frontend1 = norm1.get("frontend", {})
    frontend2 = norm2.get("frontend", {})
    if (frontend1.get("fqdn") != frontend2.get("fqdn") or
        frontend1.get("port") != frontend2.get("port") or
        frontend1.get("protocol") != frontend2.get("protocol")):
        return False
    
    # Compare HSTS
    hsts1 = frontend1.get("https", {}).get("hsts", False)
    hsts2 = frontend2.get("https", {}).get("hsts", False)
    if hsts1 != hsts2:
        return False
    
    # Compare ACL (handle None vs missing)
    acl1 = frontend1.get("acl")
    acl2 = frontend2.get("acl")
    if acl1 != acl2:
        return False
    
    # Compare customize_headers
    headers1 = norm1.get("customize_headers", [])
    headers2 = norm2.get("customize_headers", [])
    if headers1 != headers2:
        return False
    
    # Compare proxy settings
    if (norm1.get("proxy_connect_timeout") != norm2.get("proxy_connect_timeout") or
        norm1.get("proxy_read_timeout") != norm2.get("proxy_read_timeout") or
        norm1.get("proxy_send_timeout") != norm2.get("proxy_send_timeout") or
        norm1.get("proxy_http_version") != norm2.get("proxy_http_version") or
        norm1.get("proxy_intercept_errors") != norm2.get("proxy_intercept_errors")):
        return False
    
    return True


def _check_duplicate_rule(new_rule: Dict[str, Any], existing_rules: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Check if a new rule conflicts with or duplicates an existing rule.
    
    Returns:
        {
            'is_conflict': bool,      # Same frontend FQDN + port (will be rejected)
            'is_exact_duplicate': bool, # All fields match exactly
            'existing_rule_id': str,    # UUID of matching rule
            'reason': str,              # 'conflict' or 'exact_duplicate'
            'frontend': str             # Frontend FQDN:port for reference
        }
    """
    new_frontend = new_rule.get("frontend", {})
    new_fqdn = new_frontend.get("fqdn")
    new_port = new_frontend.get("port")
    new_key = _frontend_key(new_fqdn, new_port)

    for existing in existing_rules:
        existing_frontend = existing.get("frontend") or {}

        # Check for conflict: same frontend FQDN + port
        if _frontend_key(existing_frontend.get("fqdn"), existing_frontend.get("port")) == new_key:
            existing_id = get_entry_id(existing)
            
            # Check if it's an exact duplicate
            if _rules_match_exactly(new_rule, existing):
                return {
                    'is_conflict': True,
                    'is_exact_duplicate': True,
                    'existing_rule_id': existing_id,
                    'reason': 'exact_duplicate',
                    'frontend': f"{new_fqdn}:{new_port}"
                }
            else:
                # Conflict but not exact duplicate (same frontend, different config)
                return {
                    'is_conflict': True,
                    'is_exact_duplicate': False,
                    'existing_rule_id': existing_id,
                    'reason': 'conflict',
                    'frontend': f"{new_fqdn}:{new_port}"
                }
    
    # No conflict found
    return {
        'is_conflict': False,
        'is_exact_duplicate': False,
        'existing_rule_id': None,
        'reason': None,
        'frontend': None
    }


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
    for field, default in _NUMERIC_DEFAULTS.items():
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


# A plain function, so that FastAPI runs it in a worker thread. As a coroutine it
# would block every other request until the import is done.
@router.post("/import")
def import_rules(
    rules_data: Any = Body(...),
    mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user)
):
    """Import rules from JSON. Expects {'rules': [list of rule objects]} or just the list.

    Checks for duplicates before creating rules:
    - Skips rules with conflicts (same frontend FQDN + port)
    - Skips exact duplicates (all fields match)
    - Reports skipped rules in results
    """
    rules = rules_data.get("rules") if isinstance(rules_data, dict) else rules_data
    if not rules:
        raise HTTPException(status_code=400, detail="No rules provided in import data")
    if not isinstance(rules, list):
        raise HTTPException(status_code=400, detail="The rules in the import data must be a list")

    # Without the existing rules, duplicates can't be recognised, so this must work
    listed = require_success(mgr.list_rules(), "list the rules", status_code=502)
    existing_rules = list(get_entries(listed))

    results = {
        "success": True,
        "total": len(rules),
        "created": 0,
        "skipped": 0,
        "failed": 0,
        "errors": [],
        "skipped_rules": []
    }

    known_profiles = None

    for number, rule in enumerate(rules):
        label = (rule.get("description") if isinstance(rule, dict) else None) or "Unknown"
        try:
            parsed = _parse_imported_rule(rule)
            rule_obj = mgr.build_rule(**parsed.model_dump())

            # Check for duplicates before attempting to create
            duplicate_check = _check_duplicate_rule(rule_obj, existing_rules)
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

            starts_off = rule.get("enabled") is False
            if starts_off:
                acl_when_on = parsed.acl
                rule_obj["frontend"]["acl"] = rule_switch.ensure_off_profile(mgr)

            create_result = _create(mgr, rule_obj)
            if not create_result.get("success"):
                raise ValueError(nas_error_detail(create_result, "create the rule")["message"])
            results["created"] += 1
            # Also catches two rules in the file that clash with each other
            existing_rules.append(rule_obj)
            if starts_off and acl_when_on != rule_obj["frontend"]["acl"]:
                try:
                    _remember_imported_off_rule(mgr, rule_obj, acl_when_on)
                except (OSError, rule_switch.SwitchError, NasRequestError, HTTPException):
                    _logger.warning("The access profile of an imported rule couldn't be saved.", exc_info=True)
                    results["errors"].append({
                        "rule": label,
                        "error": "Created and turned off, but its access control profile couldn't be saved. "
                                 "Choose it again before you turn the rule on."
                    })
        except (ValueError, rule_switch.SwitchError) as exc:
            results["failed"] += 1
            results["errors"].append({"rule": label, "error": str(exc)})
        except (NasRequestError, HTTPException) as exc:
            if not number and isinstance(exc, HTTPException):
                raise  # Nothing was done, so the answer that asks for a new NAS login is right
            # Say what was imported so far instead of losing it
            results["failed"] += len(rules) - number
            message = exc.detail["message"] if isinstance(exc, HTTPException) else str(exc)
            left = len(rules) - number - 1
            if left:
                message += f" The {left} rule(s) after this one weren't tried."
            results["errors"].append({"rule": label, "error": message})
            break

    return results


def _find_stored(mgr: SynoReverseProxyManager, rule_obj: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """The rule on the NAS that has the address of ``rule_obj``."""
    key = _frontend_key(rule_obj["frontend"]["fqdn"], rule_obj["frontend"]["port"])
    for entry in get_entries(mgr.list_rules()):
        frontend = entry.get("frontend") or {}
        if _frontend_key(frontend.get("fqdn"), frontend.get("port")) == key:
            return entry
    return None


def _create(mgr: SynoReverseProxyManager, rule_obj: Dict[str, Any]) -> Dict[str, Any]:
    """Create a rule. When the answer doesn't arrive in time, look whether it worked."""
    try:
        return mgr.create_rule(rule_obj)
    except NasRequestError as exc:
        if exc.maybe_done and check_unconfirmed(lambda: _find_stored(mgr, rule_obj)):
            return {"success": True}
        raise


def _remember_imported_off_rule(
    mgr: SynoReverseProxyManager, rule_obj: Dict[str, Any], acl_when_on: Optional[str]
) -> None:
    """Record the profile of a rule that was imported switched off, under its new ID."""
    entry = _find_stored(mgr, rule_obj)
    if entry:
        rule_switch.remember_off(get_entry_id(entry), acl_when_on)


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
    listed = require_success(mgr.list_rules(), "list the rules", status_code=502)
    wanted = _frontend_key(rule.frontend_fqdn, rule.frontend_port)
    conflicts = []
    current_acl = None
    for entry in get_entries(listed):
        frontend = entry.get("frontend") or {}
        # Skip the rule being updated
        entry_id = get_entry_id(entry)
        if exclude_rule_id and entry_id == exclude_rule_id:
            current_acl = frontend.get("acl")
            continue
        if _frontend_key(frontend.get("fqdn"), frontend.get("port")) == wanted:
            conflicts.append({
                "rule_id": entry_id,
                "description": entry.get("description") or "Unnamed Rule",
                "frontend": f"{rule.frontend_fqdn}:{rule.frontend_port}"
            })

    if rule.acl and rule.acl != current_acl:
        try:
            rule_switch.check_profile(mgr, rule.acl)
        except rule_switch.SwitchError as exc:
            errors.append(str(exc))

    return {"valid": not errors and not conflicts, "conflicts": conflicts, "errors": errors}
