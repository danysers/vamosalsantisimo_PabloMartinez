ARG NODE_IMAGE=node:22.23.5-bookworm-slim@sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee
FROM ${NODE_IMAGE} AS dependencies
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack install --global pnpm@11.27.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN --mount=type=cache,id=vas-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --network-concurrency=4 --child-concurrency=1 --store-dir=/pnpm/store

FROM dependencies AS build
COPY . .
ENV NEXT_BUILD_CPUS=1 NODE_OPTIONS=--max-old-space-size=3072 RAYON_NUM_THREADS=1
# Use the frozen install above; do not reinstall when its cache mount is absent.
RUN pnpm --config.verifyDepsBeforeRun=false run build

FROM dependencies AS production-dependencies
RUN --mount=type=cache,id=vas-pnpm-store,target=/pnpm/store \
    CI=true npm_config_store_dir=/pnpm/store npm_config_offline=true pnpm prune --prod

FROM ${NODE_IMAGE} AS runtime-files
WORKDIR /app
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /app/assets/certificates ./assets/certificates
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/lib/accreditation-token.ts /app/lib/email-templates.ts /app/lib/email-link-token.ts /app/lib/recovery-code.ts /app/lib/sponsor-media.mjs /app/lib/bounded-download.mjs /app/lib/traffic-guard.mjs /app/lib/email-bounce.mjs ./lib/
COPY --from=build /app/lib/flyer-media.mjs ./lib/
COPY --from=build /app/lib/sponsor-links.mjs ./lib/
COPY --from=build /app/lib/certificate-worker-auth.mjs ./lib/
COPY --from=build /app/lib/admission-rehearsal-keys.mjs /app/lib/registration-qr.ts ./lib/
COPY --from=production-dependencies /app/node_modules ./node_modules
RUN node scripts/strip-runtime-tools.mjs && mkdir -p .next/cache/traffic-guard && chown -R 65532:65532 .next/cache

# Node bundles OpenSSL; do not ship unused system libssl (the app does not call
# QUIC APIs). Keep the patched compression libraries and C++ runtimes needed by
# Node/native modules, with their package records for image scanning.
FROM gcr.io/distroless/cc-debian13:nonroot@sha256:29ee70762214fe8190cea04ef1c0a84a8365879e047ce8f911ae5a5ab2355fa2 AS cc-runtime

# Distroless has not yet incorporated Debian's glibc security update. Overlay
# only the signed libc6 package, including its actual dpkg record for scanning.
# Do not add apt, a shell, or the rest of this build stage to the runtime.
FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0 AS patched-libc
RUN apt-get update && apt-get install -y --no-install-recommends libc6=2.41-12+deb13u6 \
    && test "$(dpkg-query -W -f='${Version}' libc6)" = '2.41-12+deb13u6' \
    && mkdir -p /patched/var/lib/dpkg/status.d \
    && dpkg-query -L libc6 | while IFS= read -r file; do \
        if [ -f "$file" ] || [ -L "$file" ]; then cp -a --parents "$file" /patched; fi; \
       done \
    && dpkg-query -s libc6 > /patched/var/lib/dpkg/status.d/libc6

FROM gcr.io/distroless/base-nossl-debian13:nonroot@sha256:4006ac92504be607b70de01d1f64f38288c69fcd8faa820f6d3aed266ea32ac5
COPY --from=patched-libc /patched/ /
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=runtime-files /usr/local/bin/node /usr/local/bin/node
COPY --from=cc-runtime /usr/lib/aarch64-linux-gnu/libgcc_s.so.1 /usr/lib/aarch64-linux-gnu/libgcc_s.so.1
COPY --from=cc-runtime /usr/lib/aarch64-linux-gnu/libstdc++.so.6* /usr/lib/aarch64-linux-gnu/
COPY --from=cc-runtime /usr/lib/aarch64-linux-gnu/libz.so.1* /usr/lib/aarch64-linux-gnu/
COPY --from=cc-runtime /usr/lib/aarch64-linux-gnu/libzstd.so.1* /usr/lib/aarch64-linux-gnu/
COPY --from=cc-runtime /var/lib/dpkg/status.d/libgcc-s1 /var/lib/dpkg/status.d/libgcc-s1
COPY --from=cc-runtime /var/lib/dpkg/status.d/libstdc++6 /var/lib/dpkg/status.d/libstdc++6
COPY --from=cc-runtime /var/lib/dpkg/status.d/zlib1g /var/lib/dpkg/status.d/zlib1g
COPY --from=cc-runtime /var/lib/dpkg/status.d/libzstd1 /var/lib/dpkg/status.d/libzstd1
COPY --from=runtime-files /app /app
USER 65532:65532
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/node"]
CMD ["scripts/start-production.mjs"]
