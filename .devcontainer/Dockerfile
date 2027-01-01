FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    git curl ca-certificates jq \
  && rm -rf /var/lib/apt/lists/*

# Install gitleaks for commit-time secret scanning
ARG GITLEAKS_VERSION=8.24.2
RUN ARCH=$(dpkg --print-architecture) \
  && case "$ARCH" in amd64) GARCH="x64";; arm64) GARCH="arm64";; *) GARCH="$ARCH";; esac \
  && curl -fsSL "https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/gitleaks_${GITLEAKS_VERSION}_linux_${GARCH}.tar.gz" \
     | tar -xz -C /usr/local/bin gitleaks \
  && chmod +x /usr/local/bin/gitleaks

USER node
WORKDIR /workspaces/ai-chat
