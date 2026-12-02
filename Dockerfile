# One image: the web app (with the simulation compiled to WebAssembly) and the Rust server that
# serves it and the API. Multi-arch: the deploy builds linux/arm64 for the Graviton server.

# 1. Web app: architecture-independent, so it always builds on the build machine (no emulation).
FROM --platform=$BUILDPLATFORM node:22-bookworm AS web
ENV PATH="/root/.cargo/bin:${PATH}"
RUN curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --target wasm32-unknown-unknown \
 && curl -sSf https://rustwasm.github.io/wasm-pack/installer/init.sh | sh
RUN corepack enable
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY web/package.json web/
RUN pnpm install --frozen-lockfile
COPY sim sim
COPY web web
RUN pnpm build

# 2. Server, for the target architecture.
FROM rust:1-bookworm AS server
WORKDIR /src
COPY sim sim
COPY server server
RUN cargo build --release --manifest-path server/Cargo.toml

# 3. Runtime.
FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 brainlings
COPY --from=server /src/server/target/release/brainlings-server /usr/local/bin/brainlings-server
COPY --from=web /src/web/dist /app/web
ENV WEB_DIR=/app/web PORT=8080
EXPOSE 8080
USER brainlings
CMD ["brainlings-server"]
