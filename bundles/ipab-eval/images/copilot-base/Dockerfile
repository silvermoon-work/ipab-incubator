ARG NODE_IMAGE=node:26.15.1-slim
FROM ${NODE_IMAGE}

ARG COPILOT_CLI_VERSION=1.0.129

RUN apt-get update && apt-get install -y --no-install-recommends \
    bash \
    ca-certificates \
    curl \
    git \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g "@github/copilot@${COPILOT_CLI_VERSION}" \
  && npm cache clean --force

# /home/eval/.agents/skills/pmo is the target directory for PMO skill overlays (--overlay).
RUN useradd -m -d /home/eval -s /bin/bash eval \
  && mkdir -p /home/eval/.agents/skills/pmo /home/eval/.pmo/projects /work/repo /work/trial /opt/eval/harness \
  && chown -R eval:eval /home/eval /work /opt/eval

LABEL org.ipab.eval.copilot_version="${COPILOT_CLI_VERSION}"

USER eval
ENV HOME=/home/eval
WORKDIR /work/repo

