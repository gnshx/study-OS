from __future__ import annotations

import hmac

from fastapi import Header, HTTPException, Request, status

INTERNAL_TOKEN_HEADER = "X-Internal-Service-Token"


def _constant_time_equal(expected: str, candidate: str) -> bool:
    return hmac.compare_digest(expected.encode("utf-8"), candidate.encode("utf-8"))


def _extract_bearer_token(authorization: str | None) -> tuple[bool, str | None]:
    """Parse an Authorization header.

    Returns (is_valid_syntax, token_or_none). If the header is absent, returns (True, None).
    If present but not a well-formed single-token Bearer header, returns (False, None).
    """
    if authorization is None:
        return True, None
    parts = authorization.split(" ")
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        return False, None
    return True, parts[1]


def verify_service_token(
    expected_token: str,
    *,
    header_token: str | None = None,
    authorization: str | None = None,
) -> bool:
    """Verify internal caller credentials in constant time, failing closed.

    Never logs or returns token values. Accepts either `X-Internal-Service-Token`
    or `Authorization: Bearer <token>`. If both headers are sent, both must match.
    """
    if not expected_token or not expected_token.strip():
        return False

    bearer_ok, bearer_token = _extract_bearer_token(authorization)
    if not bearer_ok:
        return False

    if header_token is not None and not header_token:
        return False

    candidates = [tok for tok in (header_token, bearer_token) if tok is not None]
    if not candidates:
        return False

    # Evaluate every supplied credential without short-circuiting.
    matches = True
    for candidate in candidates:
        if not _constant_time_equal(expected_token, candidate):
            matches = False
    return matches


def require_service_token(
    request: Request,
    x_internal_service_token: str | None = Header(default=None, alias=INTERNAL_TOKEN_HEADER),
    authorization: str | None = Header(default=None, alias="Authorization"),
) -> None:
    """FastAPI dependency enforcing internal service authentication."""
    settings = request.app.state.settings
    if not verify_service_token(
        settings.INTERNAL_SERVICE_TOKEN,
        header_token=x_internal_service_token,
        authorization=authorization,
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "error": {
                    "code": "UNAUTHORIZED",
                    "message": "Missing or invalid internal service token.",
                }
            },
            headers={"WWW-Authenticate": "Bearer"},
        )
