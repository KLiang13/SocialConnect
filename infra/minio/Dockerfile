FROM golang:1.26.8-alpine AS build
RUN CGO_ENABLED=0 GOBIN=/out go install github.com/minio/minio@v0.0.0-20260212201848-7aac2a2c5b7c
FROM alpine:3.23.0
RUN addgroup -S app && adduser -S -G app app && mkdir /data && chown app:app /data
COPY --from=build /out/minio /usr/local/bin/minio
USER app
ENTRYPOINT ["minio"]
