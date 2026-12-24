# syntax=docker/dockerfile:1.7
# Build from the repo root, which holds the pnpm workspace and lockfile:
#   docker build -f apps/web/Dockerfile .
# ffmpeg encodes the link-preview clips (src/lib/server/og/clips.ts): a static build, of which the runtime takes only
# the binary, rather than Debian's package and the shared libraries it pulls in.
FROM mwader/static-ffmpeg:9.1-1@sha256:52d9dd0ea1d6521e6205634f27bb187860b1c5a4bb8f7f1279aded27184ae138 AS ffmpeg

# Images are pinned by digest, so every build starts from the same one until Dependabot (.github/dependabot.yml)
# moves the digest to the tag's newer one.
FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS base
# Debian's security updates, which the Node image can go weeks without (LOC-1364). A build with a layer
# cache reuses this step until the digest above moves, so it picks up newer updates then.
RUN apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/*
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable
WORKDIR /app

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# pnpm checks every patch pnpm-workspace.yaml lists, even for packages this install skips.
COPY patches patches/
COPY apps/web/package.json apps/web/
# The design system (packages/ui), a workspace package the app depends on.
COPY packages/ui/package.json packages/ui/
# No cache mount: Railway only accepts one whose id names its service, and the layer cache already
# skips this step while the lockfile and manifests are unchanged. No scripts: the app's `prepare` generates files from
# its source, which isn't here yet, and the image needs none of the install scripts pnpm-workspace.yaml allows.
RUN pnpm install --frozen-lockfile --filter localnetwork... --ignore-scripts
# The other authorities' lexicons come from the network as lexicons/network.json pins them, and the build bundles them
# in. They get their own layer, ahead of the app's source, so a build fetches them only when the pins or the
# dependencies change: fetching them on every deploy let one PDS's timeout fail a deploy (LOC-1200).
COPY lexicons/network.json lexicons/
RUN pnpm --filter localnetwork lexicons:install
COPY lexicons lexicons/
COPY flags flags/
COPY packages/tokens packages/tokens/
COPY packages/ui packages/ui/
# apps/web, and the tools' READMEs, docs and changelogs for their pages (.dockerignore sends only those).
COPY apps apps/
# `vite build` fetches nothing, since the lexicons installed in the layer above, so the step every commit reruns
# doesn't depend on another service being up. No --network=none to enforce that: Railway refuses the flag (LOC-1304).
RUN pnpm --filter localnetwork build
# Its own step, so a failure's log is its own; the build stage's layers never ship.
# hadolint ignore=DL3059
RUN pnpm --filter localnetwork deploy --prod --ignore-scripts /prod
# The link-preview cards read about 48 MiB of their font packages' 305 (the four Noto CJK packages are 269 of that), so
# only those files ship. src/lib/server/og/fonts.ts lists them, and a missing one fails the build here.
# hadolint ignore=DL3059
RUN node apps/web/scripts/og-fonts.ts /prod

FROM base AS runtime
# Forms carry photos (press kit photos up to 5 MB each) and tracklists; adapter-node allows 512 KB by default.
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 DATABASE_PATH=/data/localnetwork.db BODY_SIZE_LIMIT=40M
# The socket's peer is Railway's proxy, so rate limits key callers by X-Real-IP, which Railway's docs list "for
# identifying client's remote IP" (https://docs.railway.com/networking/public-networking/specs-and-limits).
# X-Forwarded-For isn't used: its last entry is a Railway proxy hop. Without the header,
# clientIp keys them as 'unknown'.
# Railway's edge replaces an X-Real-IP the caller sends with the address it saw (checked 2026-12-02 against
# a throwaway Railway service, LOC-1154), so a caller can't pick their own bucket.
ENV ADDRESS_HEADER=x-real-ip
COPY --from=build --chown=node:node /prod/package.json ./
COPY --from=build --chown=node:node /prod/node_modules ./node_modules
COPY --from=build --chown=node:node /app/apps/web/build ./build
COPY --from=ffmpeg /ffmpeg /usr/local/bin/ffmpeg
# scripts/db-backup.ts and what it imports, which plain Node runs from source, for restoring a
# backup over `railway ssh` (README.md, Backups).
COPY --from=build --chown=node:node /app/apps/web/scripts/db-backup.ts ./scripts/
COPY --from=build --chown=node:node /app/apps/web/src/lib/server/logger.ts /app/apps/web/src/lib/server/env-files.ts ./src/lib/server/
COPY --from=build --chown=node:node /app/apps/web/src/lib/server/backup ./src/lib/server/backup/
# The database lives on a volume mounted at /data (`-v` locally, a Railway volume in production);
# Railway refuses a `VOLUME` line. With BACKUP_S3_* set, the app backs it up to a bucket each day.
RUN mkdir -p /data && chown node:node /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD ["node", "-e", "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
# Railway mounts its volume owned by root, so the container starts as root, hands /data to the node
# user, and runs the app as node. Started as another user (`docker run --user`), it runs as that.
# If /data can't be handed over, it stops rather than run the app as root.
ENTRYPOINT ["sh", "-c", "if [ \"$(id -u)\" = 0 ]; then chown -R node:node /data || exit 1; exec setpriv --reuid=node --regid=node --init-groups -- \"$@\"; fi; exec \"$@\"", "--"]
CMD ["node", "build"]
