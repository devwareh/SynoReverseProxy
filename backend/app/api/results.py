"""Turn DSM's answers into HTTP answers."""
import logging
from typing import Any, Dict

from fastapi import HTTPException

from app.core.nas_errors import error_code, nas_error_detail

_logger = logging.getLogger(__name__)


def require_success(result: Dict[str, Any], action: str, *, status_code: int = 400) -> Dict[str, Any]:
    """Return ``result`` if DSM did what was asked, otherwise raise an HTTPException.

    Args:
        action: Completes "The NAS refused to ...".
        status_code: Status for a refusal. Use 502 where the request itself can't
            be at fault, like reading a list.
    """
    # Some DSM answers say success but carry an error as well
    if result.get("success") and not result.get("error"):
        return result
    code = error_code(result)
    if code == 404:
        raise HTTPException(
            status_code=404,
            detail={"error": "not_found", "code": 404, "message": "This entry no longer exists on the NAS."}
        )
    _logger.warning("The NAS refused to %s (DSM error %s)", action, code)
    raise HTTPException(status_code=status_code, detail=nas_error_detail(result, action))
