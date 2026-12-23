FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    git \
  && rm -rf /var/lib/apt/lists/*

RUN useradd -m -s /bin/bash eval \
  && mkdir -p /workspace /eval/overlays \
  && chown -R eval:eval /workspace /eval

USER eval
WORKDIR /workspace
