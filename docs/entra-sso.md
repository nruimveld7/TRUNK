# Microsoft Entra sessions, cookie isolation, and global sign-out

TRUNK follows ELM's shared Microsoft sign-in/sign-out design with independent local application and environment sessions. Entra supplies the Microsoft SSO session; local session cookies must not be shared with BIRCH, ELM, or another TRUNK environment.

## Cookies

Production uses `trunk_session`, `trunk_oidc_state`, `trunk_oidc_nonce`, `trunk_oidc_verifier`, and `trunk_oidc_pending_auth`. Development uses the corresponding `trunk_dev_*` names. All authentication-cookie reads, writes, renewals, and deletions use `src/lib/server/auth-cookies.ts` and SvelteKit's base path, `/TRUNK`. They are host-only, HttpOnly, SameSite=Lax, and Secure in production, matching ELM's current design. OIDC cookies last five minutes; the local session cookie has no fixed browser expiration and relies on the SQL session and token renewal.

`VIEW_INSTANCE_COOKIE` uses `trunk_view_instance` in production and `trunk_dev_view_instance` in development. The selection cookie retains ELM's existing root path and security flags. Development deliberately does not fall back to the old shared selection name. Existing production selections remain readable.

Generic root cookies such as `app_session` and `oidc_*` are neither read nor deleted. They might belong to another application. After deployment, users need a fresh local sign-in; Microsoft can reuse its SSO session subject to tenant policy. New application cookie names do not require disabling Microsoft SSO.

## Automatic sign-in with guest fallback

Once a web portal is configured, an unsigned visitor opening the workspace in a browser is sent through `/TRUNK/auth/try-sso`. It asks Microsoft to reuse an existing browser session with `prompt=none`. A successful response creates a normal TRUNK session. If Microsoft needs sign-in, account selection, consent, or other interaction, the visitor returns to the original workspace URL as a guest, including its `TRUNKID` query parameter. Explicit **Sign In** opens the interactive flow.

The `trunk_sso_attempt` cookie (`trunk_dev_sso_attempt` in development) limits attempts to once every five minutes. API calls, polling, images, SvelteKit data requests, prefetches, and embedded frames skip automatic sign-in. If Entra discovery fails, the workspace remains available to guests. Callback state is validated before accepting either a successful response or a guest fallback.

Automatic sign-in uses the existing callback URL and database schema. `APP_SESSION_SECRET` must be stable across workers because it signs the pending attempt and its return destination. Microsoft account selection, tenant policy, and consent for TRUNK's own registration and scopes determine whether silent sign-in succeeds. TRUNK applies its existing portal visibility and membership rules after sign-in.

## Sign-out

User-initiated `/TRUNK/auth/logout` removes the current local SQL session, clears only this environment's authentication cookies, and redirects to Microsoft's tenant logout endpoint. It also suppresses automatic sign-in until the browser session ends or the user clicks **Sign In**. This remains Microsoft-wide sign-out. It does not manually remove BIRCH/ELM cookies.

Microsoft notifications use the separate public GET endpoint `/TRUNK/auth/frontchannel-logout`. Valid notifications return HTTP 200 with `Cache-Control: no-store` and no Location header. The route is exempt from the application's signed-in access gate.

The handler accepts SID-only notifications in this application's configured tenant context, matching the observed Entra requests. Whenever `iss` is supplied, it must match the configured tenant's discovery issuer. Only SQL sessions whose `EntraSessionId` matches are deleted; the identifier is captured only from a verified ID token. Other Microsoft sessions/accounts are preserved. An issuer without a valid SID, an empty or oversized SID, and a mismatched supplied issuer are rejected. When neither parameter is present, the handler removes the current local session only if its cookie is available. Repeated accepted notifications return HTTP 200 even if no session remains.

A database-invalidated session cannot authorize future TRUNK requests even if a browser retains the cookie. The front-channel endpoint does not initiate another Microsoft logout or redirect through login.

## Migration and registration required before rollout

1. Apply `TRUNK/db/migrations/20261105_entra_session.sql` to each target database before deploying the corresponding application. The migration adds nullable `dbo.UserSessions.EntraSessionId` and is safe to repeat. The complete schema includes the same addition for fresh and existing databases.
2. Build/deploy the changed application. Production was deployed and its persistent session migration applied on November 6, 2026. The dev database migration remains pending. The running dev server uses a source bind mount, so source edits are visible there automatically.
3. In TRUNK's own Entra registration, configure **Authentication → Front-channel logout URL**. For the current host reverse proxy, the production URL is `https://172.28.64.11/TRUNK/auth/frontchannel-logout`. The equivalent dev URL on that proxy is `https://172.28.64.11:444/TRUNK/auth/frontchannel-logout`.
4. Verify the registered login and post-logout redirect URLs as well. Registering ELM's notification URL does not configure TRUNK.
5. Establish a fresh sign-in. Sessions created before this change cannot be assumed to contain a Microsoft sid.

The audit found that TRUNK dev and prod use the same client ID while keeping separate local databases. One Entra application registration has one front-channel logout URL. Separate environment registrations or an explicitly designed notification fan-out are needed to cover both stores; this change does not implement fan-out or alter registrations. Configuration remains an administrator task.

## Browser limitations and verification

SameSite=Lax withholds the session cookie in a cross-site iframe. If delivered, valid iss/sid parameters allow server-side invalidation without cookies. If neither usable parameters nor a session cookie is available, the handler cannot determine a session to invalidate. Blocking the iframe itself can prevent notification entirely; SameSite=None does not override browser third-party-cookie restrictions. A missed notification can leave a local session usable until independently invalidated or expired. This does not guarantee immediate termination of all Microsoft 365 sessions or revocation of issued access tokens.

Before production rollout, verify real sign-in and Microsoft-wide sign-out among the participating registrations, including third-party-cookie blocking. Confirm a received sid matches the stored identifier, matching SQL sessions are removed, unrelated sessions survive, and a retained invalidated local cookie is refused. Cookie-isolation tests must include both ports and neighboring cookies in one browser profile without exposing values.

The copied tests cover cookie scope, legacy/neighbor preservation, global logout redirects, public notification routing, issuer validation, and other-account preservation. SQL integration tests execute the actual migration twice and notification handling inside a rolled-back dev transaction. They do not establish actual Entra registration or browser delivery.

## Production verification — November 6, 2026

Production was rebuilt and restarted after the idempotent migration. Through Apache, health returned HTTP 200; login redirected to Microsoft and issued only the four trunk_oidc_* cookies at /TRUNK with Secure, HttpOnly, SameSite=Lax and a 300-second lifetime. The front-channel endpoint returned HTTP 200 with no redirect and Cache-Control no-store, cleared only production TRUNK authentication names at /TRUNK, and rejected an incomplete notification with HTTP 400. SQL Server remained healthy. Entra registration and actual cross-application sign-out delivery remain unverified. Users need a fresh local sign-in after the cookie namespace change.

## SID-only compatibility — November 6, 2026

The notification handler was copied verbatim from ELM's latest SID-only fix. Existing sessions with NULL EntraSessionId cannot be correlated to these notifications. The pre-deployment aggregate check found one TRUNK production session with no stored SID. Never backfill a SID from an unverified notification or delete unrelated sessions to compensate. Verify a fresh sign-in stores a nonempty SID using aggregate counts, without logging values. If the verified ID token lacks sid, configure it as an optional ID-token claim under TRUNK's Entra app registration → Token configuration, then sign in again. Code deployment alone cannot change those registration settings.
