"""Bounded, versioned continuation tokens (not authentication credentials)."""

import base64
import binascii
import hashlib
import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime

MAX_ID = 2**63 - 1


class InvalidCursor(ValueError):
    pass


@dataclass(frozen=True)
class Position:
    id: int
    ordered_at: datetime | None = None


def scope_digest(resource: str, dataset: str | None = None, filters: dict | None = None):
    data = json.dumps([resource, dataset, filters], sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(data.encode()).hexdigest()


def encode_cursor(scope: str, position: Position) -> str:
    payload = {
        "v": 1,
        "s": scope,
        "id": position.id,
        "at": position.ordered_at.astimezone(UTC).isoformat() if position.ordered_at else None,
    }
    return (
        base64.urlsafe_b64encode(
            json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("ascii")
        )
        .decode("ascii")
        .rstrip("=")
    )


def decode_cursor(token: str | None, scope: str, *, timed: bool = False) -> Position | None:
    if token is None:
        return None
    try:
        if not 1 <= len(token) <= 512 or not re.fullmatch(r"[A-Za-z0-9_-]+", token):
            raise ValueError
        payload = json.loads(
            base64.b64decode(token + "=" * (-len(token) % 4), altchars=b"-_", validate=True)
        )
        if not isinstance(payload, dict) or set(payload) != {"v", "s", "id", "at"}:
            raise ValueError
        if type(payload["v"]) is not int or payload["v"] != 1 or payload["s"] != scope:
            raise ValueError
        if type(payload["id"]) is not int or not 1 <= payload["id"] <= MAX_ID:
            raise ValueError
        stamp = None
        if timed:
            if not isinstance(payload["at"], str):
                raise ValueError
            stamp = datetime.fromisoformat(payload["at"])
            if stamp.tzinfo is None:
                raise ValueError
            stamp = stamp.astimezone(UTC)
        elif payload["at"] is not None:
            raise ValueError
        position = Position(payload["id"], stamp)
        # Reject noncanonical encodings, ambiguous payloads and extra whitespace/duplicate keys.
        if encode_cursor(scope, position) != token:
            raise ValueError
        return position
    except (ValueError, TypeError, UnicodeError, binascii.Error, OverflowError, RecursionError):
        raise InvalidCursor("Invalid continuation cursor") from None
