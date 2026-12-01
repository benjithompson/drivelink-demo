"""Validate gateway responses against the public contract (openapi.yaml).

The validator reads the schemas directly from the contract file, so a contract change
changes the tests with no copy step. References resolve inside the one contract document.
"""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Any

import jsonschema
import yaml
from referencing import Registry
from referencing.jsonschema import DRAFT7

CONTRACT_URI = "urn:drivelink:mobile-api:openapi"
METHODS = ("get", "put", "post", "delete", "patch")


def _escape(token: str) -> str:
    return token.replace("~", "~0").replace("/", "~1")


class Contract:
    def __init__(self, path: Path):
        self.path = Path(path)
        with self.path.open() as fh:
            self.doc: dict[str, Any] = yaml.safe_load(fh)
        self._registry = Registry().with_resource(CONTRACT_URI, DRAFT7.create_resource(self.doc))
        self._operations: dict[str, tuple[str, str, dict]] = {}
        for path_key, item in self.doc.get("paths", {}).items():
            for method in METHODS:
                op = item.get(method)
                if op and "operationId" in op:
                    self._operations[op["operationId"]] = (path_key, method, op)

    # ---- schema access -------------------------------------------------------------
    def _validator(self, pointer: str) -> jsonschema.Draft7Validator:
        return jsonschema.Draft7Validator(
            {"$ref": f"{CONTRACT_URI}#{pointer}"},
            registry=self._registry,
            format_checker=jsonschema.Draft7Validator.FORMAT_CHECKER,
        )

    def schema_names(self) -> list[str]:
        return sorted(self.doc["components"]["schemas"])

    def validate_schema(self, name: str, instance: Any) -> None:
        """Validate one value against components/schemas/<name>."""
        if name not in self.doc["components"]["schemas"]:
            raise KeyError(f"No schema {name!r} in {self.path}")
        self._raise(self._validator(f"/components/schemas/{_escape(name)}"), instance, name)

    def operation_ids(self) -> list[str]:
        return sorted(self._operations)

    def response_pointer(self, operation_id: str, status: int, content_type: str | None) -> str | None:
        """JSON pointer of the documented response schema, or None for a body-less response."""
        path_key, method, op = self._operations[operation_id]
        responses = op.get("responses", {})
        key = str(status)
        if key not in responses:
            raise AssertionError(
                f"{operation_id}: status {status} is not documented (documented: {sorted(responses)})")
        response = responses[key]
        pointer = f"/paths/{_escape(path_key)}/{method}/responses/{key}"
        if "$ref" in response:
            ref = response["$ref"]
            pointer = ref[1:]
            response = self._resolve_local(ref)
        content = response.get("content")
        if not content:
            return None
        media = (content_type or "").split(";")[0].strip().lower()
        if media not in content:
            raise AssertionError(
                f"{operation_id} {status}: content type {content_type!r} is not documented "
                f"(documented: {sorted(content)})")
        return f"{pointer}/content/{_escape(media)}/schema"

    def validate_response(self, operation_id: str, response) -> Any:
        """Check a requests.Response against the contract. Return the parsed body (or None)."""
        pointer = self.response_pointer(
            operation_id, response.status_code, response.headers.get("Content-Type"))
        if pointer is None:
            assert not response.content.strip(), (
                f"{operation_id} {response.status_code}: the contract has no body, got {response.text[:200]!r}")
            return None
        body = response.json()
        self._raise(self._validator(pointer), body, f"{operation_id} {response.status_code}")
        return body

    # ---- helpers -------------------------------------------------------------------
    def _resolve_local(self, ref: str) -> dict:
        node: Any = self.doc
        for token in ref.lstrip("#/").split("/"):
            node = node[token.replace("~1", "/").replace("~0", "~")]
        return node

    @staticmethod
    def _raise(validator: jsonschema.Draft7Validator, instance: Any, what: str) -> None:
        errors = sorted(validator.iter_errors(instance), key=lambda e: list(e.absolute_path))
        if errors:
            lines = [f"- {'/'.join(map(str, e.absolute_path)) or '<root>'}: {e.message}" for e in errors[:10]]
            more = f"\n  ... and {len(errors) - 10} more" if len(errors) > 10 else ""
            raise AssertionError(f"{what} does not match the contract:\n" + "\n".join(lines) + more)


@lru_cache(maxsize=4)
def load_contract(path: str | Path) -> Contract:
    return Contract(Path(path))
