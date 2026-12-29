"""Tests for ACL (Access Control List) support — Issue #16.

Covers:
- Schema: acl field accepts UUID string or None, rejects dict
- build_rule(): passes ACL UUID into frontend.acl
- The /acl routes, against a stand-in NAS
"""
import pytest
from pydantic import ValidationError

from app.models.schemas import ReverseProxyRule, AclProfile, AclRule


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

ACL_UUID = "599e36d8-f3cc-4e81-8f95-4e175ced9bdc"


def _make_mgr(sid="test-sid", synotoken="test-token", nas_url="http://nas:5000"):
    from app.core.synology import SynoReverseProxyManager
    return SynoReverseProxyManager(nas_url, sid, synotoken=synotoken)


# ---------------------------------------------------------------------------
# Phase 1 — Schema
# ---------------------------------------------------------------------------

class TestReverseProxyRuleAclSchema:
    """ReverseProxyRule.acl must accept UUID strings and None, not dicts."""

    def test_acl_accepts_uuid_string(self):
        rule = ReverseProxyRule(
            description="test",
            backend_fqdn="localhost",
            backend_port=8080,
            frontend_fqdn="example.com",
            acl=ACL_UUID,
        )
        assert rule.acl == ACL_UUID

    def test_acl_accepts_none(self):
        rule = ReverseProxyRule(
            description="test",
            backend_fqdn="localhost",
            backend_port=8080,
            frontend_fqdn="example.com",
            acl=None,
        )
        assert rule.acl is None

    def test_acl_defaults_to_none(self):
        rule = ReverseProxyRule(
            description="test",
            backend_fqdn="localhost",
            backend_port=8080,
            frontend_fqdn="example.com",
        )
        assert rule.acl is None

    def test_acl_rejects_dict(self):
        with pytest.raises(ValidationError):
            ReverseProxyRule(
                description="test",
                backend_fqdn="localhost",
                backend_port=8080,
                frontend_fqdn="example.com",
                acl={"some": "dict"},  # must be rejected
            )


class TestAclProfileSchema:
    """AclProfile and AclRule Pydantic models."""

    def test_acl_rule_allow(self):
        r = AclRule(access=True, address="192.168.1.0/24")
        assert r.access is True
        assert r.address == "192.168.1.0/24"

    def test_acl_rule_deny_catchall(self):
        r = AclRule(access=False, address="")
        assert r.access is False
        assert r.address == ""

    def test_acl_profile_valid(self):
        p = AclProfile(
            name="My Profile",
            rules=[
                AclRule(access=True, address="10.0.0.0/8"),
                AclRule(access=False, address=""),
            ],
        )
        assert p.name == "My Profile"
        assert len(p.rules) == 2

    def test_acl_profile_empty_rules(self):
        p = AclProfile(name="Empty", rules=[])
        assert p.rules == []


class TestAclRuleAddressValidation:
    """AclRule.address validator: accepts valid IPs/CIDR/empty, rejects garbage."""

    def test_accepts_ipv4(self):
        r = AclRule(access=True, address="192.168.1.1")
        assert r.address == "192.168.1.1"

    def test_accepts_ipv4_cidr(self):
        r = AclRule(access=True, address="10.0.0.0/8")
        assert r.address == "10.0.0.0/8"

    def test_accepts_ipv6(self):
        r = AclRule(access=False, address="::1")
        assert r.address == "::1"

    def test_accepts_ipv6_cidr(self):
        r = AclRule(access=True, address="2001:db8::/32")
        assert r.address == "2001:db8::/32"

    def test_accepts_empty_catchall(self):
        r = AclRule(access=False, address="")
        assert r.address == ""

    def test_rejects_hostname(self):
        with pytest.raises(ValidationError):
            AclRule(access=True, address="example.com")

    def test_rejects_invalid_string(self):
        with pytest.raises(ValidationError):
            AclRule(access=True, address="not-an-ip")

    def test_rejects_partial_ip(self):
        with pytest.raises(ValidationError):
            AclRule(access=True, address="192.168")


