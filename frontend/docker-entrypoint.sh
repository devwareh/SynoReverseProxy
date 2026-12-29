#!/bin/sh
set -e

# Default ports if not set
export NGINX_PORT="${NGINX_PORT:-8889}"
export BACKEND_PORT="${BACKEND_PORT:-18888}"

# Fill in the ports. Naming the variables keeps nginx's own $variables as they are.
envsubst '${NGINX_PORT} ${BACKEND_PORT}' \
  < /etc/nginx/templates/default.conf.template > /etc/nginx/conf.d/default.conf

exec nginx -g "daemon off;"
