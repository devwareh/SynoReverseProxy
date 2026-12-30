#!/usr/bin/env python3
"""Check a running copy of Synology Reverse Proxy Manager from the outside.

It fails to log in on purpose, so that login is locked for a while afterwards.

Usage:
    python scripts/security_test.py [BASE_URL] [USERNAME] [PASSWORD]

Example:
    python scripts/security_test.py http://localhost:8889 admin admin123
"""
import sys
from contextlib import contextmanager

import requests

BASE_URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8889"
USERNAME = sys.argv[2] if len(sys.argv) > 2 else "admin"
PASSWORD = sys.argv[3] if len(sys.argv) > 3 else "admin123"

GREEN, RED, YELLOW, BLUE, RESET = "\033[92m", "\033[91m", "\033[93m", "\033[94m", "\033[0m"


def passed(message):
    print(f"{GREEN}✓ PASS{RESET}: {message}")


def failed(message):
    print(f"{RED}✗ FAIL{RESET}: {message}")


def warn(message):
    print(f"{YELLOW}⚠ WARN{RESET}: {message}")


def expect(response, good_codes, good, bad, tell=failed):
    if response.status_code in good_codes:
        passed(good)
        return True
    tell(f"{bad} (status: {response.status_code})")
    return False


@contextmanager
def errors_of(what):
    """One request that breaks must not stop the checks after it."""
    try:
        yield
    except Exception as exc:
        failed(f"Error testing {what}: {exc}")


def log_in(username=USERNAME, password=PASSWORD):
    """Returns the session and the answer."""
    session = requests.Session()
    return session, session.post(f"{BASE_URL}/auth/login", json={"username": username, "password": password})


def test_authentication_bypass():
    for what, cookie, good, bad in [
        ("protected endpoint", None, "Protected endpoints require authentication", "Protected endpoint accessible without auth"),
        ("invalid session", "invalid_session_id_12345", "Invalid session IDs are rejected", "Invalid session ID accepted"),
        ("empty session", "", "Empty session IDs are rejected", "Empty session ID accepted"),
    ]:
        with errors_of(what):
            cookies = None if cookie is None else {"web_session_id": cookie}
            expect(requests.get(f"{BASE_URL}/rules", cookies=cookies), [401], good, bad)


def test_login_security():
    with errors_of("login"):
        _, response = log_in()
        if expect(response, [200], "Login with correct credentials works", "Login failed with correct credentials"):
            if response.cookies.get("web_session_id"):
                passed("Session cookie is set")
                if "HttpOnly" in response.headers.get("Set-Cookie", ""):
                    passed("Cookie has HttpOnly flag")
                else:
                    warn("Cookie may not have HttpOnly flag (check Set-Cookie header)")
            else:
                failed("Session cookie not set")
    with errors_of("incorrect password"):
        _, response = log_in(password="wrong_password")
        expect(response, [401], "Login with incorrect password is rejected", "Incorrect password accepted")
    with errors_of("non-existent user"):
        _, response = log_in("nonexistent_user", "any_password")
        expect(response, [401], "Non-existent user login is rejected", "Non-existent user accepted")
    with errors_of("SQL injection"):
        _, response = log_in("admin' OR '1'='1", "anything")
        expect(response, [401], "SQL injection attempt rejected", "SQL injection attempt not rejected", warn)


def test_session_management():
    with errors_of("session"):
        session, response = log_in()
        if response.status_code != 200:
            failed("Could not login for session test")
            return
        expect(session.get(f"{BASE_URL}/rules"), [200], "Session works after login", "Session not working after login")
        cookie = session.cookies.get("web_session_id")
        response = session.post(f"{BASE_URL}/auth/logout")
        if response.status_code != 200:
            failed(f"Logout failed (status: {response.status_code})")
            return
        # With the old cookie, not only without one
        response = requests.get(f"{BASE_URL}/rules", cookies={"web_session_id": cookie})
        expect(response, [401], "Logout invalidates session", "Session still valid after logout")


def test_password_security():
    with errors_of("password change"):
        session, response = log_in()
        if response.status_code != 200:
            failed("Could not login for password change test")
            return
        for current, new, good, bad, tell in [
            ("wrong", "newpass123", "Password change requires correct current password",
             "Password change accepted with wrong current password", failed),
            (PASSWORD, "short", "Short passwords are rejected", "Short password accepted", warn),
        ]:
            response = session.post(f"{BASE_URL}/auth/change-password",
                                    json={"current_password": current, "new_password": new})
            expect(response, [400], good, bad, tell)


def test_information_disclosure():
    with errors_of("information disclosure"):
        _, response = log_in("nonexistent", "wrong")
        text = response.text.lower()
        if response.status_code != 401:
            failed(f"Unexpected status code: {response.status_code}")
        elif "user" in text and "exist" in text:
            warn("Error message may reveal user existence")
        else:
            passed("Error messages don't reveal user existence")
    with errors_of("stack trace exposure"):
        text = requests.get(f"{BASE_URL}/rules/invalid_id_that_should_404").text.lower()
        if "traceback" in text or "exception" in text:
            warn("Stack traces may be exposed in error responses")
        else:
            passed("No stack traces exposed")


def test_csrf_protection():
    with errors_of("CSRF protection"):
        _, response = log_in()
        if "samesite" in response.headers.get("Set-Cookie", "").lower():
            passed("SameSite cookie attribute is set")
        else:
            warn("SameSite cookie attribute not found - CSRF protection may be weak")


def test_input_validation():
    with errors_of("XSS"):
        _, response = log_in("<script>alert('xss')</script>", "test")
        expect(response, [401], "XSS attempt in username rejected", "XSS attempt not rejected", warn)
    with errors_of("long password"):
        _, response = log_in(password="a" * 10000)
        expect(response, [400, 401, 413], "Very long password handled appropriately", "Very long password accepted", warn)


def test_rate_limiting():
    with errors_of("brute force"):
        refused = sum(log_in(password=f"wrong{i}")[1].status_code == 401 for i in range(10))
        if refused == 10:
            warn("No rate limiting detected - 10 failed login attempts all processed")
        else:
            passed(f"Rate limiting may be active ({refused}/10 attempts processed)")


def main():
    print(f"\nTesting {BASE_URL} as {USERNAME}")
    try:
        response = requests.get(f"{BASE_URL}/", timeout=5)
    except requests.exceptions.RequestException as exc:
        failed(f"Cannot connect to {BASE_URL}. Is the server running? {exc}")
        sys.exit(1)
    if not expect(response, [200], "Server is reachable", "Server not responding correctly"):
        sys.exit(1)

    for title, test in [
        ("Authentication Bypass Attempts", test_authentication_bypass),
        ("Login Security", test_login_security),
        ("Session Management", test_session_management),
        ("Password Security", test_password_security),
        ("Information Disclosure", test_information_disclosure),
        ("CSRF Protection", test_csrf_protection),
        ("Input Validation", test_input_validation),
        ("Rate Limiting / Brute Force Protection", test_rate_limiting),  # Last, because it locks the login
    ]:
        print(f"\n{BLUE}[TEST]{RESET} {title}")
        test()


if __name__ == "__main__":
    main()
