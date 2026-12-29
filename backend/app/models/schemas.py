"""Pydantic models for request/response schemas."""
import ipaddress
import re
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

from app.utils.validators import UUID_RE

# HTTP header names, RFC 9110 "token"
_HEADER_NAME_RE = re.compile(r"^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$")
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]")
# What can't be part of a hostname, an IP address or a wildcard. DSM writes these
# names into its web server configuration.
_BAD_HOST_CHARS_RE = re.compile(r"[\s;{}\"'\\$/#]")


class AclRule(BaseModel):
    """A single allow/deny entry in an ACL profile."""
    access: bool
    address: str

    @field_validator("address")
    @classmethod
    def validate_address(cls, v: str) -> str:
        v = v.strip()
        if v == "":
            return v  # empty string = catch-all, allowed by Synology
        try:
            ipaddress.ip_network(v, strict=False)
        except ValueError:
            raise ValueError(f"Invalid IP address or CIDR notation: {v!r}")
        return v


class AclProfile(BaseModel):
    """ACL profile for creating or updating an access control profile."""
    name: str = Field(min_length=1, max_length=64)
    rules: List[AclRule] = []

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        stripped = v.strip()
        if not stripped:
            raise ValueError("Profile name must not be blank or whitespace only")
        return stripped


class CustomHeader(BaseModel):
    """A header that the NAS adds to requests for the backend."""
    name: str
    value: str = ""

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        v = v.strip()
        if not _HEADER_NAME_RE.match(v):
            raise ValueError(f"Invalid header name: {v!r}")
        return v

    @field_validator("value")
    @classmethod
    def validate_value(cls, v: str) -> str:
        if _CONTROL_CHARS_RE.search(v):
            raise ValueError("Header values must not contain line breaks or control characters")
        return v


class ReverseProxyRuleDraft(BaseModel):
    """A rule as typed into the form, before its values are checked."""
    description: str
    backend_fqdn: str
    backend_port: int
    frontend_fqdn: str
    frontend_port: int = 443
    customize_headers: Optional[List[dict]] = []
    frontend_hsts: bool = False
    backend_protocol: int = 0
    frontend_protocol: int = 1
    proxy_connect_timeout: int = 60
    proxy_read_timeout: int = 60
    proxy_send_timeout: int = 60
    proxy_http_version: int = 1
    proxy_intercept_errors: bool = False
    acl: Optional[str] = None

    @field_validator("description", "backend_fqdn", "frontend_fqdn")
    @classmethod
    def strip_text(cls, v: str) -> str:
        return v.strip()

    @field_validator("acl")
    @classmethod
    def validate_acl(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return v
        if not UUID_RE.match(v):
            raise ValueError("acl must be a valid UUID or null")
        return v


class ReverseProxyRule(ReverseProxyRuleDraft):
    """A rule that may be sent to the NAS."""
    customize_headers: Optional[List[CustomHeader]] = []

    @field_validator("frontend_fqdn", "backend_fqdn")
    @classmethod
    def validate_host(cls, v: str, info) -> str:
        label = "Frontend" if info.field_name == "frontend_fqdn" else "Backend"
        if not v:
            raise ValueError(f"{label} FQDN is required")
        if _BAD_HOST_CHARS_RE.search(v) or _CONTROL_CHARS_RE.search(v):
            raise ValueError(f"{label} FQDN must be a hostname or an IP address, without http:// or a path")
        return v

    @field_validator("frontend_port", "backend_port")
    @classmethod
    def validate_port(cls, v: int, info) -> int:
        if not 1 <= v <= 65535:
            label = "Frontend" if info.field_name == "frontend_port" else "Backend"
            raise ValueError(f"{label} port must be between 1 and 65535")
        return v

    @field_validator("frontend_protocol", "backend_protocol")
    @classmethod
    def validate_protocol(cls, v: int) -> int:
        if v not in (0, 1):
            raise ValueError("Protocol must be 0 (HTTP) or 1 (HTTPS)")
        return v

    @field_validator("proxy_connect_timeout", "proxy_read_timeout", "proxy_send_timeout")
    @classmethod
    def validate_timeout(cls, v: int) -> int:
        if v < 1:
            raise ValueError("Timeouts must be at least 1 second")
        return v


class SwitchRequest(BaseModel):
    """Turn rules on or off."""
    ids: List[str] = Field(min_length=1)
    enabled: bool


_RULE_IDS_NEEDED = ("update", "delete", "turn-on", "turn-off")


class ChangeRequest(BaseModel):
    """Something to change on the NAS, for the waiting line."""
    kind: Literal[
        "create", "update", "delete", "turn-on", "turn-off", "profile-create", "profile-update", "profile-delete"
    ]
    ids: List[str] = []
    # What the rules or the profile are called, to report how it goes
    names: Dict[str, str] = {}
    rule: Optional[ReverseProxyRule] = None
    profile: Optional[AclProfile] = None

    @model_validator(mode="after")
    def validate_parts(self):
        if self.kind in _RULE_IDS_NEEDED and not self.ids:
            raise ValueError("ids is missing")
        if self.kind in ("update", "profile-update", "profile-delete") and len(self.ids) != 1:
            raise ValueError("ids must hold exactly one ID")
        if self.kind.startswith("profile-") and self.ids and not UUID_RE.match(self.ids[0]):
            raise ValueError("ids must hold a valid UUID")
        if self.kind in ("create", "update") and self.rule is None:
            raise ValueError("rule is missing")
        if self.kind in ("profile-create", "profile-update") and self.profile is None:
            raise ValueError("profile is missing")
        return self
