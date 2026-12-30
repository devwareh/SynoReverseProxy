"""API routes for ACL (Access Control List) profile CRUD."""
from fastapi import APIRouter, Depends, HTTPException

from app.api.dependencies import get_current_user, get_mgr
from app.api.results import require_success
from app.api.saves import save_now
from app.core.synology import SynoReverseProxyManager
from app.models.schemas import AclProfile
from app.utils.validators import is_valid_uuid

router = APIRouter(prefix="/acl", tags=["acl"])


def _validate_uuid(uuid: str) -> None:
    if not is_valid_uuid(uuid):
        raise HTTPException(status_code=422, detail="Invalid UUID format")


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
    _mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user),
):
    """Create a new ACL profile."""
    return save_now("profile-create", profile.name, {"profile": profile.model_dump()})


@router.put("/{uuid}")
def update_acl_profile(
    uuid: str,
    profile: AclProfile,
    _mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user),
):
    """Update an existing ACL profile."""
    _validate_uuid(uuid)
    return save_now("profile-update", profile.name, {"profile": profile.model_dump()}, [uuid])


@router.delete("/{uuid}")
def delete_acl_profile(
    uuid: str,
    _mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user),
):
    """Delete an ACL profile by UUID."""
    _validate_uuid(uuid)
    return save_now("profile-delete", "1 access profile", {}, [uuid])