class TestAclProfileNameValidation:
    """AclProfile.name validator: min length, max length, whitespace-only."""

    def test_valid_name(self):
        p = AclProfile(name="Home Network")
        assert p.name == "Home Network"

    def test_strips_leading_trailing_whitespace(self):
        p = AclProfile(name="  My Profile  ")
        assert p.name == "My Profile"

    def test_rejects_empty_name(self):
        with pytest.raises(ValidationError):
            AclProfile(name="")

    def test_rejects_whitespace_only_name(self):
        with pytest.raises(ValidationError):
            AclProfile(name="   ")

    def test_rejects_name_exceeding_max_length(self):
        with pytest.raises(ValidationError):
            AclProfile(name="a" * 65)

    def test_accepts_name_at_max_length(self):
        p = AclProfile(name="a" * 64)
        assert len(p.name) == 64


# ---------------------------------------------------------------------------
# Phase 2 — build_rule() with ACL
# ---------------------------------------------------------------------------

class TestBuildRuleAcl:
    """build_rule() must place acl UUID inside frontend.acl."""

    def test_build_rule_with_acl_uuid(self):
        mgr = _make_mgr()
        rule = mgr.build_rule(
            description="FILE",
            backend_fqdn="localhost",
            backend_port=7000,
            frontend_fqdn="files.example.com",
            acl=ACL_UUID,
        )
        assert rule["frontend"]["acl"] == ACL_UUID

    def test_build_rule_without_acl(self):
        mgr = _make_mgr()
        rule = mgr.build_rule(
            description="PLAIN",
            backend_fqdn="localhost",
            backend_port=80,
            frontend_fqdn="plain.example.com",
        )
        assert "acl" not in rule["frontend"]

    def test_build_rule_acl_none_explicit(self):
        mgr = _make_mgr()
        rule = mgr.build_rule(
            description="PLAIN",
            backend_fqdn="localhost",
            backend_port=80,
            frontend_fqdn="plain.example.com",
            acl=None,
        )
        assert "acl" not in rule["frontend"]


# ---------------------------------------------------------------------------
# Phase 3 — Routes
# ---------------------------------------------------------------------------

HOME = {"name": "Home", "rules": [{"access": True, "address": "10.0.0.0/8"}, {"access": False, "address": ""}]}


class TestAclRoutes:
    def test_list(self, connected, nas):
        nas.add_profile("Family")
        entries = connected.get("/acl").json()["data"]["entries"]
        assert [e["name"] for e in entries] == ["Family"]

    def test_create(self, connected, nas):
        assert connected.post("/acl", json=HOME).status_code == 200
        (profile,) = nas.profiles.values()
        assert (profile["name"], profile["rules"]) == (HOME["name"], HOME["rules"])

    def test_update(self, connected, nas):
        uuid = nas.add_profile("Family")
        nas.profiles[uuid]["_key"] = "another-key"  # DSM only accepts its own key
        assert connected.put(f"/acl/{uuid}", json=HOME).status_code == 200
        assert nas.profiles[uuid]["name"] == "Home"

    def test_update_unknown(self, connected, nas):
        assert connected.put(f"/acl/{ACL_UUID}", json=HOME).status_code == 404

    def test_delete(self, connected, nas):
        uuid, kept = nas.add_profile("Family"), nas.add_profile("Kept")
        assert connected.delete(f"/acl/{uuid}").status_code == 200
        assert list(nas.profiles) == [kept]

    @pytest.mark.parametrize("uuid", ["not-a-uuid", "599e36d8-f3cc"])
    def test_malformed_ids_never_reach_the_nas(self, connected, nas, uuid):
        assert connected.put(f"/acl/{uuid}", json=HOME).status_code == 422
        assert connected.delete(f"/acl/{uuid}").status_code == 422
        assert nas.requests == []

    @pytest.mark.parametrize("method, verb", [("list", "get"), ("create", "post"), ("update", "put"), ("delete", "delete")])
    def test_a_refusal_by_the_nas_is_an_error(self, connected, nas, method, verb):
        """DSM answers HTTP 200 with success: false."""
        uuid = nas.add_profile()
        nas.fail[("SYNO.Core.AppPortal.AccessControl", method)] = 105
        path = f"/acl/{uuid}" if verb in ("put", "delete") else "/acl"
        answer = connected.request(verb.upper(), path, **({"json": HOME} if verb in ("post", "put") else {}))
        assert answer.status_code >= 400
        assert "isn't allowed" in answer.json()["detail"]["message"]
