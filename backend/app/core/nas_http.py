"""One way of talking HTTP to the NAS, with errors that are safe to show.

``requests`` errors contain the full URL with the session id in it, so none of
them may leave this module. They are turned into NasRequestError, whose text is
written for the user.
"""
import logging
from typing import Any, Dict, Optional
from urllib.parse import urljoin, urlsplit

import requests

from app.utils.redact import redact

_logger = logging.getLogger(__name__)

# Seconds to connect and to wait for an answer. DSM reloads its web server after
# a change to a rule, which can take a while on a small NAS.
NAS_TIMEOUT = (5, 30)
_REDIRECTS = (301, 302, 303, 307, 308)
_MAX_REDIRECTS = 3


class NasRequestError(Exception):
    """The NAS couldn't be reached or didn't answer like DSM. ``str()`` is safe to show."""


def _origin(url: str) -> str:
    parts = urlsplit(url)
    return f"{parts.scheme}://{parts.hostname}{f':{parts.port}' if parts.port else ''}"


def _explain(exc: Exception, url: str) -> str:
    """Say what went wrong and what to check, without quoting the exception."""
    where = _origin(url)
    if isinstance(exc, requests.exceptions.SSLError):
        return (
            f"The security certificate of {where} isn't trusted. Set SYNOLOGY_SSL_VERIFY=false, "
            "or use the name the certificate was issued for in SYNOLOGY_NAS_URL."
        )
    if isinstance(exc, requests.exceptions.Timeout):
        return (
            f"The NAS at {where} didn't answer in time. Check the address in SYNOLOGY_NAS_URL "
            "and that the DSM firewall lets this container through."
        )
    if isinstance(exc, requests.exceptions.ConnectionError):
        text = str(exc).lower()
        if "refused" in text:
            return (
                f"The NAS refused the connection to {where}. Check the port in SYNOLOGY_NAS_URL "
                "(DSM usually uses 5000 for http and 5001 for https)."
            )
        if "resolve" in text or "name or service" in text or "nodename" in text:
            return f"The name in {where} can't be found. Use the NAS's IP address in SYNOLOGY_NAS_URL."
        return f"The connection to {where} failed. Check SYNOLOGY_NAS_URL and that the NAS is on."
    return f"The address {where} can't be used. Check SYNOLOGY_NAS_URL."


def nas_request(
    http,
    method: str,
    url: str,
    *,
    params: Optional[Dict[str, Any]] = None,
    data: Optional[Dict[str, Any]] = None,
    verify: bool = True,
    timeout=NAS_TIMEOUT,
) -> Dict[str, Any]:
    """Send a request to DSM and return the decoded JSON answer.

    ``http`` is a requests session. Raises NasRequestError when there is no
    usable answer. An answer that says ``success: false`` is returned as is.
    """
    for _ in range(_MAX_REDIRECTS + 1):
        try:
            # requests would turn a redirected POST into a GET and lose the body,
            # so redirects (DSM's http to https) are followed here instead.
            resp = getattr(http, method)(
                url, params=params, verify=verify, timeout=timeout, allow_redirects=False,
                **({"data": data} if data is not None else {}),
            )
        except requests.exceptions.RequestException as exc:
            _logger.warning("NAS request failed: %s", redact(exc))
            raise NasRequestError(_explain(exc, url)) from None

        location = resp.headers.get("Location") if resp.status_code in _REDIRECTS else None
        if not location:
            break
        target = urljoin(url, location)
        source_parts, target_parts = urlsplit(url), urlsplit(target)
        # Never hand the login to another machine, or drop from https to http
        if target_parts.hostname != source_parts.hostname or (
            source_parts.scheme == "https" and target_parts.scheme != "https"
        ):
            raise NasRequestError(
                f"The NAS sends this app on to {_origin(target)}. Use that address as SYNOLOGY_NAS_URL."
            )
        # Our own parameters are added again on the next round
        url = target_parts._replace(query="", fragment="").geturl()
    else:
        raise NasRequestError("The NAS keeps redirecting this app. Check SYNOLOGY_NAS_URL.")

    if resp.status_code >= 400:
        _logger.warning("NAS answered HTTP %s", resp.status_code)
        if resp.status_code in (401, 403):
            raise NasRequestError(
                f"The NAS refused access (HTTP {resp.status_code}). If DSM uses an access control "
                "profile or a firewall, allow this container's address there."
            )
        raise NasRequestError(
            f"{_origin(url)} answered with HTTP {resp.status_code} instead of DSM's API. "
            "Check that SYNOLOGY_NAS_URL is the address of DSM itself."
        )
    try:
        result = resp.json()
    except ValueError:
        result = None
    if not isinstance(result, dict):
        raise NasRequestError(
            f"{_origin(url)} answered, but not like DSM. Check that SYNOLOGY_NAS_URL is the "
            "address of DSM itself."
        )
    return result
