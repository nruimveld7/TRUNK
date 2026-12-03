# ELM copy and adaptation record

ELM is the authoritative reference. Its source and deployment files were read/copied over SSH, without changing any ELM file, database, container, service, or configuration.

The outer deployment layout and nested application layout now match ELM. This repository keeps its existing Git history at the outer root; no new Git repository was created.

Copied deployment files include the three Compose files; Node 20 prod/dev Dockerfiles; vendored Yarn 4.10.3; dependency lockfile; Svelte/Vite/TypeScript/ESLint configuration; prod/dev nginx TLS and WebSocket configuration; start/stop/log/status/both/SQL scripts; certificate helpers; and the production systemd unit. Backend and frontend shared source was copied from ELM, including the actual `ChartsModal.svelte` and `ChartToolsModal.svelte` used by ELM's main page, rather than reconstructed dialogs.

## Necessary adaptations

- Rename product/service/image/project/database/base-path identity to TRUNK/trunk and instance concepts to Instances/InstanceUsers. Third-party package identities are preserved.
- Keep the existing repository root as the deployment root and put application files in `TRUNK/`.
- Remove the ELM-specific page body and its equipment, image/layout, warehouse, alarm, email, and onboarding dependencies. Extract only the six shared SQL foundation tables and their ELM constraints/index conventions.
- Keep the shared header and dialog markup/styles. Needed page/workspace/control theme settings remain; unused node colors are retained as labeled placeholder pickers.
- Keep ELM's SQL sessions, bootstrap recovery authority, role resolution, default/current selection, Graph lookup, lifecycle confirmations, and live settings refresh. Enforce the specified existing-Manager boundary and last-Manager protection on both user mutation paths, including transactional guards.
- Retain persistent authenticated theme mode alongside ELM's browser preference, and reject stale instance customization using ELM's existing conflict response convention.
- Guard the copied header theme toggle until hydration so cold dev-page clicks cannot be lost.
- Match cross-origin write checking to the trusted headers supplied by ELM's nginx configuration in dev and prod.
- Use TRUNK-only local SQL secrets, a newly generated local TLS certificate, and the host's public CA trust bundle. Entra values remain placeholders; no ELM secrets or data were copied.
- Default SQL CPU quota to one because the TRUNK VM exposes one CPU; ELM's two-CPU quota was rejected by this Docker host. Memory settings, service topology, mount patterns and network separation retain the copied model.
- Adapt the local staging helper to the existing single Git history without forcing ignored private certificates into Git. Keep stop-script cleanup scoped to each environment rather than pruning host-wide resources.

Deferred equipment alert digest scripts/systemd units are omitted with the application-specific notification content. The prod systemd unit, general environment/certificate scripts, and editor-extension helpers are retained. No portal features have been introduced.

## First-use update — November 2, 2026

Reinspected ELM read-only and compared its source/schema against the October 30 reference. The first-use changes are in `hooks.server.ts`, its tests, and `lib/server/access.ts`; the schema is unchanged. Copied those changes with TRUNK/instance names and retained the existing trusted-proxy origin guard. Also copied ELM's existing `/unauthorized` page and loader, which are now required by the restored first-use routing. Unrelated canvas toolbar changes were excluded.

Before any instance exists, guests are sent to sign-in with their return URL, bootstrap managers are sent to setup, and other signed-in users see Access Pending. Once any instance exists, guest viewing resumes. Inactive instances count as configured. Real Entra configuration and bootstrap OIDs remain deferred placeholders.

## Private/Public options — November 5, 2026

Copied ELM's Options accordion, Access switch component, saved/draft option state, mutually exclusive accordion behavior, 5-second open-manager refresh, and shared settings comparison/merge changes. Preserved TRUNK's portal body, card theme fields, and Web Portal labels. Copied ELM's customization GET and atomic version-checked POST, adapted to instance naming. The existing membership list now carries IsPublic, filters guest access to active public instances, and retains a private selection only as an ID plus guestAccessUnavailable, without exposing its name/theme/content.

The idempotent IsPublic bit migration defaults both existing and new instances to Private. The first migration backfills false; later runs preserve saved choices. Applied to both dev and prod databases. Assigned Member/Maintainer/Manager access and bootstrap recovery remain available for private instances.

TRUNK's catalog and application images already share requireInstanceReadAccess, so the copied policy protects them too. The portal clears cached visible content when access is revoked and refreshes membership state. The root page retains the selected ID separately from the visible portal so a guest can switch away from a masked private portal even when exactly one public alternative remains. Shared immutable icon artwork remains global. ELM equipment-navigation/image handlers and canvas cache logic are outside TRUNK's portal body and were not introduced.

The new privacy integration tests are adapted from ELM and use real SQL with rolled-back transactions. Browser fixtures are uniquely scoped and cleaned up; existing portal data is preserved.

## Entra cookie and logout handoff — November 6, 2026

Reinspected ELM read-only at its LAN SSH address and adapted auth-cookies.ts, auth.ts, logout and frontchannel-logout routes, migration and tests. TRUNK auth cookies now use trunk_* / trunk_dev_* at /TRUNK. The view-selection cookie keeps its root path and now uses trunk_view_instance / trunk_dev_view_instance through one exported constant. Both selection readers use that constant. No generic legacy fallback or sibling-cookie cleanup is introduced.

Retained Microsoft-wide logout, verified-ID-token sid capture, tenant-issuer checks, matching-session deletion, no-cookie notification support, other-account preservation and the public HTTP 200/no-store endpoint. Omitted ELM-only user-table extensions as before. Removed the session-token-prefix error log so cookie-derived session values are not logged. Extended tests for the known BIRCH/ELM namespaces and both environment cookie policies. Production deployment, persistent migration and Entra registration are pending; see docs/entra-sso.md.

## User-button initials correction — November 6, 2026

The shell adaptation had substituted a simplified initials parser for ELM's resolveUserInitials helper. Restored the helper and reactive assignment directly from ELM, including Last, First normalization and name/email/OID fallbacks. The copied block was verified byte-for-byte against the read-only extracted reference. Five synthetic name/fallback checks passed, and type checking reported zero errors and warnings.

## ELM SID-only fix — November 6, 2026

Reinspected ELM after its agent fixed SID-only logout notifications. Replaced TRUNK's pending independent change with ELM's exact clearFrontChannelSession implementation, verified byte-for-byte. Adapted ELM's updated cookie/logout tests, retaining TRUNK's neighboring-cookie checks and additional transactional SQL coverage for unknown SIDs and mismatched issuers. No Entra configuration or ELM files were modified.
