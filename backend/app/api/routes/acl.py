"""API routes for ACL (Access Control List) profile CRUD."""
from fastapi import APIRouter, Depends, HTTPException

from app.api.dependencies import get_current_user, get_mgr
from app.api.results import require_success
from app.core import rule_switch
from app.core.synology import SynoReverseProxyManager
from app.models.schemas import AclProfile
from app.utils.validators import is_valid_uuid

router = APIRouter(prefix="/acl", tags=["acl"])


def _validate_uuid(uuid: str) -> None:
    if not is_valid_uuid(uuid):
        raise HTTPException(status_code=422, detail="Invalid UUID format")


def _protect_off_profile(mgr: SynoReverseProxyManager, uuid: str) -> None:
    """Refuse to change the profile that keeps rules turned off.

    Without it, the rules that are off could be reached by everyone again.
    """
    try:
        count = rule_switch.count_off_rules(mgr, uuid)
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


@router.get("")
def list_acl_profiles(
    mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user),
):
    """List all ACL profiles."""
    return require_success(mgr.list_acl_profiles(), "list the access control profiles", status_code=502)


@router.post("")
def create_acl_profile(
    profile: AclProfile,
    mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user),
):
    """Create a new ACL profile."""
    rules = [r.model_dump() for r in profile.rules]
    return require_success(mgr.create_acl_profile(profile.name, rules), "create the access control profile")


@router.put("/{uuid}")
def update_acl_profile(
    uuid: str,
    profile: AclProfile,
    mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user),
):
    """Update an existing ACL profile."""
    _validate_uuid(uuid)
    _protect_off_profile(mgr, uuid)
    rules = [r.model_dump() for r in profile.rules]
    return require_success(mgr.update_acl_profile(uuid, profile.name, rules), "change the access control profile")


@router.delete("/{uuid}")
def delete_acl_profile(
    uuid: str,
    mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user),
):
    """Delete an ACL profile by UUID.

    Note: The manager's delete_acl_profiles() accepts a list for batch deletes,
    but this route intentionally exposes single-UUID deletes only. Add a
    separate bulk-delete endpoint if batch operations are needed later.
    """
    _validate_uuid(uuid)
    _protect_off_profile(mgr, uuid)
    return require_success(mgr.delete_acl_profiles([uuid]), "delete the access control profile")
