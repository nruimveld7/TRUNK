# TRUNK

TRUNK uses ELM's deployment and application foundation. Files were copied from ELM and adapted for the TRUNK identity, an empty application workspace, and the shared features needed here. ELM was accessed read-only.

## Layout

The existing repository root corresponds to ELM's outer deployment directory. `TRUNK/` corresponds to ELM's nested application directory. The original Git history remains at this repository root.

```text
.
├── docker-compose.base.yml
├── docker-compose.prod.yml
├── docker-compose.dev.yml
├── .env.prod / .env.dev            # local, ignored; example files are tracked
├── nginx/
│   ├── conf.d/site.conf            # prod TLS proxy
│   ├── conf.d.dev/site.conf        # dev TLS proxy and Vite WebSocket routes
│   └── tls/                       # TRUNK's local server.crt / server.key
├── scripts/
│   ├── StartProd.sh / StopProd.sh / ProdLogs.sh
│   ├── StartDev.sh / StopDev.sh / DevLogs.sh
│   ├── StartBoth.sh / StopBoth.sh / Status.sh
│   ├── SqlRun.sh / BackupLocally.sh
│   ├── RegenerateSecretsAndCerts.sh
│   └── systemd/trunk-prod.service
├── backups/
└── TRUNK/
    ├── Dockerfile / Dockerfile.dev
    ├── .yarn/releases/yarn-4.10.3.cjs
    ├── package.json / yarn.lock
    ├── src/
    ├── db/schema.sql
    ├── static/
    ├── certs/scripts/
    └── tests/foundation.mjs
```

## Running environments

- Prod: **https://trunk/TRUNK/** — Compose project `trunk-prod`, image `trunk:prod`, Node port 3000 behind nginx on 443.
- Dev: **https://trunk:444/TRUNK/** — Compose project `trunk-dev`, image `trunk:dev`, Vite port 5173 behind nginx on 444.

Both use separate SQL Server containers and separate `sql_data` volumes, with database name `trunk`. Dev also has ELM's named `dev_node_modules` volume, source bind mount, polling, and WSS proxy configuration. No database port is published to the host. No port-8080 deployment remains. HTTP and unrelated paths follow ELM's nginx rules; use the HTTPS `/TRUNK/` URLs above.

A new TRUNK-only local TLS certificate was generated. Replace `nginx/tls/server.crt` and `server.key` with your approved certificate when ready. ELM's certificates and credentials were not copied.

From the deployment root:

```bash
./scripts/StartDev.sh
./scripts/StartProd.sh
./scripts/StartBoth.sh
./scripts/Status.sh
./scripts/DevLogs.sh
./scripts/ProdLogs.sh
./scripts/StopDev.sh
./scripts/StopProd.sh
./scripts/StopBoth.sh
```

The copied start scripts build the app, start the environment, create the `trunk` database if needed, and apply the idempotent `TRUNK/db/schema.sql` through sqlcmd. Dev startup also synchronizes the named dependency volume with the vendored Yarn lockfile. Stop preserves data by default; the inherited `--full` flag removes that environment's volumes and image. Host-wide pruning was removed from the stop scripts.

The local `.env.prod` and `.env.dev` contain independently generated SQL credentials/session secrets. Preserve those files across restarts. Entra tenant/client IDs and bootstrap OIDs remain blank as requested. For a fresh checkout, create the local files from the examples and set new secrets. Supply the host's trusted public CA bundle at `TRUNK/certs/ssl-ca.crt`, as required by the copied Dockerfiles.

ELM specifies two SQL CPUs. This VM currently exposes one, so `TRUNK_SQL_CPUS` defaults to `1.0` in the base Compose file; override it if the VM gains CPUs. ELM's SQL memory settings and container topology are retained.

## Foundation and authentication

The shell, shared styles, instance/theme popup, user administration popup, color picker, confirmation dialog, theme toggle, scrolling, SQL sessions, Entra OIDC/PKCE/certificate flow, bootstrap setup, role resolution, and settings refresh come from ELM's actual files.

