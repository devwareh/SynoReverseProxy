# Version Management

This project uses a centralized version management system with a single source of truth.

## Version File

The project version is stored in the `VERSION` file at the project root:

```
1.3.0
```

## How It Works

### Backend
- `backend/app/core/version.py` reads from `VERSION` file at runtime
- The Docker image doesn't contain that file. The release workflow passes the version in as `APP_VERSION`
- No manual updates needed

### Frontend
- `frontend/package.json` and `package-lock.json` are updated by `bump-version.sh`
- `frontend/src/utils/version.js` is auto-generated from `VERSION`
- Build process automatically syncs version before building

## Bumping Versions

### Automatic (Recommended)

Use the `bump-version.sh` script:

```bash
# Bump patch version (1.3.0 -> 1.3.1)
./bump-version.sh patch

# Bump minor version (1.3.0 -> 1.4.0)
./bump-version.sh minor

# Bump major version (1.3.0 -> 2.0.0)
./bump-version.sh major

# Set specific version
./bump-version.sh 2.1.0
```

This script will:
1. Update the `VERSION` file
2. Update `frontend/package.json` and `package-lock.json`
3. Regenerate `frontend/src/utils/version.js`
4. Commit, create the tag, and push both after you confirm

It only runs on `main`, without uncommitted changes.

### Manual

If you need to update manually:

1. Edit `VERSION` file
2. Run `cd frontend && npm run sync-version`
3. Run `cd frontend && npm version X.Y.Z --no-git-tag-version`

## Docker Builds

The release workflow reads `VERSION` and passes it to both images as the build argument `APP_VERSION`. An image that you build yourself with `docker-compose.build.yml` shows `dev` as the backend's version, unless you set `APP_VERSION`.

## CI/CD Integration

Run `./bump-version.sh minor` on `main` and confirm the push.

The GitHub Actions workflow will automatically build and publish Docker images with the correct version tag.

## Version Display

- **Backend API**: `/` endpoint returns version info
- **Frontend UI**: Footer displays version from `APP_VERSION`
- **Docker Images**: Tagged with the version of the Git tag, without the `v`
