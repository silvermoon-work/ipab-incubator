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

# Provision the baseline PMO skill runtime into /home/eval/.agents/skills/pmo.
# Optional --overlay bundles can layer modified skill files on top of this baseline.
RUN useradd -m -d /home/eval -s /bin/bash eval \
  && mkdir -p /home/eval/.agents/skills/pmo /home/eval/.pmo/projects /work/repo /work/trial /opt/eval/harness \
  && chown -R eval:eval /home/eval /work /opt/eval

COPY --chown=eval:eval pmo-skill/ /home/eval/.agents/skills/pmo/

LABEL org.ipab.eval.copilot_version="${COPILOT_CLI_VERSION}"

USER eval
ENV HOME=/home/eval
ENV PMO_SKILL_DIR=/home/eval/.agents/skills/pmo
WORKDIR /work/repo

