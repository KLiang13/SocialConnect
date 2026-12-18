"""Run the Go media collection integration test against a disposable project."""

import re


DOCKERFILE = """# syntax=docker/dockerfile:1
FROM golang:1.26.8-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY . .
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    go test -tags integration -c -o /media-gc.test ./internal/platform/identity
FROM alpine:3.23.0
COPY --from=build /media-gc.test /media-gc.test
ENTRYPOINT ["/media-gc.test"]
"""


def verify_media_gc(run, project, env, log):
    if not re.fullmatch(r"sce2e[0-9a-f]{10}", project):
        raise ValueError("Media GC requires a disposable suite project")
    image = project + "-gc-test"
    fixture_env = {
        "SOCIALCONNECT_TEST_DISPOSABLE": "1",
        "SOCIALCONNECT_TEST_DATABASE_URL":
            f"postgres://socialconnect:{env['POSTGRES_PASSWORD']}@postgres:5432/socialconnect?sslmode=disable",
        "SOCIALCONNECT_TEST_MINIO_ENDPOINT": "minio:9000",
        "SOCIALCONNECT_TEST_MINIO_USER": env["MINIO_ACCESS_KEY"],
        "SOCIALCONNECT_TEST_MINIO_PASSWORD": env["MINIO_SECRET_KEY"],
    }
    run(["docker", "build", "--tag", image, "--file", "-", "backend"], env=env, log=log,
        stdin=DOCKERFILE)
    try:
        command = ["docker", "run", "--rm", "--network", project + "_default"]
        for key in fixture_env:
            command.extend(("--env", key))
        run(command + [image, "-test.v", "-test.run", "^TestMediaGCPostgresAndMinIO$"],
            env=env | fixture_env, log=log)
    finally:
        run(["docker", "image", "rm", image], env=env, log=log, check=False)
