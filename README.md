# LinkDesk

ISP circuit and complaint manager. Track every broadband / leased line, raise an
ISP complaint in one click (ticket reference + pre-filled email), create the
Gmail draft, and pull the reply trail back into the app by searching Gmail for
the ticket reference.

Stack: Node.js 20 + Express, MySQL 8, Gmail API (OAuth2), generic OIDC SSO,
vanilla JS frontend, Docker Compose.

**Configuration** (first admin, Gmail OAuth, SSO, session secret, public URL)
lives in the **database**, not in `.env`. The only environment variables are
MySQL connection details and `PORT` for the container.

## Quick start (Docker)

1. Install Docker Desktop (or Docker Engine + compose plugin).
2. Start everything:

   ```bash
   docker compose up --build -d
   ```

3. Open http://localhost:3015 — when no users exist, create the **first
   administrator** (one screen only).

4. Sign in and open **Settings** (admin) to configure public URL, Gmail OAuth,
   and company SSO.

Stop with `docker compose down` (data persists in the `db_data` volume).

### HTTPS URLs

| URL | When it works |
| --- | --- |
| `http://<host>:3015` | Always (HTTP listener; use this to fix TLS in Settings) |
| `https://<host>:3443` | After TLS cert saved and compose published `3443` |
| `https://<host>` | After TLS saved with **HTTPS port = 443** in Settings; compose maps **443 → container HTTPS_PORT** (default 3443) |

`https://<host>` alone uses **port 443**. If nothing listens on 443 on the server, the browser shows **connection refused** — run `git pull` and `docker compose up -d` so the stack publishes `443:3443`, or open `:3015` / `:3443` explicitly.

In **Settings → HTTP/HTTPS**, set the HTTPS port field to **443** when users should browse without a port number. Paste certificate **and** matching private key.

## New Linux server (no Docker yet)

On the server (Ubuntu/Debian/RHEL with `sudo`), one script installs Docker,
clones into `/opt/LinkDesk`, and starts the stack:

```bash
# From the repo (after clone), or copy scripts/server-full-setup.sh to the server:
sudo bash scripts/server-full-setup.sh
```

Optional: open the app port in UFW: `sudo UFW_ALLOW_PORT=1 LINKDESK_PORT=3015 bash scripts/server-full-setup.sh`

From your PC, copy the script then run:

```bash
scp scripts/server-full-setup.sh linkdesk-server:/tmp/
ssh linkdesk-server 'sudo bash /tmp/server-full-setup.sh'
```

Open `http://<server-ip>:3015`, create the admin user, then **Settings** (SMTP,
Gmail, public URL).

### Auto-update from GitHub (server)

After `git push` on your PC, the server can pull and rebuild on a schedule:

```bash
cd /opt/LinkDesk
sudo chmod +x scripts/auto-update.sh scripts/install-auto-update-cron.sh
sudo bash scripts/install-auto-update-cron.sh
```

Default: every **6 hours**, `git pull --ff-only` on `main`, then `docker compose up --build -d` only when the commit changes. Logs: `/var/log/linkdesk-auto-update.log`.

One-shot update (same as manual deploy):

```bash
sudo bash scripts/deploy-opt.sh
# or (re-runs as the user who owns /opt/LinkDesk — fixes git “dubious ownership”)
sudo LINKDESK_DIR=/opt/LinkDesk bash scripts/auto-update.sh
```

Cron runs as the **repo owner** (e.g. `lenskart`), not root. That user must be in the `docker` group: `sudo usermod -aG docker lenskart`.

Custom schedule: `LINKDESK_AUTO_UPDATE_CRON='*/15 * * * *' sudo bash scripts/install-auto-update-cron.sh`

If `git pull` / `reset` fails with *Permission denied* on the server (often after `sudo chmod`):

```bash
sudo chown -R lenskart:lenskart /opt/LinkDesk
# or
sudo LINKDESK_DIR=/opt/LinkDesk bash scripts/fix-repo-permissions.sh
sudo LINKDESK_DIR=/opt/LinkDesk bash scripts/server-sync-main.sh
```

## Local development (without Docker)

```bash
npm install
# MySQL must be running; create the database and a user:
#   CREATE DATABASE linkdesk; CREATE USER 'linkdesk'@'%' IDENTIFIED BY 'linkdesk-password';
#   GRANT ALL ON linkdesk.* TO 'linkdesk'@'%';
export DB_HOST=127.0.0.1 DB_USER=linkdesk DB_PASSWORD=linkdesk-password DB_NAME=linkdesk
npm run dev
```

Then complete setup in the browser at http://localhost:3015.

## Roles

- **admin** — manage users, integrations, everything operators can do.
- **operator** — add/edit circuits, raise/resolve complaints, sync Gmail.
- **viewer** — read-only.

SSO users are auto-created as `operator` on first sign-in (change their role in
the Users panel).

## Gmail (drafts + mail trail)

1. In Google Cloud console, create a project and enable the **Gmail API**.
2. Configure the OAuth consent screen (Internal for a Workspace account).
3. Create an **OAuth client ID** (Web application). Use the redirect URI shown
   in setup or **Integrations** (e.g.
   `http://localhost:3015/api/gmail/callback`).
4. Paste **client ID** and **secret** in first-time setup or **Integrations**.
5. **Integrations → Connect Gmail** (admin) and approve consent. The refresh
   token is stored in `app_settings`.

Scopes: `gmail.readonly`, `gmail.compose`. The app does not send mail — it
creates drafts for a person to review and send.

## SSO (OIDC)

Register a confidential OIDC client with redirect URI
`<public-url>/api/auth/oidc/callback`. Enter issuer URL, client ID, secret, and
optional email domain restriction in setup or **Integrations**.

Local username/password login always works alongside SSO when SSO is configured.

## Bulk inventory import (store internet PDF / CSV)

Sample converted files are in [`data/`](data/README.md) (`internet_data_22-12-26_linkdesk_import.csv`, ~6k rows).

In the app: **Link inventory** → **Import CSV**. Upsert matches `site` + `isp` + `account_id`.

PDF columns map as: **STORE CODE** → `site`, **SUBCATEGORY** → `link_type`, **supplier** → `isp`, **account** → `account_id`. You can also use headers `subcategory`, `store_code`, `internet_supplier`, `account_no`.

Regenerate from PDF: `python scripts/pdf-internet-inventory-to-csv.py your.pdf data/out.csv` (requires `pypdf`).

## Tests

`npm test` — no MySQL or network required.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | /api/setup/status | First-run check |
| POST | /api/setup | Create first admin + optional integrations |
| GET/PATCH | /api/settings | Admin integration settings |
| POST | /api/auth/login | Local login |
| GET | /api/auth/oidc/login | Start SSO |
| GET | /api/bootstrap | Current user + circuits + complaints |
| GET/POST | /api/users | Admin user management |
| … | … | Circuits, complaints, Gmail (unchanged) |