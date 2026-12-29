"""Synology Reverse Proxy Manager - Core API interaction."""
import json
import logging
import time
from typing import Any, Callable, Dict, List, Optional

import requests

from app.core.nas_errors import SESSION_ERRORS, error_code
from app.core.nas_http import NasRequestError, nas_request, shows_up

logger = logging.getLogger(__name__)

REVERSE_PROXY_API = "SYNO.Core.AppPortal.ReverseProxy"
ACCESS_CONTROL_API = "SYNO.Core.AppPortal.AccessControl"


def get_entry_id(entry: Dict[str, Any]) -> Optional[str]:
    """The ID of a rule; DSM versions differ in how they spell the field."""
    return entry.get("UUID") or entry.get("uuid") or entry.get("id")


def get_entries(result: Dict[str, Any]) -> List[Dict[str, Any]]:
    """The entries of a list answer."""
    return (result.get("data") or {}).get("entries") or []


def _merge(old: Dict[str, Any], new: Dict[str, Any]) -> Dict[str, Any]:
    """``old`` with the values of ``new``, also inside nested objects."""
    merged = dict(old)
    for name, value in new.items():
        before = merged.get(name)
        merged[name] = _merge(before, value) if isinstance(before, dict) and isinstance(value, dict) else value
    return merged


