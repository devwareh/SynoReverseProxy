"""Tell whether two rules clash or are the same."""
from typing import Any, Dict, Iterable, List, Tuple

NUMERIC_DEFAULTS = {
    "proxy_connect_timeout": 60,
    "proxy_read_timeout": 60,
    "proxy_send_timeout": 60,
    "proxy_http_version": 1,
}


def address_key(fqdn: Any, port: Any) -> Tuple[str, str]:
    """What makes a rule unique. Hostnames don't distinguish upper and lower case."""
    return str(fqdn or "").strip().lower(), str(port)


def rules_at(rules: Iterable[Dict[str, Any]], fqdn: Any, port: Any) -> List[Dict[str, Any]]:
    """The ones of these rules that people open at this address."""
    wanted = address_key(fqdn, port)
    frontends = ((rule, rule.get("frontend") or {}) for rule in rules)
    return [rule for rule, frontend in frontends if address_key(frontend.get("fqdn"), frontend.get("port")) == wanted]


def _comparable(rule: Dict[str, Any]) -> Tuple:
    """Everything that makes two rules differ, except the name. A missing value counts as the default."""
    frontend, backend = (part if isinstance(part, dict) else {} for part in (rule.get("frontend"), rule.get("backend")))
    https = frontend.get("https")
    headers = [header for header in rule.get("customize_headers") or [] if isinstance(header, dict)]
    return (
        [(str(end.get("fqdn") or "").strip().lower(), end.get("port"), end.get("protocol")) for end in (frontend, backend)],
        isinstance(https, dict) and bool(https.get("hsts")),
        frontend.get("acl"),
        sorted((header.get("name", ""), header.get("value", "")) for header in headers),
        [int(default if rule.get(name) is None else rule[name]) for name, default in NUMERIC_DEFAULTS.items()],
        bool(rule.get("proxy_intercept_errors")),
    )


def rules_match_exactly(rule1: Dict[str, Any], rule2: Dict[str, Any]) -> bool:
    """Whether two rules do the same. Their names don't matter."""
    return _comparable(rule1) == _comparable(rule2)
