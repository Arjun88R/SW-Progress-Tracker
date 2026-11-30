# RG Project Tracker — hosted edition

An optional GitHub-backed, multi-user deployment of the original SW Progress Tracker. The root local app remains available and unchanged. Hosted files live in this directory. The original SVG diagram, checkpoint semantics and evidence model are retained. New features: Cloudflare Access identity, per-user GitHub authorization and refresh, personal project lists, searchable repositories across installed personal/org accounts, revision-safe GitHub writes.

## Prerequisites and configuration

Docker Engine with Compose, Node 20+ for source tests, GitHub account, and a Cloudflare Zero Trust account with a tunnel and dedicated Access application. No public or development auth bypass is provided.

1. Choose a public HTTPS hostname, create a dedicated Cloudflare Access application for it, and restrict its policy to intended users. Copy the team issuer and the application's unique AUD. Configure the tunnel to forward the hostname to http://127.0.0.1:14920 on the host. If cloudflared is containerized, configure an appropriate private network or host networking; never publish the origin directly to the Internet.
2. Register your own GitHub App (optional for fine-grained PAT-only use). Set homepage to the chosen hostname, callback to PUBLIC_URL/oauth/callback, Contents read/write and Metadata read; disable webhooks unless needed, enable expiring user tokens. Allow installations on accounts where needed. Record the app slug, client ID and secret. Do not generate a private key for this user OAuth flow.
3. From hosted/, copy .env.example to .env and chmod 600. Supply your own issuer, audience, PUBLIC_URL, app slug, client ID and secret using your secure configuration workflow. No real values are supplied here.
4. Create storage ONCE (Linux example):
   ```sh
   install -d -m 700 data secrets
   test -e secrets/profile-key || (umask 077; openssl rand -hex 32 > secrets/profile-key)
   chmod 600 secrets/profile-key
   # Container uses UID/GID 1000. If your host UID differs:
   sudo chown -R 1000:1000 data secrets
   ```
   Do not regenerate the key while existing profiles depend on it. Keep encrypted profile files and key in protected backups. On Docker Desktop verify bind-mount permissions and tunnel connectivity for your platform.
5. Build and run:
   ```sh
   docker compose build
   docker compose up -d
   curl -fsS http://127.0.0.1:14920/health
   docker compose ps
   ```
   Expect HTTP 200 health, HTTP 401 unauthenticated origin requests, and an Access login redirect from the public HTTPS hostname. Open the protected site, Connect GitHub App, approve the GitHub account, then Connect account or organization and choose repositories on GitHub. Return to the tracker and refresh access if needed. Add Project opens the repository picker. Existing tracker JSON is detected at docs/progress-dashboard/tracker.json on the default branch or dashboard/progress-tracker. Advanced options support explicit branch/path. This app does not create trackers in arbitrary repositories automatically.

The default Compose file uses bridge networking and a loopback-only published port. For a Linux host that already uses host networking, remove ports, set network_mode: host, set TRACKER_BIND to 127.0.0.1 and ensure no port conflict. Use a separate Compose override or local config rather than committing deployment-specific changes.

## Tests

From repository root:
```sh
npm test
node hosted/tests/refresh.mjs
node hosted/tests/repositories.mjs
node skills/rg-project-tracker/scripts/check-tracker.mjs examples/tracker.json
```
These are isolated mocked GitHub/Access tests; real authorization, installation permissions and token renewal require an authorized browser test on the deployed instance. Tests do not need real credentials. The refresh test binds localhost:14921 temporarily; stop any conflicting listener.

## Maintenance and agent skill

See ../skills/rg-project-tracker/SKILL.md and its references, especially server-maintenance.md. Store project data in the project repo, not the tracker application's source repo. Do not commit .env, data, key, credentials or private project content. The app uses GitHub Contents API file SHA for concurrency; the diagram polls for updates. Changes to project JSON do not require rebuilding the server. See the original root README for the standalone local application.