class SynoReverseProxyManager:
    """Manager for interacting with Synology Reverse Proxy API.

    Methods return DSM's answer, which may say ``success: false``. They raise
    NasRequestError when the NAS gives no usable answer.
    """

    def __init__(
        self,
        nas_url: str,
        sid: str,
        synotoken: Optional[str] = None,
        session=None,
        ssl_verify: bool = True,
        renew_session: Optional[Callable[[], Dict[str, Any]]] = None,
    ):
        """
        Args:
            renew_session: Called when DSM says the session is gone. Returns a new
                session dict; the refused request is then sent once more.
        """
        self.nas_url = nas_url.rstrip('/')
        self.sid = sid
        self.synotoken = synotoken
        self.session = session or requests.Session()
        self.api_url = f"{self.nas_url}/webapi/entry.cgi"
        self.ssl_verify = ssl_verify
        self._renew_session = renew_session
        # Called when a change got no clear answer and is being looked up
        self.on_unclear: Optional[Callable[[], None]] = None
        # How long DSM took for each change that it confirmed
        self.change_seconds: List[float] = []
        self.read_timeout: Optional[float] = None
        self._rule_count = 0

    def _get_params(self, **kwargs) -> Dict[str, Any]:
        """Build API parameters with SID and optional SynoToken."""
        params = {"_sid": self.sid, **kwargs}
        if self.synotoken:
            params["SynoToken"] = self.synotoken
        return params

    def _send(self, api: str, method: str, data: Optional[Dict[str, Any]]) -> Dict[str, Any]:
        started = time.monotonic()
        result = nas_request(
            self.session,
            "get" if data is None else "post",
            self.api_url,
            params=self._get_params(api=api, method=method, version="1"),
            data=data,
            verify=self.ssl_verify,
            is_change=data is not None,
            rule_count=self._rule_count,
            read_timeout=self.read_timeout,
        )
        if data is not None and result.get("success"):
            self.change_seconds.append(time.monotonic() - started)
        return result

    def confirmed(self, change: Callable[[], Dict[str, Any]], is_done: Callable[[], bool]) -> Dict[str, Any]:
        """Send a change. When no answer arrives, look on the NAS whether it was made.

        Raises the NasRequestError when that can't be seen, so it's never taken for done.
        """
        try:
            return change()
        except NasRequestError as exc:
            if not exc.maybe_done:
                raise
            if self.on_unclear:
                self.on_unclear()
            if shows_up(is_done):
                return {"success": True}
            raise

    def _call(self, api: str, method: str, data: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """Call a DSM API, with one new try when the session turns out to be gone."""
        result = self._send(api, method, data)
        if not result.get("success") and error_code(result) in SESSION_ERRORS and self._renew_session:
            # DSM refused the request before doing anything, so sending it again is safe
            renewed = self._renew_session()
            self.sid = renewed["sid"]
            self.synotoken = renewed.get("synotoken")
            result = self._send(api, method, data)
        return result

    def list_rules(self) -> Dict[str, Any]:
        """List all reverse proxy rules."""
        result = self._call(REVERSE_PROXY_API, "list")
        self._rule_count = len(get_entries(result))
        return result

    def get_rule(self, rule_id: str) -> Dict[str, Any]:
        """Get a single reverse proxy rule by UUID.

        DSM has no documented way to ask for one rule, so this looks it up in the list.
        """
        all_rules = self.list_rules()
        if not all_rules.get("success"):
            return all_rules

        for entry in get_entries(all_rules):
            if get_entry_id(entry) == rule_id:
                return {"success": True, "data": {"entry": entry}}

        return {
            "success": False,
            "error": {"code": 404, "message": f"Rule with UUID {rule_id} not found"}
        }

    def create_rule(self, rule_dict: Dict[str, Any]) -> Dict[str, Any]:
        """Create a new reverse proxy rule."""
        return self._call(REVERSE_PROXY_API, "create", {"entry": json.dumps(rule_dict)})

    def update_rule(self, rule_id: str, rule_dict: Dict[str, Any]) -> Dict[str, Any]:
        """Update an existing reverse proxy rule.

        Nothing is sent when the rule already looks like that: DSM would redo the
        certificate files of every rule for it.
        """
        found = self.get_rule(rule_id)
        if not found.get("success"):
            return found
        existing_entry = found["data"]["entry"]

        # Try known field names for _key; fall back to UUID if absent
        _key = (
            existing_entry.get("_key")
            or existing_entry.get("key")
            or existing_entry.get("_uuid")
            or get_entry_id(existing_entry)
        )

        # Include UUID and _key in the entry data - Synology API requires both.
        # "No access profile" is spelled out as null, like DSM's own page does, so
        # that removing the profile from a rule can't be taken for "unchanged".
        # Everything this app doesn't know about stays as DSM has it.
        entry = _merge(existing_entry, rule_dict)
        entry.setdefault("frontend", {})["acl"] = (rule_dict.get("frontend") or {}).get("acl")
        existing_acl = (existing_entry.get("frontend") or {}).get("acl")
        if entry == {**existing_entry, "frontend": {**(existing_entry.get("frontend") or {}), "acl": existing_acl}}:
            return {"success": True}
        entry.update(UUID=rule_id, _key=_key)
        return self._call(REVERSE_PROXY_API, "update", {"entry": json.dumps(entry)})

    def delete_rule(self, rule_id: str) -> Dict[str, Any]:
        """Delete a single reverse proxy rule by UUID."""
        return self.delete_rules([rule_id])

    def delete_rules(self, rule_ids: List[str]) -> Dict[str, Any]:
        """Delete multiple reverse proxy rules by UUIDs."""
        # DSM expects the UUIDs as a JSON array in a string
        return self._call(REVERSE_PROXY_API, "delete", {"uuids": json.dumps(rule_ids)})

    # ------------------------------------------------------------------
    # ACL Profile methods  (SYNO.Core.AppPortal.AccessControl)
    # ------------------------------------------------------------------

    def list_acl_profiles(self) -> Dict[str, Any]:
        """List all ACL profiles."""
        return self._call(ACCESS_CONTROL_API, "list")

    def create_acl_profile(self, name: str, rules: List[Dict[str, Any]]) -> Dict[str, Any]:
        """Create a new ACL profile."""
        return self._call(ACCESS_CONTROL_API, "create", {"entry": json.dumps({"name": name, "rules": rules})})

    def update_acl_profile(self, uuid: str, name: str, rules: List[Dict[str, Any]]) -> Dict[str, Any]:
        """Update an existing ACL profile. Fetches _key from list first."""
        all_profiles = self.list_acl_profiles()
        if not all_profiles.get("success"):
            return all_profiles
        existing = next((e for e in get_entries(all_profiles) if e.get("UUID") == uuid), None)
        if existing is None:
            return {"success": False, "error": {"code": 404, "message": f"ACL profile {uuid} not found"}}

        entry = {"UUID": uuid, "_key": existing.get("_key") or uuid, "name": name, "rules": rules}
        return self._call(ACCESS_CONTROL_API, "update", {"entry": json.dumps(entry)})

    def delete_acl_profiles(self, uuids: List[str]) -> Dict[str, Any]:
        """Delete one or more ACL profiles by UUID."""
        return self._call(ACCESS_CONTROL_API, "delete", {"uuids": json.dumps(uuids)})

    def build_rule(self, **kwargs):
        """Build a rule dictionary from keyword arguments."""
        # Ensure customize_headers is always a list, not None
        customize_headers = kwargs.get("customize_headers")
        if customize_headers is None:
            customize_headers = []

        rule = {
            "description": kwargs["description"],
            "backend": {
                "fqdn": kwargs["backend_fqdn"],
                "port": kwargs["backend_port"],
                "protocol": kwargs.get("backend_protocol", 0)
            },
            "frontend": {
                "fqdn": kwargs["frontend_fqdn"],
                "port": kwargs.get("frontend_port", 443),
                "protocol": kwargs.get("frontend_protocol", 1),
                "https": {"hsts": kwargs.get("frontend_hsts", False)},
                **({"acl": kwargs["acl"]} if kwargs.get("acl") is not None else {}),
            },
            "proxy_connect_timeout": kwargs.get("proxy_connect_timeout", 60),
            "proxy_read_timeout": kwargs.get("proxy_read_timeout", 60),
            "proxy_send_timeout": kwargs.get("proxy_send_timeout", 60),
            "proxy_http_version": kwargs.get("proxy_http_version", 1),
            "proxy_intercept_errors": kwargs.get("proxy_intercept_errors", False),
            "customize_headers": customize_headers,
        }
        return rule
