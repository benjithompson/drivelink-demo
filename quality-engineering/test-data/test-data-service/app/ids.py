"""Id rules of a data pack (ARCHITECTURE.md section 6, step 1)."""

from __future__ import annotations

import re
import secrets

# ARCHITECTURE.md gives the alphabet "23456789abcdefghjkmnpqrstuvwxyz".
# We leave out "q": the VIN contains the pack characters in upper case, and the
# public Vin schema forbids I, O and Q (pattern ^[A-HJ-NPR-Z0-9]{17}$).
PACK_ALPHABET = "23456789abcdefghjkmnprstuvwxyz"
PACK_ID_RE = re.compile(r"^pk-[23456789abcdefghjkmnpqrstuvwxyz]{6}$")
VIN_RE = re.compile(r"^[A-HJ-NPR-Z0-9]{17}$")
EMAIL_DOMAIN = "drivelink.test"
PASSWORD_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
BASELINE_PACK_ID = "baseline"


def new_pack_id() -> str:
    return "pk-" + "".join(secrets.choice(PACK_ALPHABET) for _ in range(6))


def is_pack_id(value: str) -> bool:
    return value == BASELINE_PACK_ID or bool(PACK_ID_RE.match(value))


def pack_chars(pack_id: str) -> str:
    return pack_id.removeprefix("pk-")


def email(pack_id: str, n: int) -> str:
    """`<packId>.u<nn>@drivelink.test`, nn from 01."""
    return f"{pack_id}.u{n:02d}@{EMAIL_DOMAIN}"


def password() -> str:
    """12 characters, at least one lower case letter, one upper case letter and one digit."""
    while True:
        value = "".join(secrets.choice(PASSWORD_ALPHABET) for _ in range(12))
        if any(c.islower() for c in value) and any(c.isupper() for c in value) and any(c.isdigit() for c in value):
            return value


def pin() -> str:
    """4 random digits. The first digit is not 0, so that spreadsheet tools keep all 4 digits."""
    return str(1000 + secrets.randbelow(9000))


def vin(pack_id: str, powertrain: str, serial: int) -> str:
    """`DL` + `EV`/`GS` + `26` + 6 pack characters in upper case + 5-digit serial = 17 characters."""
    if not 1 <= serial <= 99999:
        raise ValueError("serial must be 1..99999")
    kind = "EV" if powertrain == "EV" else "GS"
    value = f"DL{kind}26{pack_chars(pack_id).upper()}{serial:05d}"
    if len(value) != 17:
        raise ValueError(f"VIN {value} is not 17 characters")
    return value
