#!/bin/bash
# Build the images from this source code and start the app with them

set -e
cd "$(dirname "${BASH_SOURCE[0]}")/.."

if ! docker info > /dev/null 2>&1; then
    echo "❌ Error: Docker is not running. Please start Docker first."
    exit 1
fi

if [ ! -f .env ] && [ ! -f config/.env ] && [ -z "$SYNOLOGY_NAS_URL" ]; then
    echo "⚠️  The address and login of the NAS aren't set, so the app can't connect to it."
    echo "   To set them: cp config/.env.example .env, then edit .env"
    read -p "Do you want to continue anyway? (y/n) " -n 1 -r
    echo ""
    if [[ ! $REPLY =~ ^[Yy]$ ]]; then
        exit 1
    fi
fi

mkdir -p data logs config

compose() {
    docker compose -f docker-compose.yml -f docker-compose.build.yml "$@"
}

# --wait: until both health checks succeed
compose up -d --build --wait
compose ps

URL="http://localhost:$(compose exec -T frontend printenv NGINX_PORT)"
echo ""
echo "✅ The app is running:"
echo "  📱 Web UI:   ${URL}"
echo "  📚 API docs: ${URL}/docs"
echo ""
echo "To view logs:        docker compose logs -f"
echo "To stop:             docker compose down"