Names such as `Charts`, `ChartUsers`, and `/ELM/` are adapted to `Instances`, `InstanceUsers`, and `/TRUNK/`. The six foundation tables are `Users`, `BootstrapManagers`, `Roles`, `Instances`, `InstanceUsers`, and `UserSessions`. Member, Maintainer, and Manager are persisted roles; Guest is public read-only access, exactly as in ELM. A user can have different roles in different instances.

Instances are Private by default, including instances migrated from the earlier guest-viewing model. Managers can publish them through Web Portal Setup → Options → Access → Public → Save. Guests and signed-in nonmembers can view only active public portals. Assigned members retain access to private portals. A selected portal that becomes private shows an access message and hides its name, theme, cards, and images from guests.

Backend checks protect administrative operations, including Maintainers attempting to edit/demote/remove existing Managers or assign Manager access. Last-Manager demotion is rejected. ELM's lifecycle is retained: a Manager relinquishes their membership if another Manager remains; otherwise explicit confirmation is required before deleting the instance and related foundation records.

The page body now hosts the portal catalog described in [portal architecture and verification](docs/portal.md). Equipment, items, diagrams, maintenance/alert jobs, warehouse integration, onboarding content, and email delivery are excluded. Needed page/theme selectors are retained. ELM's otherwise unused node colors remain saved color pickers labeled Placeholder 1–4, ready for later use. Personal theme mode is stored in browser storage following ELM and persisted for authenticated identities as a shared preference.

First use follows ELM: with no instances, guests are redirected to sign-in, bootstrap managers create the first instance through setup, and other signed-in users see Access Pending. Guest viewing becomes available once any instance exists, including an inactive one. Until Entra is configured, the initial sign-in redirect cannot complete.

Before enabling real sign-in, configure TRUNK's own:

```dotenv
ENTRA_TENANT_ID=
ENTRA_CLIENT_ID=
ENTRA_REDIRECT_URI=https://trunk/TRUNK/auth/callback
ENTRA_CLIENT_CERT_PRIVATE_KEY_PATH=/app/certs/entra-client.key
ENTRA_CLIENT_CERT_PUBLIC_CERT_PATH=/app/certs/entra-client.crt
BOOTSTRAP_MANAGER_OIDS=
```

Dev's registered callback uses `https://trunk:444/TRUNK/auth/callback`. Certificate creation/rotation helpers are copied under `TRUNK/certs/scripts/`. Register the public certificate and the delegated Graph `User.ReadBasic.All` permission in TRUNK's Entra registration. Live sign-in and Graph lookup remain deferred until those values are supplied. No mock login is exposed by either environment.

## Database and checks

```bash
./scripts/SqlRun.sh dev trunk <<'SQL'
SELECT Name FROM dbo.Instances;
SQL

cd TRUNK
node .yarn/releases/yarn-4.10.3.cjs install --immutable
node .yarn/releases/yarn-4.10.3.cjs check
node .yarn/releases/yarn-4.10.3.cjs test
node .yarn/releases/yarn-4.10.3.cjs build
node .yarn/releases/yarn-4.10.3.cjs test:foundation
node tests/portal.mjs
```

The foundation script uses Playwright, dev SQL fixtures, and the actual HTTPS routes. It checks bootstrap setup, the copied dialogs, role boundaries, users, defaults, themes, deletion, logout, and prod/dev isolation, then removes the dev fixtures. It never seeds prod. Set `TRUNK_CHROMIUM_EXECUTABLE` when using an already installed Chromium at a nondefault path.

The old maintenance-hub containers, image, source/data directory, database files, and Caddy volumes have been removed. See [copy/adaptation record](docs/elm-parity.md) and [verification](docs/verification.md).

## Entra cookie and logout update

The ELM-derived auth update uses independent `trunk_*` / `trunk_dev_*` cookies and a public front-channel logout handler while preserving Microsoft-wide sign-out. See [the rollout and registration instructions](docs/entra-sso.md). Production was deployed with the session migration on November 6, 2026. Entra front-channel registration remains an administrator task; the dev migration is still pending, and its server reads the source through its bind mount.
