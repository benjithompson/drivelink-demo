"""Access token check (ARCHITECTURE.md section 2.1). The gateway checks too; this is defense in depth."""

from __future__ import annotations

import jwt
from fastapi import Request

from .problems import token_expired

ISSUER = "drivelink-identity"
AUDIENCE = "drivelink"


def verify_token(token: str, secret: str) -> dict:
    try:
        claims = jwt.decode(
            token,
            secret,
            algorithms=["HS256"],
            audience=AUDIENCE,
            issuer=ISSUER,
            options={"require": ["exp", "sub", "iss", "aud"]},
        )
    except jwt.ExpiredSignatureError:
        raise token_expired("The access token has expired.") from None
    except jwt.InvalidTokenError:
        raise token_expired("The access token is not valid.") from None
    if not isinstance(claims.get("sub"), str) or not claims["sub"]:
        raise token_expired("The access token is not valid.")
    return claims


async def current_user_id(request: Request) -> str:
    """FastAPI dependency: the `sub` claim of a valid bearer token."""
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise token_expired("The access token is missing.")
    claims = verify_token(token.strip(), request.app.state.settings.jwt_secret)
    return claims["sub"]
