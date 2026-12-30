"""API routes for reverse proxy rule CRUD operations."""
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException

from app.api.dependencies import get_current_user, get_mgr
from app.api.results import require_success
from app.api.saves import save_now
from app.core import rule_switch
from app.core.nas_http import NasRequestError
from app.core.synology import SynoReverseProxyManager, get_entries
from app.models.schemas import ReverseProxyRule, SwitchRequest

router = APIRouter(prefix="/rules", tags=["rules"])


def _with_entries(result: Dict[str, Any], entries: List[Dict[str, Any]]) -> Dict[str, Any]:
    return {**result, "data": {**(result.get("data") or {}), "entries": entries}}


@router.get("")
def list_rules(
    mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user)
):
    """List all reverse proxy rules.

    Each rule has ``enabled``. It is false for a rule that was turned off here.
    """
    result = require_success(mgr.list_rules(), "list the rules", status_code=502)
    return _with_entries(result, rule_switch.annotate(mgr, get_entries(result)))


@router.get("/{rule_id}")
def get_rule(
    rule_id: str,
    mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user)
):
    """Get a single reverse proxy rule by ID."""
    result = require_success(mgr.get_rule(rule_id), "read the rule", status_code=502)
    return {**result, "data": {"entry": rule_switch.annotate(mgr, [result["data"]["entry"]])[0]}}


# The routes below answer when the NAS has saved the change. It waits for its turn first, so
# that can take minutes. The page uses /changes instead, which answers at once.

@router.post("")
def create_rule(
    rule: ReverseProxyRule,
    _mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user)
):
    """Create a new reverse proxy rule."""
    try:
        return save_now("create", rule.description, {"rule": rule.model_dump()})
    except rule_switch.SwitchError as exc:
        raise HTTPException(status_code=400, detail={"error": "profile_problem", "message": str(exc)})


@router.put("/{rule_id}")
def update_rule(
    rule_id: str,
    rule: ReverseProxyRule,
    _mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user)
):
    """Update an existing reverse proxy rule.

    ``acl`` is the profile that the rule has while it is on. Editing a rule that is off
    leaves it off; use /rules/switch to change that.
    """
    try:
        return save_now("update", rule.description, {"rule": rule.model_dump()}, [rule_id])
    except rule_switch.RuleGoneError as exc:
        raise HTTPException(status_code=404, detail={"error": "not_found", "code": 404, "message": str(exc)})
    except rule_switch.SwitchError as exc:
        raise HTTPException(status_code=400, detail={"error": "profile_problem", "message": str(exc)})


@router.delete("/{rule_id}")
def delete_rule(
    rule_id: str,
    _mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user)
):
    """Delete a single reverse proxy rule by ID."""
    return save_now("delete", "1 rule", {}, [rule_id])


@router.post("/bulk-delete")
def bulk_delete_rules(
    rule_ids: List[str],
    _mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user)
):
    """Delete multiple reverse proxy rules by IDs."""
    if not rule_ids:
        raise HTTPException(status_code=400, detail="No rule IDs provided")
    return save_now("delete", f"{len(rule_ids)} rule(s)", {}, rule_ids)


@router.post("/switch")
def switch_rules(
    request: SwitchRequest,
    _mgr: SynoReverseProxyManager = Depends(get_mgr),
    _: str = Depends(get_current_user)
):
    """Turn rules on or off.

    DSM has no switch for this, so an "off" rule gets an access control profile
    that refuses every visitor. See app/core/rule_switch.py.
    """
    kind = "turn-on" if request.enabled else "turn-off"
    results = []
    connection_lost = None
    for rule_id in dict.fromkeys(request.ids):
        if connection_lost:
            results.append({"id": rule_id, "success": False, "message": connection_lost})
            continue
        try:
            save_now(kind, "1 rule", {}, [rule_id])
            results.append({"id": rule_id, "success": True})
        except rule_switch.SwitchError as exc:
            results.append({"id": rule_id, "success": False, "message": str(exc)})
        except (NasRequestError, HTTPException) as exc:
            if not results and isinstance(exc, HTTPException):
                raise  # Nothing was done, so the answer that asks for a new NAS login is right
            connection_lost = exc.detail["message"] if isinstance(exc, HTTPException) else str(exc)
            results.append({"id": rule_id, "success": False, "message": connection_lost})

    failed = [r for r in results if not r["success"]]
    if failed:
        done = len(results) - len(failed)
        message = failed[0]["message"]
        if len(results) > 1:
            message = f"{done} of {len(results)} rules were switched. {message}"
        raise HTTPException(
            status_code=409, detail={"error": "switch_failed", "message": message, "results": results}
        )
    return {"success": True, "results": results}
