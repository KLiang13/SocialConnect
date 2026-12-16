"""Validate observed HTTP exchanges against the generated OpenAPI contract."""

from email import policy
from email.parser import BytesParser
from functools import lru_cache
from http.cookies import SimpleCookie
import json
import os
from pathlib import Path
import re
from urllib.parse import parse_qs, unquote, urlsplit


@lru_cache(maxsize=1)
def contract():
    from jsonschema import Draft202012Validator, FormatChecker
    api = json.loads((Path(__file__).resolve().parents[1] / "contracts/openapi.json").read_text(encoding="utf-8"))
    formats = FormatChecker()

    def validator(schema):
        return Draft202012Validator({"components": api["components"], **schema}, format_checker=formats)
    paths = [
        (path, re.compile("/".join(f"(?P<{part[1:-1]}>[^/]+)" if part.startswith("{") else re.escape(part)
                                   for part in path.split("/"))), operations)
        for path, operations in sorted(api["paths"].items(), key=lambda entry: entry[0].count("{"))
    ]
    return api, paths, validator


def schema_issue(validator, schema, value):
    error = next(validator(schema).iter_errors(value), None)
    if error is None:
        return None
    # The path and keyword identify the mismatch without recording payload values.
    location = "/".join(map(str, error.absolute_schema_path))
    return f"{location or '<root>'}: {error.validator}"


def request_parameters(op, request, path_values, query, validator):
    headers = {name.lower(): value for name, value in request.header_items()}
    for parameter in op.get("parameters", []):
        name, source, schema = parameter["name"], parameter["in"], parameter["schema"]
        if source == "header":
            value = headers.get(name.lower())
        elif source == "path":
            value = unquote(path_values[name])
        else:
            values = query.get(name, [])
            if len(values) > 1:
                yield f"repeated request query {name}"
                continue
            value = values[0] if values else None
            if value is not None and schema.get("type") == "integer" and re.fullmatch(r"-?[0-9]+", value):
                value = int(value)
            elif schema.get("type") == "boolean" and value in ("true", "false"):
                value = value == "true"
        if value is None:
            if parameter.get("required"):
                yield f"missing successful request {source} {name}"
        elif issue := schema_issue(validator, schema, value):
            yield f"request {source} {name}: {issue}"

    if any("sessionCookie" in requirement for requirement in op.get("security", [])):
        cookies = SimpleCookie()
        cookies.load(headers.get("cookie", ""))
        if "sc_session" not in cookies:
            yield "missing session cookie on successful authenticated request"


def request_body(op, request, validator):
    content = op.get("requestBody", {}).get("content", {})
    if not content:
        return None
    header = request.get_header("Content-type", "")
    kind = header.partition(";")[0].strip().lower()
    if kind not in content:
        return "successful request Content-Type is absent from OpenAPI"
    if kind == "application/json":
        try:
            value = json.loads(request.data or b"")
        except (UnicodeDecodeError, json.JSONDecodeError):
            return "missing or malformed successful request JSON"
    elif kind == "multipart/form-data":
        message = BytesParser(policy=policy.default).parsebytes(
            b"Content-Type: " + header.encode("ascii") + b"\r\n\r\n" + (request.data or b"")
        )
        if not message.is_multipart() or message.defects:
            return "malformed successful multipart request"
        value = {}
        for part in message.iter_parts():
            name = part.get_param("name", header="content-disposition")
            if name is None or name in value:
                return "missing or duplicate multipart field name"
            value[name] = part.get_content()
            if name == "file" and part.get_filename() and part.get_payload(decode=True):
                value[name] = "<binary>"
    else:
        return "successful request media type has no validator"
    if issue := schema_issue(validator, content[kind]["schema"], value):
        return f"request body {issue}"
    return None


def check_exchange(request, response, payload):
    api, paths, validator = contract()
    method = request.get_method()
    url = urlsplit(request.full_url)
    status = response.status
    path, op, match = next(((template, operations[method.lower()], match) for template, pattern, operations in paths
                           if method.lower() in operations and (match := pattern.fullmatch(url.path))),
                          (None, None, None))
    if op is None:
        return method, "<unmatched>", status, ["route is absent from OpenAPI"]

    issues = []
    spec = op["responses"].get(str(status), op["responses"].get("default"))
    if spec is None:
        return method, path, status, ["response status is absent from OpenAPI"]
    if "$ref" in spec:
        spec = api["components"]["responses"][spec["$ref"].rsplit("/", 1)[-1]]
    for name, header in spec.get("headers", {}).items():
        value = response.headers.get(name)
        if value is None:
            if header.get("required"):
                issues.append(f"missing response header {name}")
        elif issue := schema_issue(validator, header["schema"], value):
            issues.append(f"response header {name}: {issue}")

    content = spec.get("content", {})
    media_type = response.headers.get_content_type()
    if not content:
        if payload:
            issues.append("response body is not declared for this status")
    elif media_type not in content:
        issues.append("response Content-Type is absent from OpenAPI")
    elif media_type == "application/json":
        try:
            value = json.loads(payload)
        except (UnicodeDecodeError, json.JSONDecodeError):
            issues.append("malformed response JSON")
        else:
            if issue := schema_issue(validator, content[media_type]["schema"], value):
                issues.append(f"response JSON {issue}")

    if 200 <= status < 300:
        issues.extend(request_parameters(op, request, match.groupdict(), parse_qs(url.query, keep_blank_values=True), validator))
        if issue := request_body(op, request, validator):
            issues.append(issue)
    return method, path, status, issues


def observe(request, response, payload, filename=None):
    filename = filename or os.environ.get("SOCIALCONNECT_CONTRACT_LOG")
    if filename:
        method, template, status, issues = check_exchange(request, response, payload)
        with Path(filename).open("a", encoding="utf-8") as log:
            log.write(json.dumps({"method": method, "path": template, "status": status, "issues": issues}) + "\n")
