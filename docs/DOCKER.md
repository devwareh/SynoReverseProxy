# Docker Deployment Guide

This guide explains how to deploy the Synology Reverse Proxy Manager using Docker and Docker Compose.

## Prerequisites

- Docker Engine 20.10+ or Docker Desktop
- Docker Compose 2.0+
- Access to your Synology NAS
- Synology NAS credentials

## Quick Start

1. **Clone the repository** (if not already done):

   ```bash
   git clone <repository-url>
   cd SynoReverseProxy
   ```

2. **Set environment variables** in a file named `.env` next to `docker-compose.yml`
   (start from `config/.env.example`) or via Portainer:

   - `SYNOLOGY_NAS_URL` - Your NAS URL (e.g., `http://YOUR_NAS_IP:5000`)
   - `SYNOLOGY_USERNAME` - Your DSM username
   - `SYNOLOGY_PASSWORD` - Your DSM password

3. **Start the containers**:

   ```bash
   docker compose up -d
   ```

4. **Access the application** (using default ports):
   - Frontend UI: `http://your-nas-ip:8889` (or custom port if `FRONTEND_PORT` is set)
   - API Docs: `http://your-nas-ip:8889/docs`

## Port Configuration

Only the web UI's port is published: `8889`, or `FRONTEND_PORT` if you set it. The web UI passes API requests on to the backend, so both have the same address.

```bash
# In .env
FRONTEND_PORT=3000
```

The backend listens on `BACKEND_PORT` (default `18888`) inside the Docker network. To reach it directly, for example from a script on the NAS, add a file `docker-compose.override.yml`:

```yaml
services:
  backend:
    ports: ["127.0.0.1:18888:18888"]
```

Docker Compose reads that file by itself, but not when you name files with `-f`, as for building from source. Then add `-f docker-compose.override.yml` too.

## Environment Variables

### Required Variables

| Variable            | Description           | Example                   |
| ------------------- | --------------------- | ------------------------- |
| `SYNOLOGY_NAS_URL`  | Your Synology NAS URL | `http://YOUR_NAS_IP:5000` |
| `SYNOLOGY_USERNAME` | DSM username          | `admin`                   |
| `SYNOLOGY_PASSWORD` | DSM password          | `your_password`           |

### Optional Variables

<!-- AUTO-GENERATED from config/.env.example -->
**Synology NAS**

| Variable | Description | Default |
| -------- | ----------- | ------- |
| `SYNOLOGY_OTP_CODE` | 2FA OTP code (rarely needed: the web UI asks for it) | - |
| `SYNOLOGY_DEVICE_NAME` | Name under which DSM lists this app as a trusted device | `SynoReverseProxy` |
| `SYNOLOGY_SESSION_EXPIRY_SECS` | NAS session lifetime in seconds | `518400` (6 days) |
| `SYNOLOGY_SSL_VERIFY` | Verify NAS SSL certificate | `false` |

**Web UI Authentication**

| Variable | Description | Default |
| -------- | ----------- | ------- |
| `APP_USERNAME` | Pre-set web UI username. The setup wizard then only asks for the password | - |
| `APP_PASSWORD` | Pre-set web UI password (skips setup wizard). Changing it here also changes the login | - |
| `APP_DISABLE_AUTH` | No web login at all. Only use this when something else keeps strangers out | `false` |
| `APP_SESSION_EXPIRY_SECS` | Web session lifetime in seconds | `3600` (1 hour) |
| `APP_REMEMBER_ME_EXPIRY_SECS` | "Remember me" session lifetime in seconds | `2592000` (30 days) |

**Security**

| Variable | Description | Default |
| -------- | ----------- | ------- |
| `APP_USE_HTTPS` | Set `true` when you open the web UI with `https://`. Logging in with `http://` doesn't work then | `false` |
| `APP_RATE_LIMIT_ENABLED` | Enable login rate limiting | `true` |
| `APP_RATE_LIMIT_MAX_ATTEMPTS` | Max failed login attempts before lockout | `5` |
| `APP_RATE_LIMIT_WINDOW` | Rate-limit window in seconds | `300` (5 min) |
| `CORS_ORIGINS` | Other websites that may use the API with your login (comma-separated URLs). With `APP_DISABLE_AUTH`, also the address of this app if it has a public name | - |
| `ENVIRONMENT` | `development` lets development servers on private addresses use the API | `production` |
| `FORWARDED_ALLOW_IPS` | Who may tell the backend the visitor's address. Never use `*` | Docker's addresses |
| `LOG_LEVEL` | `DEBUG`, `INFO`, `WARNING` or `ERROR` | `INFO` |

