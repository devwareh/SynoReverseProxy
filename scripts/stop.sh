#!/bin/bash

# Stop script for Synology Reverse Proxy Manager
# Stops the backend and frontend servers that start.sh started, and nothing else

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
PID_FILE="$SCRIPT_DIR/../logs/servers.pid"

if [ ! -f "$PID_FILE" ]; then
    echo -e "${YELLOW}No servers started by start.sh are running${NC}"
    exit 0
fi

# Print a process and everything it started
process_tree() {
    local child
    echo "$1"
    for child in $(pgrep -P "$1"); do
        process_tree "$child"
    done
}

PIDS=""
while read -r pid; do
    # The number may belong to an unrelated program by now, for example after a reboot
    case "$(ps -p "$pid" -o command= 2>/dev/null)" in
        *"uvicorn app.main:app"*|*"npm start"*|*"react-scripts"*) PIDS="$PIDS $(process_tree "$pid")" ;;
    esac
done < "$PID_FILE"

if [ -n "$PIDS" ]; then
    echo -e "${YELLOW}Stopping Synology Reverse Proxy Manager...${NC}"
    # shellcheck disable=SC2086 # One argument per process
    kill $PIDS 2>/dev/null
    for _ in 1 2 3 4 5; do
        # shellcheck disable=SC2086
        kill -0 $PIDS 2>/dev/null || break
        sleep 1
    done
    # shellcheck disable=SC2086
    kill -9 $PIDS 2>/dev/null
fi
rm -f "$PID_FILE"
echo -e "${GREEN}✓ Servers stopped${NC}"
