# Backend Dockerfile for Synology Reverse Proxy Manager
FROM python:3.11-slim

WORKDIR /app

# Used by the entrypoint to run as PUID:PGID
RUN apt-get update && \
    apt-get install -y --no-install-recommends gosu && \
    rm -rf /var/lib/apt/lists/* && \
    gosu nobody true

# Copy requirements first for better caching
COPY requirements.txt constraints.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY app/ ./app/
COPY docker-entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh && mkdir -p data logs config

# Version shown by the app. The VERSION file is outside this build context.
ARG APP_VERSION=
ENV APP_VERSION=${APP_VERSION}

# Backend port (can be overridden via build arg or at runtime)
ARG BACKEND_PORT=18888
ENV BACKEND_PORT=${BACKEND_PORT}
EXPOSE ${BACKEND_PORT}

HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
    CMD ["python", "-c", "import os, urllib.request as r; r.urlopen('http://127.0.0.1:' + (os.getenv('BACKEND_PORT') or '18888') + '/', timeout=5)"]

ENTRYPOINT ["/entrypoint.sh"]

# "exec" lets uvicorn receive the stop signal, so that the container stops at once
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port \"${BACKEND_PORT:-18888}\""]
