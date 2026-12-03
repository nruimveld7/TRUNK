# Verification — October 30, 2026

This report covers the literal ELM-derived prod/dev layout, replacing the earlier port-8080 implementation.

## Completed

- Type checking: zero errors and warnings.
- Copied ELM server tests: 29 passed, covering sessions, public versus member access, settings comparison/refresh, and permission draft merging.
- Live dev foundation workflow: 18 checks passed over HTTPS with actual SQL Server. Checks cover the empty guest workspace, copied bootstrap setup, Manager creation, persisted name/theme settings, stale-edit rejection, default/current selection, user provisioning and role boundaries, last-Manager protection, both copied dialogs, personal theme persistence, responsive guest selection, confirmed final-instance deletion, removal while another Manager remains, prod/dev isolation, session revocation, and absence of browser errors. Dev fixtures are removed afterward.
- Both copied start scripts built and started their respective nginx/Node/SQL stacks. Prod uses `trunk:prod` on port 443 and dev uses `trunk:dev` on port 444, both at `/TRUNK/`. Each SQL database contains only the six foundation tables, with separate volumes.
- The old maintenance-hub containers/image/volumes and source/data directory were removed, along with the previous port-8080 deployment and its temporary data volumes. Ignored legacy SQLite files were deleted. Git history is preserved.

## Deferred

Live Entra registration/consent/sign-in and real Graph directory search remain deferred by request. The copied implementation is present with TRUNK-specific placeholders and certificate helpers. Email delivery and body/catalog/personalization functionality remain deferred.

## Reference integrity

Deployment source/scripts were copied read-only and checked against the ELM reference after adaptation. The final comparison covered 146 application/schema reference files and 41 deployment/tooling reference files; both comparisons reported zero differences on ELM.

## Final deployment smoke checks

- Prod `https://trunk/TRUNK/`: HTTPS 200, empty main workspace, working copied theme toggle, no browser errors.
- Dev `https://trunk:444/TRUNK/`: HTTPS 200, empty main workspace, working copied theme toggle after hydration, no browser errors.
- Each database has 0 users, 0 instances, and ELM's 3 persisted roles (Guest remains virtual public access).
- Both stacks use the final `trunk:prod` / `trunk:dev` images. Only their two SQL volumes and the named dev dependency volume remain.
- No maintenance-hub containers/image/volumes, legacy source/data directory, old SQLite directory, or port-8080 stack remains. Unused legacy build caches were cleared.
- The source and copied-reference comparisons, shell/Node syntax checks, and `git diff --check` passed. The inherited third-party circular-dependency notices did not prevent either build.

## First-use update — November 2, 2026

- Type checking in the dev container: zero errors and warnings.
- Server tests: 61 passed, including 32 copied/adapted ELM hook tests.
- Live HTTPS/SQL foundation checks: 21 passed. Added checks cover the first-use guest redirect and preserved return URL, the copied Access Pending page, returning pending users to the workspace after setup, and inactive instances remaining configured. Bootstrap setup and the existing foundation regression checks pass. Temporary dev fixtures were removed afterward; production data was read only.
- Real Entra sign-in remains deferred. With no configured instances, the root URL now redirects to sign-in; completing it requires TRUNK's Entra credentials/certificate and bootstrap manager configuration. The October 30 empty-guest HTTP 200 smoke result above describes the earlier behavior.
- Production image rebuilt and restarted successfully. Final production `/TRUNK/healthz` returned `{"status":"ok"}`; `/TRUNK/?TRUNKID=7` returned HTTP 302 to `/TRUNK/auth/login?returnTo=%2FTRUNK%2F%3FTRUNKID%3D7`. Dev also returned the expected first-use 302 after fixture cleanup.
- Rechecked hashes for the five inspected ELM workflow files against the read-only snapshot: all matched.

## Apache proxy TLS fix — November 2, 2026

The supplied Apache config preserves the incoming Host and proxies TRUNK to `192.168.0.196` on ports 443/444. The previous TRUNK HTTPS certificate covered only trunk/localhost/127.0.0.1; an actual request through Apache at `172.28.64.11` returned HTTP 500 Proxy Error. Reissued only the local nginx HTTPS certificate using its existing key, with CN 172.28.64.11 and SANs for that proxy address, both VM NIC addresses, trunk, localhost, and loopback. Updated the regeneration helper's certificate identity so it preserves these names. No Entra certificates were created, and no Apache or ELM files were modified.

Both nginx configurations passed validation and were reloaded. Certificate IP checks passed. The actual Apache HTTPS prod and dev `/TRUNK/healthz` endpoints then returned HTTP 200 with status ok, and both workspace URLs returned the expected first-use login redirect. Apache name checking defaults are documented at https://httpd.apache.org/docs/2.4/mod/mod_ssl.html#sslproxycheckpeername .

## Private/Public options — November 5, 2026

