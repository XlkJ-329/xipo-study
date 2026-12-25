FROM --platform=$BUILDPLATFORM golang:1.22-alpine AS build
WORKDIR /src
# The upstream module requires Go 1.23. Use Go's verified toolchain download.
ENV GOTOOLCHAIN=go1.23.12
COPY go.mod go.sum ./
COPY third_party ./third_party
RUN --mount=type=secret,id=ca,target=/etc/ssl/certs/ca-certificates.crt go mod download
# Build directly from the source context without copying it into an extra layer.
ARG TARGETARCH
RUN --mount=type=bind,target=/src --mount=type=secret,id=ca,target=/etc/ssl/certs/ca-certificates.crt CGO_ENABLED=0 GOOS=linux GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /captcha ./cmd/go-captcha-service
FROM alpine:3.22
WORKDIR /app
COPY --from=build /captcha ./captcha
COPY --chown=10001:10001 config.json gocaptcha.json ./
USER 10001
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=4s CMD wget -Y off -qO- http://127.0.0.1:8080/status/health || exit 1
ENTRYPOINT ["./captcha"]
