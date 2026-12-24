"""Trusted local, versioned JSON registry. Digest detects corruption, not authenticity."""

import hashlib
import json
import os
import re
import tempfile
from pathlib import Path

from .model import Model

ROOT = Path(__file__).resolve().parents[4] / "artifacts" / "recommendations"
MAX_BYTES = 8 * 1024 * 1024


class ArtifactError(ValueError):
    pass


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def identifier(model):
    return hashlib.sha256(canonical(model.model_dump(mode="json"))).hexdigest()


def directory(slug, root):
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,79}", slug):
        raise ArtifactError("Invalid dataset")
    return root / slug


def atomic_write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def publish(model, *, activate=False, root=None):
    folder = directory(model.slug, ROOT if root is None else root)
    model_id = identifier(model)
    data = canonical({"model_id": model_id, "model": model.model_dump(mode="json")})
    if len(data) > MAX_BYTES:
        raise ArtifactError("Artifact too large")
    atomic_write(folder / "versions" / f"{model_id}.json", data)
    if activate:
        atomic_write(folder / "active.json", data)
    return model_id


def load(slug, root=None):
    path = directory(slug, ROOT if root is None else root) / "active.json"
    try:
        with path.open("rb") as stream:
            data = stream.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise ArtifactError("Artifact too large")
        payload = json.loads(data)
        if not isinstance(payload, dict) or set(payload) != {"model_id", "model"}:
            raise ArtifactError("Invalid artifact")
        model = Model.model_validate(payload["model"])
        mid = identifier(model)
        if mid != payload["model_id"] or model.slug != slug or canonical(payload) != data:
            raise ArtifactError("Artifact integrity check failed")
        return mid, model
    except FileNotFoundError:
        return None
    except (OSError, ValueError, TypeError, RecursionError, OverflowError):
        raise ArtifactError("Invalid active artifact") from None
