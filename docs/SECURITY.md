# Security

This app can change which services of your network are reachable from outside. It also stores the login of a DSM administrator. Don't make it reachable from the internet without a second barrier, such as a VPN or an access control profile.

## What the app does

**Login**
- Passwords are stored as bcrypt hashes, in a file that only the app's user can read. They need at least 8 characters and at most 72 bytes, the most that bcrypt looks at.
- There is no default login. The first person to open a new installation chooses it, so do that right after installing.
- After 5 failed logins within 5 minutes, a visitor has to wait. This counts per address and username.
- Docker on a NAS can show every visitor with the same address, and behind it a visitor can claim any other. So there is also a limit of 50 failed logins per username and per address. Someone who keeps using that up can keep others from logging in: with that name, or from that address, which can be everyone. Open sessions go on.
- Changing the password ends all sessions, on every device.
- A damaged login file locks the app. It doesn't bring back the setup page.

**Sessions**
- The session cookie is `HttpOnly` and `SameSite=Lax`, and `Secure` with `APP_USE_HTTPS=true`.
- Sessions end after 1 hour, or 30 days with "Remember me". They are stored encrypted in `data/web_sessions.json.enc` and survive a restart.

**The NAS login**
- The app reads it from the environment or `config/.env`. The session and device token of the NAS are stored encrypted in `data/`. The key is in the same folder, so protect the folder.
- Passwords, codes, sessions and tokens are removed from log lines and never appear in an answer of the API.
- The app follows a redirect of the NAS only on the same machine, so it can't be led to send the login elsewhere.
- A refused login isn't repeated, because DSM blocks the address of the app after a few.

**Requests**
- Every path that shows or changes something needs a login, unless you set `APP_DISABLE_AUTH=true`. Then the app only answers to local names, IP addresses and the names in `CORS_ORIGINS`, so that a website can't use your browser to reach it.
- Rules are checked before they reach the NAS. Characters that could change the web server configuration of the NAS are refused.
- An import never creates a restricted rule without its access control profile, and a turned-off rule is never opened by guessing.
- Only the web UI's port is published. Its nginx sends a Content-Security-Policy and the other usual headers.
- Other websites can't use the API with your login, except the ones in `CORS_ORIGINS`.

## What you should do

1. Open the web UI with HTTPS: create a reverse proxy rule for it in DSM and set `APP_USE_HTTPS=true`.
2. Set `SYNOLOGY_SSL_VERIFY=true` if the NAS has a trusted certificate for the name in `SYNOLOGY_NAS_URL`. It is off by default because most NAS come with a self-made one.
3. Use a DSM account of its own for this app, with 2FA. DSM only lets administrators manage the reverse proxy.
4. Set `PUID` and `PGID`, so that the backend doesn't run as root.
5. Keep DSM, Docker and the images up to date.

HTTP Strict Transport Security (HSTS) isn't sent on purpose. Browsers apply it to every port of a name, so it would lock you out of DSM on `http://nas:5000`. Turn it on in the DSM rule for this app if you want it.

## Known limits

- Everyone with the web login can change every rule. There are no roles.
- Failed logins are counted in memory and start again at zero after a restart.
- Only the length of a password is checked.

## Password recovery

Someone with access to the files of the app can reset the web login with `scripts/reset_password.sh` or by deleting `config/.web_auth.json`. Protect that folder.

## Testing

`pytest` covers what is described here. `scripts/security_test.py` checks a running copy from the outside. It fails to log in on purpose, so that login is locked for 5 minutes afterwards:

```bash
python scripts/security_test.py http://localhost:8889 admin your_web_password
```

## Reporting a vulnerability

Please don't open a public issue. Contact the maintainers privately, describe the problem, and allow some time for a fix before you publish it.
