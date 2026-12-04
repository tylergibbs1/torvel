# syntax=docker/dockerfile:1
# Headless Torvel: the single-file CLI in a small image, for experiments and remote workers.
# Build from the repository root (docs/PACKAGING.md has the run examples):
#   docker build -f apps/cli/Dockerfile --build-arg TORVEL_COMMIT=$(git rev-parse HEAD) -t torvel-cli .

FROM node:24-bookworm-slim AS build
ENV CI=1 ELECTRON_SKIP_BINARY_DOWNLOAD=1
WORKDIR /src
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile --filter "@torvel/cli..."
ARG TORVEL_COMMIT=unknown
RUN TORVEL_COMMIT="$TORVEL_COMMIT" node apps/cli/scripts/build-binary.ts

# glibc and libstdc++ for node, nothing else: no shell, no package manager.
FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /src/apps/cli/dist/bin/torvel /usr/local/bin/torvel
COPY --from=build /src/LICENSE /src/NOTICE /src/THIRD-PARTY-NOTICES.md /usr/share/doc/torvel/
WORKDIR /work
ENTRYPOINT ["/usr/local/bin/torvel"]