- Final dev-container type check: zero errors and warnings.
- Server suite with `TRUNK_TEST_DB=1`: 88 passed, including eight copied/adapted ELM privacy tests backed by SQL transactions that roll back after each test. Covers private defaults, anonymous and signed-in guest filtering, assigned member/bootstrap access, direct catalog/image/selection denial, retained masked selections, atomic settings saves/events, omitted options, stale writes, validation, and removed membership.
- `tests/privacy.mjs`: 11 live browser/API checks passed. Covers Options/Access switch save, mutually exclusive Themes/Options accordions, public catalog/images, private revocation, clearing visible cards, hiding private selector details, switching to a single public alternative, direct private URLs and no browser errors. Screenshots: `TRUNK/test-results/privacy-options.png` and `privacy-mask.png`.
- Existing portal regression suite: all 16 checks passed with explicitly public fixture instances and versioned customization requests.
- Both databases retained their original one user and one instance after fixture cleanup. Existing instances are now Private, as required by the copied migration. No production fixtures were created. The older foundation test runner was not executed because its guard requires an empty dev database.
- ELM's nine inspected privacy/UI/schema files matched the read-only snapshot hashes after implementation. The new switch component is byte-for-byte identical to ELM's source.
- Production build completed. The initial Compose command was interrupted during image unpacking; deployment was completed using that built image, and the new production container started successfully. Nginx upstream resolution was refreshed.
- Final read-only smoke checks through Apache succeeded in both environments: healthy database, empty guest selector for the existing private portal, direct private URL rendered the guest-access mask, and direct private catalog access returned 404.

## Entra cookie and logout handoff — November 6, 2026

- Type check: zero errors and warnings. Server suite: 102 tests passed, including the actual session migration executed twice in a rolled-back dev SQL transaction, matching-SID deletion/repeated notifications, other-session preservation, cookie namespace checks and a publicly reachable notification hook.
- Production application build succeeded in the dev container; production was not redeployed. Inherited dependency circularity notices remain non-fatal.
- Seven isolated Chromium cookie checks passed using the current auth source, with Entra and SQL mocked: concurrent dev/prod pending state, successful callback coexistence, independent selections, token refresh, app-local cleanup with Microsoft-wide redirect, preserving BIRCH/ELM/legacy cookies, and path scoping. No real credentials/session values were used or displayed.
- Dev source-bind smoke check through Apache: login returned 302 with four trunk_dev_oidc_* cookies at /TRUNK (HttpOnly, SameSite=Lax, 300 seconds); the no-session front-channel endpoint returned 200 with no Location and Cache-Control no-store.
- Metadata checks confirmed the persistent EntraSessionId migration remains pending in both databases after the transaction tests. No production database schema or Entra registration changes were made. Existing pre-migration sessions require a fresh sign-in before SID-based notification coverage can be assumed.
- Real Entra/Microsoft cross-app sign-in/sign-out and third-party-cookie-blocked notification delivery remain registration-dependent and unverified.

## Entra update deployed — November 6, 2026

Applied the production EntraSessionId migration, rebuilt the production image and recreated the app container. Refreshed nginx upstream resolution. Production SQL Server is healthy. All four production smoke checks passed through Apache: health, Microsoft login redirect and namespaced Secure cookie attributes, front-channel HTTP 200/no-store with correctly scoped cleanup, and incomplete-notification rejection. Metadata confirmed the migration is applied. No real user authentication cookies or credentials were used or displayed. Entra registration was not changed; real notification delivery still requires administrator configuration and end-to-end verification.

## User-button initials correction — November 6, 2026

Copied ELM's resolveUserInitials helper verbatim to replace the simplified shell parser. Five synthetic checks passed for comma-form names, normal names, single names, email fallback, and missing identity; type checking had zero errors/warnings. Production rebuilt and restarted successfully. Its artifact contains the restored comma-name normalization, and health through Apache returned HTTP 200. ELM was accessed read-only.

## ELM SID-only notification compatibility — November 6, 2026

The production fix is based on a fresh read-only ELM snapshot, not the earlier independent pending change. The notification handler matches ELM's latest source byte-for-byte. Type checking passed with zero errors/warnings. All 107 server tests passed, including SID-only and issuer-plus-SID notifications, invalid/empty/oversized parameters, other-account cookie preservation, repeated notifications, unknown SID safety and matching-session deletion in rolled-back SQL fixtures. No new database migration is needed. Existing sessions without provider SIDs cannot be backfilled safely; fresh sign-in and Entra sid claim configuration remain necessary for those sessions.
- Production rebuilt and restarted successfully. Apache smoke checks passed: healthy application, SID-only notification and repeat returned HTTP 200/no-store without redirects, invalid SID/issuer combinations returned 400, and the no-parameter fallback still returned 200. The synthetic SID did not target real user sessions. Production SQL Server remained healthy. ELM was not modified.