**Ports & Docker**

| Variable | Description | Default |
| -------- | ----------- | ------- |
| `FRONTEND_PORT` | Frontend web server port | `8889` |
| `BACKEND_PORT` | Port of the backend inside the Docker network | `18888` |
| `PUID` | Host user ID for file ownership inside the container | - |
| `PGID` | Host group ID for file ownership inside the container | - |
<!-- END AUTO-GENERATED -->

**Special characters**: in `.env`, put a value in single quotes, for example `SYNOLOGY_PASSWORD='pa$$word #1'`. Written directly into a Compose file, a `$` has to be doubled: `$$`.

**Variables**: `${NAME}` is replaced by the value of `NAME`, for example `SYNOLOGY_NAS_URL=http://${NAS_IP}:5000`. In `config/.env` that also happens in single quotes, so a password that contains `${` doesn't work there. Set such a password in the `.env` next to `docker-compose.yml`, in single quotes.

**HTTPS**: to open the web UI with `https://`, create a reverse proxy rule for it in DSM (to `localhost:8889`) and set `APP_USE_HTTPS=true`.

## Deployment Methods

### Method 1: Docker Compose (Recommended)

1. Copy `config/.env.example` to `.env` next to `docker-compose.yml` and fill it in.

2. Start:

   ```bash
   docker compose up -d
   ```

   This uses the published images. To build them from the source code instead:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
   ```

3. View logs:

   ```bash
   docker compose logs -f
   ```

4. Stop services:
   ```bash
   docker compose down
   ```

### Installing Portainer

1. In Container Manager, open **Registry**, search for `portainer` and download `portainer/portainer-ce`.
2. Open **Container > Create** and set:
   - Container name: `portainer`
   - Port: `9000:9000`
   - Volume: `/var/run/docker.sock:/var/run/docker.sock`
3. Start the container and open `http://your-nas-ip:9000`.

### Method 2: Portainer

Portainer is a popular Docker management UI for NAS devices. Here's how to deploy using Portainer:

1. **Create a Stack**:

   - Go to Portainer → Stacks → Add Stack
   - Name: `syno-reverse-proxy`
   - Build method: Upload or paste `docker-compose.yml`

2. **Set Environment Variables**:

   - In the Stack editor, scroll to "Environment variables"
   - Add the required variables:
     - `SYNOLOGY_NAS_URL`
     - `SYNOLOGY_USERNAME`
     - `SYNOLOGY_PASSWORD`
     - `FRONTEND_PORT` (optional, default: 8889)

3. **Deploy the Stack**:

   - Click "Deploy the stack"
   - Portainer downloads the images and starts the containers

4. **Access the Application** (using default ports):
   - `http://your-nas-ip:8889` (or custom port if `FRONTEND_PORT` is set)

### Method 3: Synology Container Manager

1. **Create a Project**:

   - Open Container Manager
   - Go to Project → Create
   - Name: `syno-reverse-proxy`
   - Source: Upload `docker-compose.yml`

2. **Configure Environment Variables**:

   - In the project settings, add environment variables
   - Set all required variables

3. **Deploy**:
   - Click "Create" to start the containers

## Volume Mounts

The application uses three folders:

- `./config` → `/app/config` - Stores the web login, and a `.env` file if you put one there
- `./data` → `/app/data` - Stores sessions, encryption keys, which rules are turned off, and changes that aren't saved yet
- `./logs` → `/app/logs` - Stores application logs

They keep their content when the containers are replaced. Include `config` and `data` in your backups. Without `data/disabled_rules.json`, the app can't tell which access profile a turned-off rule had before, and asks you to choose one.

