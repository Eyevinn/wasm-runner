FROM ubuntu:22.04

WORKDIR /runner
RUN apt-get -y update && apt-get --yes install \
  curl \
  xz-utils \
  git
# Pinned to the Node 24.x line for CVE-2026-111497 (Brotli decoder RCE).
# The build fails if the installed Node is below 24.22.1, the fixed release.
RUN curl -fsSL https://deb.nodesource.com/setup_24.x | bash - && \
  apt-get install -y nodejs && \
  node -e 'const [M,m,p]=process.versions.node.split(".").map(Number); if (M!==24||m<22||(m===22&&p<1)) { console.error("Node "+process.versions.node+" is below 24.22.1 (CVE-2026-111497)"); process.exit(1) }' && \
  node --version
# WasmEdge is pinned: install.sh and install.py are both fetched from the
# release tag (install.sh would otherwise pull install.py from master). The
# build fails unless the installed binary reports the pinned version.
ENV WASMEDGE_VERSION=0.18.1
RUN curl -sSf "https://raw.githubusercontent.com/WasmEdge/WasmEdge/${WASMEDGE_VERSION}/utils/install.sh" -o /tmp/wasmedge-install.sh && \
  INSTALL_PY_URL="https://raw.githubusercontent.com/WasmEdge/WasmEdge/${WASMEDGE_VERSION}/utils/install.py" \
  bash /tmp/wasmedge-install.sh -v "${WASMEDGE_VERSION}" -p /runner && \
  rm -f /tmp/wasmedge-install.sh && \
  /runner/bin/wasmedge --version | grep -F "${WASMEDGE_VERSION}"
COPY ./scripts ./
# Wasmtime from the v48 LTS line, verified against a pinned sha256. The script
# removes its download in the same layer (a cached download fails the maker
# secret scan). Only /runner/bin/wasmtime is installed.
ENV WASMTIME_VERSION=48.0.11
RUN /runner/install-wasmtime.sh "${WASMTIME_VERSION}" /runner
# `wasmtime run` creates its cache directory at startup and exits 1 without
# running the module when it cannot. The app runs as `runner` via runuser, which
# keeps root's HOME, so point the cache at a directory `runner` owns.
ENV XDG_CACHE_HOME=/runner/.cache
COPY ./api ./api
RUN cd /runner/api && \
  npm install --unsafe-perm
VOLUME /usercontent
RUN groupadd -r runner && useradd -r -g runner runner -d /runner
RUN chown -R runner:runner /runner
ENV PORT=8080
# Version of @osaas/cli installed into the image below and run by
# docker-entrypoint.sh. This is the single place the version is pinned. The
# install happens at build time so a container start makes no npm registry call.
# The npm cache is removed in the same RUN: a cached tarball left under
# /root/.npm/_cacache makes the maker secret scan reject the image.
ENV OSAAS_CLI_VERSION=4.35.0
RUN npm install --global --prefix /usr/local --omit=dev --no-audit --no-fund "@osaas/cli@${OSAAS_CLI_VERSION}" \
 && test -x /usr/local/bin/osc \
 && npm cache clean --force \
 && rm -rf /root/.npm
ENTRYPOINT [ "/runner/docker-entrypoint.sh" ]

CMD ["node", "/runner/api/server.js"]