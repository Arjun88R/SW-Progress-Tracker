# Hosted tracker deployment and maintenance

This is the portable deployment reference. For a particular installation, keep the real hostname, host paths, tunnel ID, Access application ID, allowlist, and operations contact in a private runbook. Never commit credentials or real user profiles. See hosted/README.md for initial setup.

## Architecture

The original standalone app lives at repository root. The hosted edition lives in hosted/ and is an optional Node.js 22 service, built with Docker. It renders the original interactive SVG architecture diagram, reads project JSON from GitHub, and writes using the signed-in user's GitHub permissions. One service hosts multiple users and multiple repositories. There is no database.

- hosted/server.mjs: HTTP routing, Cloudflare JWT verification, OAuth, repository listing, per-user profiles, GitHub API.
- hosted/web/home.html and home.js: project workspace, connection panel, account/organization access, repository picker.
- hosted/web/index.html, app.js, styles.css and lib/: original diagram UI and validation/progress logic.
- hosted/Dockerfile and compose.yaml: Node 22 slim image, UID/GID 1000, read-only root filesystem, /tmp tmpfs, all Linux capabilities dropped, no-new-privileges.
- hosted/.env.example: safe configuration template. Copy to .env, mode 0600.
- hosted/tests/refresh.mjs and repositories.mjs: mocked integration and repository listing tests.
- skills/rg-project-tracker/: data maintenance skill, bundled reference validator, schema, progress and checker.

## Deployment configuration

Choose an HTTPS hostname, a dedicated Cloudflare Access application with explicit user allowlist, and a Cloudflare tunnel route to host loopback port 14920. Use the actual team issuer and unique audience of that application; never reuse another application's audience. Set app and applicable policy session duration according to your organization's security requirements. Do not modify unrelated routes or account-wide policies.

The default Compose setup publishes the container port on 127.0.0.1:14920 only. The container binds to 0.0.0.0 so the local Docker mapping works. For Linux host networking remove ports, set network_mode: host and TRACKER_BIND=127.0.0.1. Do not expose the service directly on a public port. Health is intentionally public at the origin; protected content is not.

Configuration keys:
- CF_ACCESS_ISSUER: HTTPS Cloudflare team issuer.
- CF_ACCESS_AUD: dedicated application audience.
- PUBLIC_URL: exact HTTPS public origin without trailing slash.
- GITHUB_APP_SLUG: slug of your own GitHub App (used to initiate installation approval).
- GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET: your own GitHub App OAuth credentials. Both required for OAuth; PAT-only mode is possible.
- TRACKER_DATA_DIR and TRACKER_KEY_FILE: optional host paths for bind mounts, default data/ and secrets/profile-key.
- TRACKER_BIND: internal bind address set by Compose.

Use your own GitHub App registration: Homepage PUBLIC_URL, callback PUBLIC_URL/oauth/callback, Contents read/write and Metadata read, expiring user tokens enabled. Webhooks and private signing key are not required by this user-token flow. Users authorize their account and approve installation of the app on selected repositories; a single account grant supports multiple personal/organization installations. GitHub's approval cannot be bypassed.

## Storage and authentication

Profiles in /data on the container are stored in a private bind mount (directory 0700, files 0600). The profile key is a 32-byte AES-256 key encoded as 64 hex characters, mounted read-only at /run/secrets/profile-key. Provision once with a secure random source. Keep protected backups of key and data together; never regenerate a live key casually. Losing the key makes saved tokens unreadable.

JWT verification checks RS256 signature using issuer JWKS, issuer, audience, expiry and subject/email. Profile identifier is SHA-256(issuer + "|" + subject), never a browser-provided user ID. Only /health is unauthenticated. Mutating routes enforce exact origin and request header (JSON PUT exception). Access and refresh tokens are AES-256-GCM encrypted at rest and never sent to the browser. Profile updates use atomic rename and an in-process per-user lock. Do not scale replicas without appropriate distributed locking. Disconnect clears token fields, preserves the personal project list, and does not revoke the remote GitHub grant or uninstall the app. Only reset the requesting user's profile.

OAuth start generates a ten-minute state bound to the signed-in profile. Callback consumes state and exchanges the authorization code. Restart loses pending states, so retry the login. Expiring user access tokens normally last eight hours and refresh tokens approximately six months; actual returned expiry is authoritative. The server renews on demand within two minutes of expiry, serializes concurrent refresh, stores rotated tokens atomically, and backs off for 60 seconds on transient failure while retaining still-valid tokens. Expired/revoked refresh requires reconnect. Legacy connections made before refresh support need one reconnect; PATs do not auto-renew. Long inactivity, policy changes, revoked access or an interrupted rotation can still require reauthorization.

