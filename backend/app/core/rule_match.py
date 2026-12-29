"""Tell whether two rules clash or are the same."""
import copy
from typing import Any, Dict, List, Tuple

from app.core.synology import get_entry_id

NUMERIC_DEFAULTS = {
    "proxy_connect_timeout": 60,
    "proxy_read_timeout": 60,
    "proxy_send_timeout": 60,
    "proxy_http_version": 1,
}


def frontend_key(fqdn: Any, port: Any) -> Tuple[str, str]:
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

    for field, default in NUMERIC_DEFAULTS.items():
        value = normalized.get(field)
        normalized[field] = int(value) if value is not None else default
    normalized["proxy_intercept_errors"] = bool(normalized.get("proxy_intercept_errors", False))

    return normalized


def rules_match_exactly(rule1: Dict[str, Any], rule2: Dict[str, Any]) -> bool:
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


def check_duplicate_rule(new_rule: Dict[str, Any], existing_rules: List[Dict[str, Any]]) -> Dict[str, Any]:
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
    new_key = frontend_key(new_fqdn, new_port)

    for existing in existing_rules:
        existing_frontend = existing.get("frontend") or {}

        # Check for conflict: same frontend FQDN + port
        if frontend_key(existing_frontend.get("fqdn"), existing_frontend.get("port")) == new_key:
            existing_id = get_entry_id(existing)
            
            # Check if it's an exact duplicate
            if rules_match_exactly(new_rule, existing):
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
