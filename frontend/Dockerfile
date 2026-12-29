# Frontend Dockerfile for Synology Reverse Proxy Manager
# Multi-stage build: Build React app, then serve with nginx

# Stage 1: Build React application
FROM node:22-alpine AS builder

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install dependencies
RUN npm ci

# Copy scripts directory (for sync-version.js)
COPY scripts ./scripts

# Copy source code
COPY . .

# Build argument for version (passed from CI/CD or defaults to package.json version)
ARG APP_VERSION
ENV APP_VERSION=${APP_VERSION}

# Generate version.js from APP_VERSION build arg
RUN if [ -n "$APP_VERSION" ]; then \
    echo "Using version from build arg: $APP_VERSION" && \
    printf '%s\n' \
    "export const APP_VERSION = \"$APP_VERSION\";" \
    "" \
    "export const VERSION_INFO = {" \
    "  version: APP_VERSION," \
    "  buildDate: process.env.REACT_APP_BUILD_DATE || new Date().toISOString().split('T')[0]," \
    "};" \
    > src/utils/version.js; \
    else \
    echo "No APP_VERSION provided, running sync-version script" && \
    (npm run sync-version || echo "Warning: sync-version failed, using existing version.js"); \
    fi

# Build the React app
RUN npm run build

# Stage 2: Serve with nginx
FROM nginx:alpine

# envsubst fills in the ports
RUN apk add --no-cache gettext

# Copy nginx config template
COPY nginx.conf.template /etc/nginx/templates/default.conf.template

# Copy entrypoint script
COPY docker-entrypoint.sh /docker-entrypoint.sh
RUN chmod +x /docker-entrypoint.sh

# Copy built files from builder stage
COPY --from=builder /app/build /usr/share/nginx/html

# Default port (can be overridden via environment variable)
ARG NGINX_PORT=8889
ENV NGINX_PORT=${NGINX_PORT}

# Expose port (will be set dynamically)
EXPOSE ${NGINX_PORT}

# Health check (port will be set via env var at runtime)
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
    CMD wget --quiet --tries=1 --spider "http://127.0.0.1:${NGINX_PORT:-8889}/" || exit 1

# Use custom entrypoint
ENTRYPOINT ["/docker-entrypoint.sh"]
