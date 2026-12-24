# The Storycreep container image (PRD FR-ADMIN-01 AC4, §10.8): the storycreep
# binary, with the web interface embedded in it, on a distroless base that
# has no shell, no package manager, and no build toolchain, running as a
# non-root user. Build it from the repository's root:
#
#   docker build -f deploy/Dockerfile -t storycreep .
#
# The build stage runs on the build machine's own platform and cross-compiles
# the binary for the image's, so building for both published platforms needs
# no emulation:
#
#   docker buildx build --platform linux/amd64,linux/arm64 -f deploy/Dockerfile .
#
# Dockerfile.dockerignore, next to this file, sends only the sources of the
# server, the web app, and the public site.
#
# The base images are named by tag rather than by digest, because nothing
# would update a digest: a tag picks up Go's patch releases and the base
# image's updated CA certificates and time zones at every build.

# The web app's bundle and the public site, which the binary embeds
# (server/internal/webassets). They are the same for every platform, so they
# are built once, on the build machine's platform, with the pnpm that
# package.json pins, from the lockfile alone.
FROM --platform=$BUILDPLATFORM node:24-slim AS web
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 CI=true
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY web/app/package.json web/app/
COPY web/shared/package.json web/shared/
COPY web/site/package.json web/site/
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    corepack enable pnpm && \
    pnpm install --frozen-lockfile --filter @storycreep/app... --filter @storycreep/site...
COPY web/shared/ web/shared/
COPY web/app/ web/app/
# The table of case folding that @storycreep/shared/fold reads, as the
# canvas's tag filter compares tags as the server does; and what play mode's
# runtime, @storycreep/shared/flow, reads (plan item 71): the Unicode tables
# of the expressions' evaluator, and the JSON Schemas of the published format
# and of the save state, which its loader checks a snapshot against.
COPY schema/unicode/fold.json schema/unicode/tables.json schema/unicode/
COPY schema/published/v1/ schema/published/v1/
COPY schema/save-state/v1/ schema/save-state/v1/
# The sample project, which the demo's script holds (PRD FR-PUB-03).
COPY server/internal/sample/the-lighthouse-keeper.zip server/internal/sample/
# Vite writes the bundle to server/internal/webassets/dist/app.
RUN pnpm --filter @storycreep/app build
# The site's sources, the release notes that its changelog lists (PRD
# FR-PUB-01 AC5), the documents of the repository that its documentation
# shows, and the OpenAPI document and the JSON Schemas that its references
# are generated from (FR-PUB-06, web/site/src/docs.ts), after the app's
# build, which a change of none of them changes. The site's documentation is
# of the image's release, which STORYCREEP_VERSION names, as v1.2.0, as
# /version reports it (server/internal/version), or as 1.2.0, the site's
# build taking it without its v, or of the main branch's development without
# it. Astro writes the site to server/internal/webassets/dist/site, and its
# build fails on a page that its check finds a problem with
# (web/site/src/check.ts).
COPY web/site/ web/site/
COPY docs/release-notes/ docs/release-notes/
COPY docs/configuration.md docs/error-codes.md docs/
COPY deploy/README.md deploy/
COPY godot/addons/storycreep/README.md godot/addons/storycreep/
COPY schema/ schema/
ARG STORYCREEP_VERSION=
RUN STORYCREEP_SITE_VERSION="${STORYCREEP_VERSION#v}" pnpm --filter @storycreep/site build

FROM --platform=$BUILDPLATFORM golang:1.26-alpine AS build
# The Go of this image builds the binary: a go.mod that needs a newer one
# fails the build, rather than downloading another toolchain.
ENV GOTOOLCHAIN=local CGO_ENABLED=0
WORKDIR /src/server
COPY server/ ./
COPY --from=web /src/server/internal/webassets/dist/ ./internal/webassets/dist/
ARG TARGETOS
ARG TARGETARCH
# What /version reports. The build has no Git checkout to read the revision
# from, so CI passes it (package version).
ARG STORYCREEP_VERSION=
ARG STORYCREEP_COMMIT=
ARG STORYCREEP_COMMIT_TIME=
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    v=github.com/CyberCute-Studio/storycreep/server/internal/version && \
    GOOS=$TARGETOS GOARCH=$TARGETARCH go build -tags webdist -trimpath -buildvcs=false \
      -ldflags="-s -w -X $v.release=$STORYCREEP_VERSION -X $v.commit=$STORYCREEP_COMMIT -X $v.commitTime=$STORYCREEP_COMMIT_TIME" \
      -o /out/usr/local/bin/storycreep ./cmd/storycreep
# The asset directory, where docker-compose.yml mounts a named volume. Docker
# fills a new volume from the image's directory, its owner included, so the
# server's user can write to the volume.
RUN mkdir -p /out/var/lib/storycreep/assets

FROM gcr.io/distroless/static-debian13:nonroot
ARG STORYCREEP_VERSION=
ARG STORYCREEP_COMMIT=
LABEL org.opencontainers.image.title="Storycreep" \
      org.opencontainers.image.description="A self-hostable tool for designing branching game narratives" \
      org.opencontainers.image.source="https://github.com/CyberCute-Studio/storycreep" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      org.opencontainers.image.version="$STORYCREEP_VERSION" \
      org.opencontainers.image.revision="$STORYCREEP_COMMIT"
COPY --from=build /out/usr/local/bin/storycreep /usr/local/bin/storycreep
COPY --from=build --chown=65532:65532 /out/var/lib/storycreep /var/lib/storycreep
# The base image's nonroot user, by number, so that a runtime that refuses to
# run as root, as Kubernetes does with runAsNonRoot, can tell that it is not
# root without reading the image's /etc/passwd.
USER 65532:65532
# STORYCREEP_HTTP_ADDR's default. The admin port, which serves /metrics,
# listens on the container's loopback interface unless STORYCREEP_ADMIN_ADDR
# says otherwise.
EXPOSE 8080
# The server reports ready once the database step of startup is done, which
# applies the pending migrations, so it gets two minutes for that.
HEALTHCHECK --interval=30s --timeout=10s --start-period=2m --start-interval=2s \
  CMD ["/usr/local/bin/storycreep", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/storycreep"]
CMD ["serve"]
