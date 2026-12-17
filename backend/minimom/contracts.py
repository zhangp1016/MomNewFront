"""Derive the read boundary from the two checked-in OpenAPI 3.1 documents."""

import json
from copy import deepcopy
from functools import lru_cache
from typing import Any

from jsonschema import Draft202012Validator, FormatChecker

from .config import ROOT
from .errors import Problem
from .modules import READS, Query

SPECS = ("minimom-readonly.openapi.json", "minimom-engineering.openapi.json")
PAGE_LIMIT = 100


def load_specs():
    for name in SPECS:
        yield json.loads((ROOT / "docs" / name).read_text(encoding="utf-8"))


def strict(schema: Any, root: bool = True) -> Any:
    """Close response shapes, including the contract's allOf record extensions."""
    if isinstance(schema, list):
        return [strict(v) for v in schema]
    if not isinstance(schema, dict):
        return schema
    result = {}
    for key, val in schema.items():
        if key == "allOf":
            result[key] = [strict(v, False) for v in val]
        elif key in {"then", "else", "if", "not"}:
            result[key] = val
        else:
            result[key] = strict(val)
    if root and ("$ref" in schema or "properties" in schema or "allOf" in schema):
        result["unevaluatedProperties"] = False
    return result


class Contracts:
    def __init__(self):
        self.schemas: dict[str, dict] = {}
        self.paths: dict[str, str] = {}
        self.specs: dict[str, dict] = {}
        for doc in load_specs():
            schemas = doc["components"]["schemas"]
            if self.schemas.keys() & schemas.keys():
                raise RuntimeError("Duplicate public schema")
            self.schemas.update(schemas)
            for path, entry in doc["paths"].items():
                get = entry["get"]
                op = get["operationId"]
                if op in self.paths or path in self.paths.values():
                    raise RuntimeError("Duplicate operation")
                if "x-grant" in get and READS[op].grant != get["x-grant"]:
                    raise RuntimeError("Grant differs from contract: " + op)
                self.paths[op] = path
                self.specs[op] = {
                    "summary": get.get("summary", op),
                    "parameters": get.get("parameters", []),
                    "schema": get["responses"]["200"]["content"]["application/json"]["schema"],
                }
        if set(self.paths) != set(READS) | {"readMe"}:
            raise RuntimeError("Unregistered contract operation")
        # The V0.70 client also accepts optional package evidence on a V0.62 batch.
        self.schemas["Batch"]["allOf"][1]["properties"].update(
            {name: {"$ref": "#/components/schemas/Id"} for name in ("packageId", "packageCode", "drawing")}
        )
        self.schemas["User"]["properties"]["scopeRevision"] = {
            "type": "string",
            "pattern": "^[a-f0-9]{64}$",
            "description": "Opaque scope revision for the optional X-MiniMOM-Scope precondition.",
        }
        self.inputs = {}
        self.outputs = {}
        components = {"schemas": self.schemas}
        strict_components = {"schemas": {k: strict(v, False) for k, v in self.schemas.items()}}
        for op, spec in self.specs.items():
            params = spec["parameters"]
            schema = {
                "components": components,
                "type": "object",
                "additionalProperties": False,
                "properties": {p["name"]: p["schema"] for p in params},
                "required": [p["name"] for p in params if p.get("required")],
            }
            self.inputs[op] = Draft202012Validator(schema)
            self.outputs[op] = Draft202012Validator(
                {"components": strict_components, **strict(spec["schema"])}, format_checker=FormatChecker()
            )

    def query(self, op: str, path: dict[str, str], params: dict[str, str]) -> Query:
        invalid = Problem(422, "invalid_query")
        if path.keys() & params.keys() or any(
            len(v) > 256 or any(ord(c) < 32 for c in v) for v in [*path.values(), *params.values()]
        ):
            raise invalid
        required_path = {p["name"] for p in self.specs[op]["parameters"] if p["in"] == "path"}
        if path.keys() != required_path:
            raise invalid
        values: dict[str, str | int] = dict(params)
        if "limit" in params:
            number = params["limit"]
            if not number.isascii() or not number.isdecimal() or int(number) > PAGE_LIMIT:
                raise invalid
            values["limit"] = int(number)
        if "cursor" in params and "snapshotId" not in params:
            raise invalid
        if not self.inputs[op].is_valid({**path, **values}):
            raise invalid
        return Query(op, path.copy(), values)

    def validate(self, op: str, payload: dict) -> None:
        if not self.outputs[op].is_valid(payload):
            raise Problem(502, "invalid_projection")

    def document(self, spec: dict, prefix: str, cookie: str) -> dict:
        spec["components"]["schemas"].update(deepcopy(self.schemas))
        spec["components"]["securitySchemes"] = {
            "session": {"type": "apiKey", "in": "cookie", "name": cookie}
        }
        for op, path in self.paths.items():
            method = spec["paths"][prefix + path]["get"]
            method["summary"] = self.specs[op]["summary"]
            method["parameters"] = deepcopy(self.specs[op]["parameters"])
            for param in method["parameters"]:
                if param["name"] == "limit":
                    param["schema"]["maximum"] = PAGE_LIMIT
            method["responses"]["200"]["content"]["application/json"]["schema"] = self.specs[op]["schema"]
            method["security"] = [{"session": []}]
            if op in READS:
                method["x-grant"] = READS[op].grant
                method["parameters"].append(
                    {
                        "in": "header",
                        "name": "X-MiniMOM-Scope",
                        "required": False,
                        "schema": self.schemas["User"]["properties"]["scopeRevision"],
                    }
                )
        return spec


@lru_cache(maxsize=1)
def contracts() -> Contracts:
    return Contracts()
