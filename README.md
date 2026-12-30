# Synology Reverse Proxy Manager

[![CI](https://github.com/devwareh/SynoReverseProxy/actions/workflows/ci.yml/badge.svg)](https://github.com/devwareh/SynoReverseProxy/actions/workflows/ci.yml)
[![Docker](https://github.com/devwareh/SynoReverseProxy/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/devwareh/SynoReverseProxy/actions/workflows/docker-publish.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Sponsor](https://img.shields.io/badge/Sponsor-❤️-ff69b4?logo=github-sponsors)](https://github.com/sponsors/Coder-Pranav)

A web application for managing reverse proxy rules on Synology NAS. Designed for Docker deployment with Portainer and Synology Container Manager.

![The list of rules](docs/assets/screenshots/dashboard.png)

## Features

- Manage reverse proxy rules through a web interface
- Secure authentication with device tokens (OTP only needed once)
- You choose the login at the first start (no default password)
- Full CRUD operations on proxy rules
- Turn rules off and on without deleting them
- Rules as a list or as cards
- Changes are saved in the background, so you can keep working
- Import/Export rules as JSON
- Search by name, host, port or access profile
- Access profiles: limit rules to certain IP addresses or subnets
- Works on phones and desktops, in light or dark like your device

## Why use SynoReverseProxy?

While Synology's built-in reverse proxy is powerful (powered by Nginx), the interface is designed for occasional configuration, not active management. SynoReverseProxy wraps the official Synology API in a modern, high-speed dashboard.


| Feature | 🏛️ Synology Built-in UI | ⚡ SynoReverseProxy |
| :--- | :--- | :--- |
| **Engine** | Nginx (Native) | Nginx (Uses Native API) |
| **Ease of Access** | ❌ **Heavy:** Must log into full DSM Desktop (slow load). | ✅ **Instant:** Dedicated lightweight web app. Mobile friendly. |
| **Navigation** | ❌ **Manual:** You must type URL yourself to test. | ✅ **One-Click:** The address of every rule is a link that opens it. |
| **Search & Find** | ⚠️ **Basic:** Simple text filter. | ✅ **Smart:** Filters while you type, by name, host, port or access profile. |
| **Backup/Restore** | ❌ **Full System Only:** Can only backup *all* DSM settings. | ✅ **Granular:** Export *just* your proxy rules to JSON. Restore anywhere. |
| **Workflow Speed** | ❌ **Slow:** Create New -> Type all 6 fields manually. | ✅ **Fast:** "Duplicate" button to clone an existing rule. |
| **Bulk Actions** | ❌ **One by One:** Delete one at a time. | ✅ **Batch:** Select multiple rules -> delete them, or turn them on or off. |
| **User Safety** | ⚠️ **High Risk:** Requires full Admin access to the entire NAS. | ✅ **Scoped:** Give a user access *only* to this app, keeping your NAS settings safe. |
| **Validation** | ⚠️ **Post-Submit:** Tells you it failed *after* you save. | ✅ **Pre-Flight:** Checks for port conflicts *before* you submit. |

## Screenshots

**Edit a rule** beside the list:

![Editing a rule beside the list](docs/assets/screenshots/edit-rule.png)

**Rules as cards**, if you prefer them to the list:

![Rules as cards](docs/assets/screenshots/cards.png)

**On a phone:**

<img src="docs/assets/screenshots/phone.png" alt="The list of rules on a phone" width="300">

## Pro Features

### 🚀 One-Click Cloning
Stop re-typing IP addresses and headers for every service in your stack. Just click **Duplicate** on an existing rule, tweak the subdomain/port, and save. Perfect for setting up *Arrs*, container stacks, or microservices.

### 🧠 Smart Import/Export
Migrating to a new NAS? Export your rules to a clean JSON file. The **Smart Import** feature is additive—it checks for conflicts and only adds new rules, preserving your existing configuration.

### ⌨️ Power User Keybinds
Manage your proxies without lifting your hands from the keyboard:
- `Ctrl + K` / `Cmd + K`: Focus search bar
- `N`: Create new rule
- `Esc`: Close the window on top

### ⏸️ Turn Rules Off
DSM can only delete a rule. The power button on a rule turns it off instead: visitors are refused until you turn it on again. The rule keeps its settings and its certificate. (While a rule is off, DSM may be unable to renew a Let's Encrypt certificate for its name, because the check comes from outside.) To do this, the app creates an access control profile named "SynoReverseProxy Off" on your NAS, which refuses every address, and remembers the profile the rule had before in `data/disabled_rules.json`.

### ⏳ Saves in the Background
DSM can take a while to save a change: it redoes the certificate files of every active rule each time, about 2 seconds a rule on one NAS. So your changes go into a line on the server, and DSM gets one at a time. You can keep working, change or cancel what still waits, or close the page. Each rule says whether it waits, is being saved, is saved or failed, and a failed change can be tried again. The times shown are estimates from your last saves. The line is kept in `data/changes.json` and goes on after a restart.

![One rule is being turned off and another one waits](docs/assets/screenshots/saves.png)

## Quick Start

### Prerequisites

- Synology NAS with DSM 6.0 or higher
- Docker installed (via Portainer or Synology Container Manager)
- Network access to your NAS

### Deployment

#### Option 1: Portainer (Recommended for Beginners)

This guide walks you through the complete setup process step-by-step.

**Step 1: Create Folders on Your NAS**

1. Open **File Station** on your Synology NAS
2. Navigate to `docker` folder in your main volume (usually `/volume1/docker/`)
   - If it doesn't exist, create it: Right-click → **Create Folder** → Name it `docker`
3. Inside `docker`, create a new folder: `SynoReverseProxy`
4. Inside `SynoReverseProxy`, create three folders:
   - `config`
   - `data`
   - `logs`

Your folder structure should look like:
```
/volume1/docker/SynoReverseProxy/
├── config/
├── data/
└── logs/
```

**Note:** If your main volume is not `volume1`, adjust the path accordingly (e.g., `/volume2/docker/`).

**Step 2: Find Your User ID (PUID/PGID)**

1. Open **Control Panel** → **Terminal & SNMP**
2. Enable **SSH service**
3. Connect via SSH (use Terminal on Mac/Linux, or PuTTY on Windows):
   ```bash
   ssh your_username@your-nas-ip
   ```
4. Run this command:
   ```bash
   id
   ```
5. Note down your `uid` and `gid` numbers (example: `uid=1026 gid=100`)

**Step 3: Install Portainer (if not already installed)**

1. Open **Container Manager** on your Synology
2. Go to **Registry** → Search for `portainer`
3. Download `portainer/portainer-ce`
4. Go to **Container** → **Create**
5. Use these settings:
   - Container Name: `portainer`
   - Port: `9000:9000`
   - Volume: `/var/run/docker.sock:/var/run/docker.sock`
6. Click **Apply** and start the container
7. Access Portainer at `http://your-nas-ip:9000`

**Step 4: Deploy the Application in Portainer**

1. Open Portainer at `http://your-nas-ip:9000`
2. Click **Stacks** → **Add stack**
3. Name it: `syno-reverse-proxy`
4. Paste this docker compose configuration:

```yaml
services:
  backend:
    image: ghcr.io/devwareh/syno-reverse-proxy-backend:latest
    container_name: syno-reverse-proxy-backend
    volumes:
      - /volume1/docker/SynoReverseProxy/data:/app/data
      - /volume1/docker/SynoReverseProxy/logs:/app/logs
      - /volume1/docker/SynoReverseProxy/config:/app/config
    environment:
      # Required: Your Synology NAS details
      - SYNOLOGY_NAS_URL=http://192.168.1.100:5000
      - SYNOLOGY_USERNAME=your_dsm_username
      - SYNOLOGY_PASSWORD=your_dsm_password
      
      # Recommended: Set your user/group ID (from Step 2)
      - PUID=1026
      - PGID=100
      
      # Backend port inside the Docker network
      - BACKEND_PORT=18888

      # Lets the app count failed logins per visitor (Docker's own address range)
      - FORWARDED_ALLOW_IPS=127.0.0.1,172.16.0.0/12
    restart: unless-stopped
    networks:
      - syno-network

  frontend:
    image: ghcr.io/devwareh/syno-reverse-proxy-frontend:latest
    container_name: syno-reverse-proxy-frontend
    ports:
      - "8889:8889"
    environment:
      - NGINX_PORT=8889
      - BACKEND_PORT=18888
    depends_on:
      - backend
    restart: unless-stopped
    networks:
      - syno-network

networks:
  syno-network:
    driver: bridge
```

5. **Important:** Update these values in the configuration:
   - `SYNOLOGY_NAS_URL`: Your NAS IP and port (usually `:5000` or `:5001` for HTTPS)
   - `SYNOLOGY_USERNAME`: Your DSM admin username
   - `SYNOLOGY_PASSWORD`: Your DSM password. Write a `$` in it as `$$`, because Compose gives a single `$` a meaning
   - `PUID`: Your user ID from Step 2
   - `PGID`: Your group ID from Step 2
   - **Volume paths**: If your docker folder is not at `/volume1/docker/`, update all three volume paths

6. Click **Deploy the stack**

**Step 5: Access the Web Interface**

1. Wait 30 seconds for containers to start
2. Open your browser and go to: `http://your-nas-ip:8889`
3. On the first visit you'll see **Create your admin account**
4. Choose a username and password
5. Click **Create account**
6. Log in with them

**Step 6: Verify Everything Works**

1. After logging in, you should see the list of your rules
2. Try creating a reverse proxy rule to test
3. Check File Station - you should see files in `/docker/SynoReverseProxy/config/`
4. If files are owned by your user (not root), PUID/PGID is working correctly! ✅

**Troubleshooting:**

- **Can't access the UI?** 
  - Check if containers are running in Portainer
  - Verify port 8889 is not blocked by firewall
  
- **Setup wizard keeps appearing?**
  - Check if PUID/PGID is set correctly
  - Verify folder permissions in File Station
  
- **Files owned by root?**
  - You forgot to set PUID/PGID in Step 4
  - Update the stack environment variables and redeploy



#### Option 2: Synology Container Manager

1. Download `docker-compose.yml` from this repository
2. Open **Container Manager** → **Project** → **Create**
3. Upload the `docker-compose.yml` file
4. Set environment variables in the UI
5. Click **Deploy**
6. Access the web UI at `http://your-nas-ip:8889`
   - You will be prompted to create your admin account on first login


#### Option 3: Command Line

```bash
# Clone the repository
git clone https://github.com/devwareh/SynoReverseProxy.git
cd SynoReverseProxy

# Fill in the address and login of your NAS
cp config/.env.example .env
nano .env

# Start the application
docker compose up -d

# View logs
docker compose logs -f
```

## First-Time Setup

When you open the web UI for the first time:

1. **Create Admin Account**: Set your username and password for the web interface
2. **Synology Authentication**: The app will authenticate with your NAS using the credentials from environment variables
3. **OTP (if enabled)**: If you have 2FA enabled on your NAS, you'll be prompted for an OTP code once

After setup, you can log in with your admin credentials.

## Configuration

### Required Environment Variables

| Variable | Description | Example |
|----------|-------------|---------|
| `SYNOLOGY_NAS_URL` | Your NAS URL with protocol and port | `http://192.168.1.100:5000` |
| `SYNOLOGY_USERNAME` | DSM username with admin privileges | `admin` |
| `SYNOLOGY_PASSWORD` | DSM password | `your_password` |

### Optional Environment Variables

<!-- AUTO-GENERATED from config/.env.example -->
**Synology NAS**

| Variable | Default | Description |
|----------|---------|-------------|
| `SYNOLOGY_OTP_CODE` | - | OTP code for first login (the web UI asks for it, so this is rarely needed) |
| `SYNOLOGY_DEVICE_NAME` | `SynoReverseProxy` | Name under which DSM lists this app as a trusted device |
| `SYNOLOGY_SESSION_EXPIRY_SECS` | `518400` | NAS session lifetime in seconds (6 days) |
| `SYNOLOGY_SSL_VERIFY` | `false` | Verify NAS SSL certificate — set `true` if using a trusted/Let's Encrypt cert |

**Web UI Authentication**

| Variable | Default | Description |
|----------|---------|-------------|
| `APP_USERNAME` | - | Pre-set web UI username. The first-run wizard then only asks for the password |
| `APP_PASSWORD` | - | Pre-set web UI password (skips first-run wizard). Changing it here also changes the login |
| `APP_DISABLE_AUTH` | `false` | No web login at all. Only use this when something else keeps strangers out |
| `APP_SESSION_EXPIRY_SECS` | `3600` | Web session lifetime in seconds (1 hour) |
| `APP_REMEMBER_ME_EXPIRY_SECS` | `2592000` | "Remember me" session lifetime in seconds (30 days) |

**Security**

| Variable | Default | Description |
|----------|---------|-------------|
| `APP_USE_HTTPS` | `false` | Set `true` when you open the web UI with `https://`. Logging in with `http://` doesn't work then |
| `APP_RATE_LIMIT_ENABLED` | `true` | Enable login rate limiting |
| `APP_RATE_LIMIT_MAX_ATTEMPTS` | `5` | Max failed login attempts before lockout |
| `APP_RATE_LIMIT_WINDOW` | `300` | Rate-limit window in seconds (5 minutes) |
| `CORS_ORIGINS` | - | Other websites that may use the API with your login (comma-separated URLs). With `APP_DISABLE_AUTH`, also the address of this app if it has a public name |
| `ENVIRONMENT` | `production` | `development` lets development servers on private addresses use the API |
| `FORWARDED_ALLOW_IPS` | Docker's addresses | Who may tell the backend the visitor's address. Never use `*` |
| `LOG_LEVEL` | `INFO` | `DEBUG`, `INFO`, `WARNING` or `ERROR` |

**Ports & Docker**

| Variable | Default | Description |
|----------|---------|-------------|
| `BACKEND_PORT` | `18888` | Port of the backend inside the Docker network |
| `FRONTEND_PORT` | `8889` | Frontend web UI port |
| `PUID` | - | Host user ID for file ownership inside the container |
| `PGID` | - | Host group ID for file ownership inside the container |
<!-- END AUTO-GENERATED -->

### Port Configuration

To change the port of the web UI, set it in `.env` before deploying:

```bash
FRONTEND_PORT=3000
```

Or in Portainer, add these to the environment variables section.

### File Ownership (PUID/PGID)

By default, the container runs as root. For better security and easier file management, you can run the container as your user:

1. **Find your user and group IDs:**
   ```bash
   id
   # Output: uid=1000(username) gid=1000(groupname) ...
   ```

2. **Set PUID and PGID in your `.env` file:**
   ```bash
   PUID=1000
   PGID=1000
   ```

3. **Restart the container**

**Benefits:**
- Files in `config/`, `data/`, and `logs/` owned by your user (not root)
- Easier to backup, edit, and manage files
- Better security (container doesn't run as root)
- Works with rootless Docker setups

**Synology Users:**
If you create the folders (`config/`, `data/`, `logs/`) in File Station before deploying, **setting PUID/PGID is highly recommended**. This ensures files created by the container match your folder ownership, allowing you to easily manage them in File Station without permission issues.

**Note:** If you don't set PUID/PGID, the container runs as root (works fine, but files will be owned by root).


## Authentication

### Web UI Authentication

The web UI requires a username and password. You can:

1. **Set via environment variables** (recommended for automation):
   ```yaml
   environment:
     - APP_USERNAME=admin
     - APP_PASSWORD=your_secure_password
   ```

2. **Use the setup wizard** (default behavior):
   - Leave `APP_USERNAME` and `APP_PASSWORD` unset
   - Access the web UI
   - Complete the setup form to create your admin account


### Synology NAS Authentication

The app authenticates with your NAS using:
- Username and password (always required)
- Device token (generated after first login, eliminates OTP requirement)

**First Login with 2FA:**

If you have 2FA enabled on your NAS:

1. Access the web UI and log in with your admin credentials
2. The app asks for the OTP code of your NAS account. Enter it and confirm

After this, the device token is saved and OTP won't be required again.

## API Documentation

Interactive API documentation is available at the address of the web UI:
- Swagger UI: `http://your-nas-ip:8889/docs`
- ReDoc: `http://your-nas-ip:8889/redoc`

The API has the same address, for example `http://your-nas-ip:8889/rules`. Every path except the login needs the session cookie that `POST /auth/login` sets.

Saving can take longer than a script wants to wait. `POST /changes` puts a change in the line and answers at once; `GET /changes` says how it is going. The other paths, such as `POST /rules`, wait for their turn and then answer with the result, for up to 5 minutes through the web UI's address.

## Backup & Restore

You can back up your reverse proxy rules to a JSON file and restore them later.

### Export (Backup)
1. Click **Export** at the top of the page. On a phone, it is in the menu under your username
2. A JSON file containing all your rules will be downloaded

The file refers to access control profiles by their ID, but doesn't contain the profiles.

### Import (Restore)
1. Click **Import** at the top of the page. On a phone, it is in the menu under your username
2. Choose the JSON file

**Note:** The import process is **additive**. It will create new rules but will **skip** any rules that conflict with existing ones (same hostname and port). It acts as a "merge" operation and will not delete or overwrite your existing rules. A rule whose access control profile doesn't exist on this NAS is refused, so that a restricted rule never becomes open to everyone. A rule with a timeout of 0 is refused too.

## Troubleshooting

### Cannot access web UI

- Check that containers are running: `docker compose ps`
- Verify ports are not in use: `netstat -tuln | grep 8889`
- Check logs: `docker compose logs frontend`

### Authentication errors

- Verify `SYNOLOGY_NAS_URL` is correct and accessible
- Check DSM credentials are valid
- The web UI says what the NAS answered. For more, run `docker compose logs backend`
- "Blocked this app's IP address": remove the address in DSM under Control Panel > Security > Protection, then correct the username and password

### "Setup required" page won't go away

- Ensure `APP_PASSWORD` is set if you want to skip setup. `APP_USERNAME` is `admin` unless you set it
- Or complete the setup form to create your admin account
- Check backend logs: `docker compose logs backend`

### Password recovery

If you forget your web UI password, set a new one with `APP_PASSWORD` and restart the app. The login changes whenever that value changes.

Without `APP_PASSWORD`, delete the saved login. The app then shows the setup page again:

**For Docker deployments:**

```bash
# Option 1: Delete the file from host (recommended)
rm config/.web_auth.json

# Then restart the backend container
docker compose restart backend

# Option 2: Delete from inside the container
docker compose exec backend rm /app/config/.web_auth.json
docker compose restart backend
```

**For local development:**

```bash
# Use the reset script
./scripts/reset_password.sh

# Or manually delete the file
rm backend/config/.web_auth.json   # local dev layout (after start.sh has run at least once)
rm config/.web_auth.json           # Docker / fresh clone before start.sh has ever run

# Then restart the server
```

> **Fresh clone note:** The reset scripts auto-detect the environment by checking whether the
> `backend/config/` directory exists (created by `start.sh` on first run). On a fresh clone
> where `start.sh` has never been executed that directory does not exist yet, so the scripts
> will default to the Docker layout (`config/`). If you are working in local dev mode and
> `start.sh` has not been run yet, set the environment variable explicitly:
>
> ```bash
> SYNO_ENV=dev ./scripts/reset_password.sh
> SYNO_ENV=dev ./scripts/reset_session.sh
> ```
>
> Valid values: `dev` (local uvicorn layout under `backend/`) · `docker` (root layout)

After removing the file, access the web UI and you'll see the setup wizard again where you can create a new password. Everyone who was logged in has to log in again.

**Troubleshooting:**

If the setup wizard doesn't appear after resetting:

1. **Clear browser cache and cookies**
   - Hard refresh: `Ctrl+Shift+R` (Windows/Linux) or `Cmd+Shift+R` (Mac)
   - Or open in incognito/private mode

2. **Check backend logs**
   ```bash
   # For Docker
   docker compose logs backend | tail -50
   
   # For local development
   tail -50 logs/backend.log
   ```

3. **Verify file was deleted**
   ```bash
   # Should return "No such file"
   ls -la config/.web_auth.json
   ```

4. **Check file permissions** (if running as non-root)
   ```bash
   # Ensure you have write access to config directory
   ls -ld config/
   ```

5. **Restart the backend completely**
   ```bash
   # For Docker
   docker compose restart backend
   
   # For local development
   # Stop the server (Ctrl+C) and run ./scripts/start.sh again
   ```


## Updating

> **From 1.6.2 or older:** port 18888 isn't published any more, and a few other things changed. See [Upgrading](docs/UPGRADING.md).

```bash
# Pull latest images
docker compose pull

# Recreate containers
docker compose up -d

# Remove old images
docker image prune -f
```

## Development

For local development without Docker:

### Backend

```bash
cd backend
pip install -r requirements.txt
ENVIRONMENT=development uvicorn app.main:app --reload --port 18888
```

### Frontend

```bash
cd frontend
npm install
npm start
```

The web UI opens on port 3000 and expects the backend on port 18888.

See [CONTRIBUTING.md](CONTRIBUTING.md) for detailed development guidelines.

## Security

- Web UI credentials are hashed with bcrypt
- Synology sessions are encrypted and stored locally, readable only by the app's user
- HTTPS support via reverse proxy (nginx recommended)
- Rate limiting on login attempts
- CSRF protection with SynoToken

For security issues, see [docs/SECURITY.md](docs/SECURITY.md).

## License

MIT License - see [LICENSE](LICENSE) for details.

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting pull requests.

For maintainers, see the [Release Process](CONTRIBUTING.md#release-process) section for instructions on creating new releases.

## Support

If you find this project helpful, please consider:

- ⭐ **Star this repository** to show your support
- ❤️ **[Sponsor on GitHub](https://github.com/sponsors/Coder-Pranav)** to help maintain and improve this project
- 🐛 **Report issues** on [GitHub Issues](https://github.com/devwareh/SynoReverseProxy/issues)
- 💬 **Join discussions** on [GitHub Discussions](https://github.com/devwareh/SynoReverseProxy/discussions)
- 📖 **Read the docs** in [docs/](docs/)

Your support helps keep this project alive and growing! 🚀
