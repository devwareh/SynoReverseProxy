# Synology Reverse Proxy Manager

[![CI](https://github.com/devwareh/SynoReverseProxy/actions/workflows/ci.yml/badge.svg)](https://github.com/devwareh/SynoReverseProxy/actions/workflows/ci.yml)
[![Docker](https://github.com/devwareh/SynoReverseProxy/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/devwareh/SynoReverseProxy/actions/workflows/docker-publish.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Sponsor](https://img.shields.io/badge/Sponsor-❤️-ff69b4?logo=github-sponsors)](https://github.com/sponsors/Coder-Pranav)

See and change the reverse proxy rules of your Synology NAS in a small, fast web page, without opening DSM. It runs on the NAS in two Docker containers.

![The list of rules](docs/assets/screenshots/dashboard.png)

A **reverse proxy rule** sends visitors of one address, such as `photos.example.com`, to a service on your network, such as `192.168.1.22:2342`. DSM does the work itself. This app only changes DSM's own rules, so they stay in DSM if you remove the app.

## What it can do

- Add, edit, duplicate and delete rules, one at a time or several at once
- Turn a rule off and on again without deleting it, which DSM can't do
- Show the rules as a list or as cards, and search by name, host, port or access profile
- Check for an address that is already taken before you save
- Limit a rule to certain IP addresses with an access profile
- Save all rules to a file and load them again, also on another NAS
- Save in the background, so you can keep working while DSM is busy
- Work on phones and desktops, in light or dark like your device

| | |
| --- | --- |
| **Edit a rule** beside the list | ![Editing a rule beside the list](docs/assets/screenshots/edit-rule.png) |
| **Cards** instead of the list | ![Rules as cards](docs/assets/screenshots/cards.png) |
| **Saving** in the background | ![One rule is being turned off and another one waits](docs/assets/screenshots/saves.png) |
| **On a phone** | <img src="docs/assets/screenshots/phone.png" alt="The list of rules on a phone" width="260"> |

## Install

You need:

- a Synology NAS with DSM 6.0 or higher
- Docker on it: Container Manager, or Portainer
- a DSM account that is an administrator, because DSM lets nobody else change these rules

Then choose **one** of the three ways below.

### With Portainer

1. In **File Station**, create the folder `docker/SynoReverseProxy`, and in it the folders `config`, `data` and `logs`.
2. Find your user ID: turn on SSH in DSM under **Control Panel > Terminal & SNMP**, connect with `ssh your_username@your-nas-ip`, and run `id`. Note the numbers after `uid=` and `gid=`.
3. In Portainer, open **Stacks > Add stack**, name it `syno-reverse-proxy`, and paste this:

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

4. Change these values in it:
   - `SYNOLOGY_NAS_URL`: the address of your NAS with its port, usually `:5000`, or `:5001` with `https://`
   - `SYNOLOGY_USERNAME` and `SYNOLOGY_PASSWORD`: your DSM login. Write a `$` in the password as `$$`
   - `PUID` and `PGID`: the numbers from step 2
   - `/volume1`: if your `docker` folder is on another volume, in all three places
5. Click **Deploy the stack**, and go on with [First start](#first-start).

No Portainer yet? See [Installing Portainer](docs/DOCKER.md#installing-portainer).

### With Container Manager

1. Download [`docker-compose.yml`](docker-compose.yml).
2. In Container Manager, open **Project > Create** and upload the file.
3. Fill in `SYNOLOGY_NAS_URL`, `SYNOLOGY_USERNAME` and `SYNOLOGY_PASSWORD`.
4. Start the project, and go on with [First start](#first-start).

### With the command line

```bash
git clone https://github.com/devwareh/SynoReverseProxy.git
cd SynoReverseProxy
cp config/.env.example .env
nano .env                  # Fill in the address and login of your NAS
docker compose up -d
```

### First start

1. Wait about 30 seconds, then open `http://your-nas-ip:8889`.
2. Choose a username and password for this app, and click **Create account**. Do this right away: whoever opens the page first chooses the login.
3. Log in with them.
4. If your DSM account uses 2FA, enter its code. This is needed only once.

You should now see your rules.

## Settings

With `docker-compose.yml`, set these in a file `.env` beside it. In Portainer, add them under `environment` of the backend, as the ones that are already there. Then run `docker compose up -d`, or update the stack.

| Setting | Default | What it does |
| --- | --- | --- |
| `SYNOLOGY_NAS_URL` | needed | Address of your NAS, for example `http://192.168.1.100:5000` |
| `SYNOLOGY_USERNAME` | needed | DSM administrator |
| `SYNOLOGY_PASSWORD` | needed | Password of that account |
| `FRONTEND_PORT` | `8889` | Port of the web page, if you use `docker-compose.yml` |
| `APP_USERNAME`, `APP_PASSWORD` | not set | Login of this app, instead of choosing it at the first start. Changing `APP_PASSWORD` changes the login |
| `APP_USE_HTTPS` | `false` | Set `true` when you open the page with `https://`. Logging in with `http://` doesn't work then |
| `PUID`, `PGID` | root | Who owns the files of the app. Use the numbers from `id` |

All other settings: [Environment variables](docs/DOCKER.md#environment-variables).

## Good to know

**Turning a rule off.** Visitors are refused until you turn it on again. The app does this with an access profile named "SynoReverseProxy Off", so don't delete that one in DSM. While a rule is off, DSM may be unable to renew a Let's Encrypt certificate for its name.

**Saving.** DSM can take a while to save, about 2 seconds a rule on one NAS. Your changes wait on the server and are made one after another. You can go on, cancel what still waits, or close the page. If the app was stopped and a change has waited for more than a day, it isn't made by itself. Choose **Try again** or dismiss it.

**Export and import.** Both buttons are at the top. On a phone, they are in the menu under your username. An import only adds rules:
- A rule whose address and port are already in use is skipped.
- A rule is refused if its access profile doesn't exist on this NAS, so that it never becomes open to everyone. The file doesn't contain the profiles.
- A rule with a timeout of 0 is refused.

**Shortcuts.** `Ctrl+K` or `Cmd+K` searches, `N` adds a rule, `Esc` closes the window on top.

**Files.** `config`, `data` and `logs` hold everything the app stores. Keep a copy of `config` and `data`, and keep them private: `data` holds the saved NAS session and its key.

## Update

```bash
docker compose pull
docker compose up -d
```

Coming from 1.6.2 or older, or going back to it? Read [Upgrading](docs/UPGRADING.md) first.

## When something doesn't work

| Problem | What to do |
| --- | --- |
| The page doesn't open | Run `docker compose ps`. Both containers have to run. Check that port 8889 is free and not blocked by the firewall |
| The NAS refuses the login | Check the address, username and password. The page shows what the NAS answered |
| "Blocked this app's IP address" | Remove the address in DSM under **Control Panel > Security > Protection**, then correct the login |
| "Create your admin account" comes back every time | The app can't write to `config`. Check `PUID`, `PGID` and the owner of the folder |
| Files belong to root | Set `PUID` and `PGID`, then run `docker compose up -d` |

The logs say more: `docker compose logs backend`. More help is in [Docker](docs/DOCKER.md#troubleshooting).

### Password recovery

Set a new `APP_PASSWORD` and run `docker compose up -d`. The login changes whenever that value changes.

Without `APP_PASSWORD`, delete the saved login. The app then lets you choose a new one, and everyone has to log in again:

```bash
rm config/.web_auth.json
docker compose restart backend
```

If you run the app without Docker, use `SYNO_ENV=dev ./scripts/reset_password.sh` and restart it.

## Security

This app can open services of your network to the internet, and it stores the login of a DSM administrator. **Don't make it reachable from the internet without a second barrier**, such as a VPN or an access profile. [Security](docs/SECURITY.md) explains what the app does and what you should do.

## For scripts and AI agents

**Use the API.** It has the address of the web page, `http://your-nas-ip:8889`. The full description is at `/openapi.json`, and for people at `/docs`. Log in first and keep the cookie:

```bash
curl -c cookies.txt -X POST http://your-nas-ip:8889/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username": "admin", "password": "your_web_password"}'

curl -b cookies.txt http://your-nas-ip:8889/rules
```

| Request | What it does |
| --- | --- |
| `GET /rules` | Lists the rules |
| `POST /rules/validate` | Checks a rule without saving it |
| `POST /changes` | Adds a change to the waiting line and answers at once |
| `GET /changes` | Tells how each change is going: `waiting`, `saving`, `checking`, `done` or `failed` |
| `POST /rules`, `PUT /rules/{id}`, `DELETE /rules/{id}` | Make one change and answer when it is saved, for up to 5 minutes |
| `GET /rules/export`, `POST /rules/import` | Save all rules to JSON, and add rules from it |

This adds a rule:

```bash
curl -b cookies.txt -X POST http://your-nas-ip:8889/changes \
  -H "Content-Type: application/json" \
  -d '{"kind": "create", "rule": {"description": "Photos", "frontend_fqdn": "photos.example.com", "backend_fqdn": "192.168.1.22", "backend_port": 2342}}'
```

If an answer says `requires_first_login`, open the web page once to connect the app to the NAS.

The frontend is HTTPS on port 443 and the backend HTTP, unless you say otherwise. Every change is made on the real NAS, so export the rules before you change many.

**Work on the code.**

| Path | What it is |
| --- | --- |
| `backend/app/` | API in Python (FastAPI). `api/routes/` holds the paths, `core/` talks to DSM and runs the waiting line |
| `frontend/src/` | Web page in React |
| `tests/` | Backend tests. `tests/fake_nas.py` stands in for DSM, so no NAS is needed |
| `docs/` | [Docker](docs/DOCKER.md), [Upgrading](docs/UPGRADING.md), [Security](docs/SECURITY.md), [Testing](docs/TESTING.md), [Versions](docs/VERSIONING.md) |

`./scripts/run-branch-tests.sh` runs every test and needs only Docker. [CONTRIBUTING.md](CONTRIBUTING.md) explains the setup, the commit messages and releases.

## Help and support

- Found a bug or have a question? [Issues](https://github.com/devwareh/SynoReverseProxy/issues) and [Discussions](https://github.com/devwareh/SynoReverseProxy/discussions)
- Want to help? Read [CONTRIBUTING.md](CONTRIBUTING.md), star the repository, or [sponsor it](https://github.com/sponsors/Coder-Pranav)

MIT License, see [LICENSE](LICENSE).
