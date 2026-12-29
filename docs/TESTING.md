# Testing Guide

## Automatic tests

See [CONTRIBUTING.md](../CONTRIBUTING.md#running-tests). They need no NAS and don't touch an installation on the same machine.

`./scripts/run-branch-tests.sh` runs all of them in Docker, builds both images from the source code and checks that the app starts. It needs only Docker, uses port 18889 (`TEST_PORT`), and cleans up afterwards.

## Trying the app with your NAS

1. Fill in the address and login of the NAS:

   ```bash
   cp config/.env.example .env
   nano .env
   ```

2. Build the images from the source code and start them:

   ```bash
   ./scripts/test-docker.sh
   ```

   This is the same as:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
   ```

   `docker compose up -d` alone starts the published images, without your changes.

3. Open http://localhost:8889. The API documentation is at http://localhost:8889/docs.

## What only a real NAS can show

The automatic tests use a stand-in for DSM (`tests/fake_nas.py`). It was built from the calls that are known to work. Before a release, check these with a real NAS, using a rule that nobody needs:

| Check | Expected |
| ----- | -------- |
| First connection with a 2FA account | Asks for a code once |
| `docker compose down`, then `up -d` | The rules load without a new code |
| Create, edit, duplicate and delete a rule | DSM's own page shows the same |
| Edit a rule with an access profile and choose "None" | The profile is gone in DSM |
| Turn the rule off | Visitors are refused; DSM shows the profile "SynoReverseProxy Off" |
| Turn it on again | Visitors get in; the rule has its old profile, and its certificate under Control Panel > Security > Certificate |
| Export, delete the rule, import the file | The rule is back |
| Turn off three rules at once, and keep using the page | One is saved at a time. The list, the search and the form keep working meanwhile |
| Compare the time shown with a clock | After the first save, the estimate is about right |
| Close the page during a save, and open it again | It shows the line as it stands |
| `docker compose restart backend` during a save | The page says that it lost contact, then "Checking", and ends with what DSM really has |
| Edit a rule while another one is saved | The form opens and checks at once, also if DSM answers slowly |
| A wrong `SYNOLOGY_PASSWORD` | The web UI says that the username or password is incorrect. Try this once: DSM blocks the address after a few failed logins |

To see the first connection again, stop the app and delete `data/syno_session.json.enc`.

## When something doesn't work

```bash
docker compose ps
docker compose logs --tail=100 backend
docker compose logs --tail=100 frontend
```

`python scripts/debug_login.py` logs in to the NAS the same way as the app and shows the answer.

## Clean up

```bash
docker compose down
docker compose down --rmi all   # Also removes the images
```
