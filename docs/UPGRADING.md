# Upgrading

## From 1.6.2 or older

Your rules, your web login and your NAS connection stay as they are. Things to know:

1. **The backend port (18888) isn't published any more.** The web UI and the API now share one address: `http://your-nas-ip:8889`. A script that uses `:18888` only needs the other port. This changes when you take over the new `docker-compose.yml`; with your own Compose file, remove the `ports` of the backend and add `FORWARDED_ALLOW_IPS` as shown in the [README](../README.md).
   To keep the port open, add a file `docker-compose.override.yml`:

   ```yaml
   services:
     backend:
       ports: ["127.0.0.1:18888:18888"]
   ```

   If you had removed the `#` in front of `build:` in `docker-compose.yml` to build from source: that now has its own file. See [Building from source](DOCKER.md#method-1-docker-compose-recommended).

2. **`ENVIRONMENT` now defaults to `production`.** Web pages at other addresses can't use the API with your login any more. This only matters if you have such a page. List its address in `CORS_ORIGINS`.

3. **`/auth/first-login` needs a web login first.** The web UI already works that way. A script has to call `POST /auth/login` before.

4. **The NAS may ask for a 2FA code once more.** Older versions registered the container's random name as the trusted device. The new version uses the fixed name `SynoReverseProxy`, so this doesn't happen again with later updates.

5. **`APP_PASSWORD` takes effect whenever you change it.** Before, it only counted at the very first start. The first start after the upgrade keeps the login you have now, whatever `APP_PASSWORD` says. A password that you change in the web UI stays valid until you change `APP_PASSWORD`.

6. **No more `admin`/`admin`.** The old Compose file set this login when you chose none. If you still use it, the app keeps working and asks you to change the password. New installations show the setup page.

7. **Blank `APP_USERNAME` or `APP_PASSWORD` never turns the login off.** If you want no login, set `APP_DISABLE_AUTH=true`. If the app then has a public name, such as `proxy.example.com`, add `https://proxy.example.com` to `CORS_ORIGINS`.

8. **A damaged `config/.web_auth.json` locks the app** instead of offering the setup page to whoever opens it first. Delete the file to set up a new login.

9. **`APP_SESSION_SECRET_KEY` is gone.** It never had an effect.

10. **Changes are saved one after another, in the background.** The page doesn't wait for DSM any more. Changes that haven't been saved yet are kept in `data/changes.json`, and the app goes on with them after a restart. Scripts work as before: `POST /rules` and the like still answer when the change is saved. They now also wait for the changes before them, and the web server ends a request after 5 minutes. For many changes, use `POST /changes` or `POST /rules/import?background=true`, and ask `GET /changes` how it is going.
