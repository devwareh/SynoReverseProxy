#!/usr/bin/env bash
# Branch test runner: builds the images from this source code and tests them.
# Needs only Docker. It runs next to an installed copy of the app without touching it.
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export BACKEND_PORT="${BACKEND_PORT:-18888}"
export FRONTEND_PORT="${TEST_PORT:-18889}"
PROJECT="syno-branch-test"
OVERRIDE_FILE="$(mktemp)"
RESULTS=""
FAILED=0

# Other names and folders than the real app, which may be running on this machine
cat > "$OVERRIDE_FILE" <<'OVERRIDE_EOF'
services:
  backend:
    container_name: syno-branch-test-backend
    volumes:
      - test-data:/app/data
      - test-logs:/app/logs
      - test-config:/app/config
  frontend:
    container_name: syno-branch-test-frontend
volumes:
  test-data:
  test-logs:
  test-config:
OVERRIDE_EOF

compose() {
  docker compose -p "$PROJECT" --project-directory "$REPO_ROOT" \
    -f "$REPO_ROOT/docker-compose.yml" -f "$REPO_ROOT/docker-compose.build.yml" -f "$OVERRIDE_FILE" "$@"
}

cleanup() {
  compose down --volumes --remove-orphans > /dev/null 2>&1
  rm -f "$OVERRIDE_FILE"
}

# phase "Name" command...
phase() {
  local name="$1"
  shift
  echo ""
  echo "==> $name"
  if "$@"; then
    RESULTS="$RESULTS  ✅ $name\n"
  else
    RESULTS="$RESULTS  ❌ $name\n"
    FAILED=1
  fi
}

# The source is mounted read-only and copied inside: "npm ci" would otherwise replace
# this machine's node_modules with ones for Linux
backend_tests() {
  docker run --rm -v "$REPO_ROOT:/src:ro" --entrypoint sh syno-reverse-proxy-backend:local -c '
    apt-get update -qq && apt-get install -y -qq nginx-light gettext-base > /dev/null &&
    mkdir /work && cd /src && cp -r backend config frontend/nginx.conf.template frontend/docker-entrypoint.sh \
      frontend/Dockerfile tests docker-compose.yml VERSION pytest.ini /work/ && cd /work &&
    mkdir frontend && mv nginx.conf.template docker-entrypoint.sh Dockerfile frontend/ &&
    pip install -q -r backend/requirements-dev.txt && python -m pytest -q'
}

frontend_tests() {
  docker run --rm -v "$REPO_ROOT/frontend:/src:ro" -e CI=true node:22-alpine sh -c '
    mkdir /work && cd /src && cp -r package.json package-lock.json public src /work/ && cd /work &&
    npm ci --silent && npm test -- --watchAll=false'
}

answers() {
  curl -fsS --max-time 10 -o /dev/null "http://localhost:$FRONTEND_PORT$1"
}

web_ui_and_api() {
  answers / && answers /version
}

# Only says whether the NAS answers. The login needs a person when the account uses 2FA.
nas_connection() {
  compose exec -T backend python -c '
import sys, requests
from app.core.config import get_settings
settings = get_settings()
settings.require_nas()
url = settings.synology_nas_url + "/webapi/entry.cgi"
params = {"api": "SYNO.API.Info", "version": "1", "method": "query"}
answer = requests.get(url, params=params, timeout=10, verify=settings.synology_ssl_verify).json()
sys.exit(0 if answer.get("success") else 1)'
}

if ! docker info > /dev/null 2>&1; then
  echo "✗ Docker is not running"
  exit 1
fi
trap cleanup EXIT

phase "Build the images" compose build
if [ "$FAILED" -eq 0 ]; then
  phase "Backend tests" backend_tests
  phase "Frontend tests" frontend_tests
  phase "Start the app until it is healthy" compose up -d --wait
  phase "Web UI and API answer" web_ui_and_api
  if [ -n "${SYNOLOGY_NAS_URL:-}" ] || [ -f "$REPO_ROOT/.env" ]; then
    phase "The NAS answers" nas_connection
  else
    RESULTS="$RESULTS  ⏭  The NAS answers (skipped: SYNOLOGY_NAS_URL isn't set)\n"
  fi
fi

echo ""
echo "Results"
printf "%b" "$RESULTS"
exit "$FAILED"
