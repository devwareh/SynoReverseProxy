"""API routes for the waiting line: what is being saved to the NAS, and what comes next."""
from typing import Any, List

from fastapi import APIRouter, Depends, HTTPException

from app.api import saves
from app.api.dependencies import get_current_user, get_mgr
from app.core.nas_http import NasRequestError
from app.core.save_line import Change, LineError
from app.core.synology import SynoReverseProxyManager
from app.models.schemas import ChangeRequest

router = APIRouter(prefix="/changes", tags=["changes"])


def _count(ids: List[str]) -> str:
    return f"{len(ids)} {'rule' if len(ids) == 1 else 'rules'}"


def _to_changes(request: ChangeRequest) -> List[Change]:
    kind, ids = request.kind, list(dict.fromkeys(request.ids))
    name = request.names.get(ids[0]) if ids else None
    if kind in ("create", "update"):
        label = request.rule.description or request.rule.frontend_fqdn
        return [Change(kind, label, {"rule": request.rule.model_dump()}, ids)]
    if kind in ("profile-create", "profile-update"):
        return [Change(kind, request.profile.name, {"profile": request.profile.model_dump()}, ids)]
    if kind == "profile-delete":
        return [Change(kind, name or "Access profile", {}, ids)]
    if kind == "delete":
        return [Change(kind, (name or "Unnamed rule") if len(ids) == 1 else _count(ids), {}, ids)]
    switches = [Change(kind, request.names.get(rule_id) or "Unnamed rule", {}, [rule_id]) for rule_id in ids]
    return saves.grouped(switches, _count(ids))


@router.get("")
def list_changes(_: str = Depends(get_current_user)):
    """What waits, what is being saved and what failed. Doesn't ask the NAS."""
    return saves.save_line.snapshot()


@router.post("", status_code=202)
def add_change(
    request: ChangeRequest,
    mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user),
) -> Any:
    """Put a change in the line. The answer comes before anything is saved on the NAS."""
    if request.kind in ("profile-update", "profile-delete"):
        try:
            saves.protect_off_profile(mgr, request.ids[0])
        except NasRequestError:
            pass  # The NAS is busy. This is checked again before the change is made.
    saves.add(_to_changes(request))
    return saves.save_line.snapshot()


@router.post("/resume")
def resume_changes(_: str = Depends(get_current_user)):
    """Try again after the line stopped, because the NAS login ended or was refused."""
    saves.save_line.resume()
    return saves.save_line.snapshot()


def _on_change(action, change_id: str) -> Any:
    try:
        action(change_id)
    except KeyError:
        raise HTTPException(status_code=404, detail={"error": "not_found", "message": "This change is no longer in the list."})
    except LineError as exc:
        raise saves.refused_by_line(exc)
    return saves.save_line.snapshot()


@router.post("/{change_id}/retry")
def retry_change(change_id: str, _: str = Depends(get_current_user)):
    """Put a failed change in the line again."""
    return _on_change(saves.save_line.retry, change_id)


@router.delete("/{change_id}")
def remove_change(change_id: str, _: str = Depends(get_current_user)):
    """Cancel a change that waits, or dismiss a finished one."""
    return _on_change(saves.save_line.remove, change_id)