## GitHub listing and data

OAuth list: GET /user/installations then /user/installations/{id}/repositories. PAT list: GET /user/repos. Pagination uses 100 per page, bounded to 40 requests; results are deduplicated. Only authorized repositories and nonsecret metadata returned. Installation management links open GitHub's approval/configuration screen; UI refreshes after returning, or via Refresh. Filter by owner or repo name. A connected account may have zero accessible repositories until app installation and repo selection are approved.

Canonical data path: docs/progress-dashboard/tracker.json. Default branch first, then dashboard/progress-tracker; explicit branch/path override. Existing JSON must be valid. Add Project saves a personal link, not a new repository file. Remove Project only removes the personal link. Use GitHub file SHA for optimistic concurrency; if another writer changed the file, reconcile before saving. Data changes do not require Docker restart. Viewer polls roughly every ten seconds.

## HTTP routes

- GET /health: safe booleans ok/accessConfigured/githubAppConfigured. Configuration presence is not proof of valid OAuth credentials.
- GET /: workspace; /home.js, /styles.css: protected assets.
- GET /oauth/start and /oauth/callback: GitHub App user authorization.
- GET /api/profile: account, project list, nonsecret OAuth/renewal and installation URL metadata.
- POST /api/token: PAT connect; DELETE: disconnect.
- GET /api/repositories: accessible repository metadata and installations.
- POST /api/projects: add existing tracker by repo/optional branch/path; DELETE /api/projects/{id}: remove link.
- GET /p/{id}/: diagram. GET /p/{id}/api/tracker: JSON + revision; GET /p/{id}/api/revision: file SHA; POST /p/{id}/api/validate: validates proposed data; PUT /p/{id}/api/tracker: validates, checks baseRevision and commits.
- File limit 2 MB, request body limit 3 MB; GitHub Contents API may impose tighter limits for larger files.

All project operations are restricted to the signed-in user's list and GitHub access. Do not use dashboard-stored user credentials to perform agent GitHub operations.

## Safe release and rollback

Record current health, exact source commit, image ID, affected files and rollback plan. Check for concurrent maintainers. Back up affected source files (not .env) and protect existing data. Preserve original diagram assets unless changes are intentional. From root:
```sh
npm test
node --check hosted/server.mjs
node --input-type=module --check < hosted/web/home.js
node hosted/tests/refresh.mjs
node hosted/tests/repositories.mjs
node skills/rg-project-tracker/scripts/check-tracker.mjs examples/tracker.json
cd hosted
docker compose ps
docker image tag rg-project-tracker:local rg-project-tracker:pre-maintenance
docker compose build
docker compose up -d --force-recreate dashboard
curl -fsS http://127.0.0.1:14920/health
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:14920/api/profile
docker compose ps
```
Check after startup: health 200, protected unauthenticated origin 401, external HTTPS redirects to Access login; wait for health status. Use bounded retries. Review sanitized logs. Then test authenticated user: connect, install personal and org access, filter, add tracker, open diagram, safe edit against authorized test fixture, conflict handling and renewal. Mock tests are not proof of live authorization.

If release fails restore prior source revision and image tag, then docker compose up -d --no-build --force-recreate dashboard. Preserve mounted data and key. Do not delete volumes or reset user profiles to fix code; if format changes require migration, review it first. No Docker system prune, force-push or changes to other containers. Keep .env, secrets, data, backups, private logs and project trackers out of the application source repository.

## Troubleshooting

- Public DNS/tunnel not reachable: verify DNS on deployment host, correct tunnel route and Access application. 302 to Access login normal; 401 at origin intentional.
- Health false: check configuration presence without dumping environment or credentials; match callback and public URL; recreate only service if config changed.
- GitHub 401: reconnect if revoked/expired; use approved credential entry/rotation if secret wrong. 403: installation permissions or org policies. 404: exact repo/branch/path/permission; private repos can be masked as 404. Public app metadata can be queried with GET /apps/{slug}. Do not repeat identical failed calls.
- Empty picker: install/select repos on personal or org account, refresh on return, reconnect if old grant needs updating. Check owner filter and repo access. A repo without canonical tracker data cannot be added automatically.
- Save conflict: reload and reconcile, then retry with fresh revision. Preserve other edits.
- Stale UI: refresh browser, check selected branch/path and unsaved edits. Data changes do not require restart.

Never print .env, encryption key, access/refresh tokens, passwords or credential-bearing logs. Never weaken authentication for debugging. Maintenance handoff: report affected files, prior/new version, checks, rollback and outstanding live validation.