## File Ownership (PUID/PGID)

Without `PUID` and `PGID`, the backend runs as root, and its files belong to root. With them, the files belong to you, so you can edit and back them up in File Station, and the app has fewer rights.

1. Run `id` on the NAS, for example over SSH. It shows something like `uid=1026(you) gid=100(users)`.
2. Set `PUID=1026` and `PGID=100` with your own numbers.
3. Run `docker compose up -d`.

## Network Configuration

- Both services are on the same Docker network (`syno-network`)
- The web UI's nginx connects to the backend by its service name: `http://backend:18888`
- Only the web UI's port is published

## Health Checks

Both images include a health check, so the Compose file needs none:

- **Backend**: Checks that the API answers without an error, every 30 seconds
- **Frontend**: Checks `http://localhost:8889/` (or custom `FRONTEND_PORT`) every 30 seconds

## First Login Setup

1. Open the web UI. Choose a username and password for it, and log in.
2. The app connects to the NAS with the login from the environment variables.
3. If that account uses 2FA, the app asks for a code. DSM then trusts this app under the name `SynoReverseProxy`, and no code is needed any more.

If the connection doesn't work, the web UI shows the reason, and a button to try again.

### Doing the same with the API

```bash
# Log in to the app first; this saves the cookie in cookies.txt
curl -c cookies.txt -X POST http://your-nas-ip:8889/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username": "admin", "password": "your_web_password"}'

# Without 2FA, leave out the code: -d '{}'
curl -b cookies.txt -X POST http://your-nas-ip:8889/auth/first-login \
  -H "Content-Type: application/json" \
  -d '{"otp_code": "123456"}'
```

An error comes with a status of 400 or higher and explains itself:

```json
{
  "detail": {
    "success": false,
    "error": "Invalid OTP code",
    "message": "The provided OTP code is incorrect or expired. Please generate a new OTP code and try again.",
    "requires_otp": true
  }
}
```

## Troubleshooting

### Containers won't start

1. **Check logs**:

   ```bash
   docker compose logs backend
   docker compose logs frontend
   ```

2. **Verify environment variables**:

   ```bash
   docker compose config
   ```

3. **Check port conflicts**:
   ```bash
   netstat -tuln | grep 8889  # (or your FRONTEND_PORT)
   ```

### Backend authentication errors

- Verify `SYNOLOGY_NAS_URL` is correct
- Check username and password
- "Blocked this app's IP address": DSM blocks an address after several failed logins. Remove it under Control Panel > Security > Protection, then correct the username and password
- `scripts/debug_login.py` logs in the same way as the app and shows the answer of the NAS
- Check backend logs: `docker compose logs backend`

### Frontend can't connect to backend

- Verify both containers are running: `docker compose ps`
- Check that nginx reaches the backend: `docker compose exec frontend wget -qO- http://backend:18888/`

### Port conflicts

If port 8889 is already in use, set another one in `.env` and run `docker compose up -d`:

```bash
FRONTEND_PORT=3000
```

### Permission errors

If you see permission errors with volumes:

```bash
sudo chown -R $USER:$USER config/ data/ logs/
```

## Updating the Application

```bash
docker compose pull
docker compose up -d
```

Read [Upgrading](UPGRADING.md) first when you come from 1.6.2 or older.

If you build the images from the source code:

```bash
git pull
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

## Security Considerations

- **Never commit** `docker-compose.yml` with real credentials
- Keep the login of your NAS in `.env`, readable only by you: `chmod 600 .env`
- Keep Docker and images updated
- Use strong passwords for Synology DSM
- Enable 2FA on your Synology NAS

## Maintenance

### View logs

```bash
docker compose logs -f [service_name]
```

### Restart a service

```bash
docker compose restart [service_name]
```

### Stop all services

```bash
docker compose down
```

### Start over (⚠️ deletes the web login and the NAS connection)

```bash
docker compose down
rm -rf config data logs
```

## Support

For issues or questions:

1. Check the logs: `docker compose logs`
2. Verify environment variables are set correctly
3. Ensure ports are not in use
4. Check Docker and Docker Compose versions
