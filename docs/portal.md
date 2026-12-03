# Portal catalog

The portal is mounted inside the existing `+page.svelte` workspace. Header, identity, instance controls, user administration and theme management remain in the existing shell. `Portal.svelte`, `PortalCard.svelte`, `PortalIcon.svelte` and scoped `portal.css` adapt the attached HTML reference. The seven supplied SVG shapes seed a database-backed icon registry. Named custom SVGs are parsed, validated and rebuilt on the backend; uploaded markup is never inserted into the page DOM. Category icons render as theme-colored masks from immutable SVG resources. The shared picker shows a thumbnail for every option and its current selection.

Search matches application names, descriptions and category names. Search and category filters apply only to the selected catalog. Links open in a new tab with `noopener noreferrer`. Guests can read public catalogs and images. Signed-in users manage their own global shortcuts, and Maintainers and Managers can manage catalog cards and categories using the existing server-side instance role checks. The existing request-origin check also protects portal mutations.

**Pinned Applications** and **My Applications** follow the user across portals. An accessible catalog match blocks a personal save and offers a pin by catalog name and portal. Matching uses the normalized URL and preserves the scheme, path, query and fragment. Catalog changes promote matching personal links, and reading shortcuts reconciles changes to catalog access. A pin follows edits to its source card, including URL changes, and keeps its position if the user already saved the new URL. When the source becomes unavailable, the pin switches to another accessible match or becomes an editable personal link with color `#394454`. Only catalogs the user can view participate in matching. Personal links have no integrations.

## Persistence and lifecycle

The existing idempotent `TRUNK/db/schema.sql` includes the additive portal migration. Apply it using the existing start scripts, or `bash scripts/SqlRun.sh dev trunk < TRUNK/db/schema.sql` for an already-running dev environment. Apply the same schema during the normal production release before running the new app build.

- `PortalIcons`: global icon keys, unique display names, normalized SVG, built-in flag and creation audit fields. Icons are shared across all portal instances in the same database and survive portal/user deletion. Dev and prod remain isolated.
- `PortalCategories`: per-instance names and registry icon keys, protected by a foreign key. New instances receive the six reference categories through a small insert trigger, covering both existing instance-creation paths. The migration backfills existing instances once. Deleted categories are not recreated on subsequent migrations.
- `PortalApplications`: scoped catalog data, integration settings, solid colors, uploaded raster bytes/MIME and a SQL Server rowversion. Updates/deletes/uploads require the current version and reject conflicting edits. Version tokens explicitly convert rowversion through binary(8) to canonical hexadecimal, avoiding SQL Server’s raw-character conversion.
- `PortalSavedLinks`: one saved URL per user with its last visible name, color, preferred source and version. The migration merges legacy `PortalPins` and `PortalPersonalApplications` once. It prefers a readable catalog pin over an older personal copy and imports the oldest personal copy when there is no readable pin. Legacy pins whose sources are already inaccessible have no reliable name or URL snapshot to migrate.
- `PortalResources`: per-card status cache and refresh leases. The migration seeds the shared background cache from existing background rows.
- `PortalBackgrounds`: cached content and refresh leases shared by cards with the same background publisher URL, including cards in different portals.

Composite foreign keys prevent cross-instance category/application associations. Deleting a portal removes its categories, catalog entries and integration resources. Saved links are owned by the user and survive catalog or portal deletion. Move or remove a category’s cards before deleting it.

Uploaded images and fetched images live in SQL Server (`varbinary(max)`), keeping persistence, backup and deployment isolation within existing conventions. PNG, JPEG and WebP are accepted by file signature, with a 3 MiB limit; SVG card-background uploads are rejected; category SVGs use the separate registry workflow below. The editor offers Solid Color or Upload Image while Background API is disabled. Image uploads use a styled file chooser; cancelling its native picker preserves the draft. The editor saves card metadata and then uploads image bytes with the returned rowversion; a failed upload leaves the saved metadata and an editable error so the user can retry. Uploaded/API image fallbacks use the portal theme instead of the per-card solid color.

Catalogs start empty rather than creating simulated application links. Catalog creation is limited to 200 cards per instance. Category names are unique within each instance.

## Card editor and image fallback theme

Name and Category are stacked full-width fields, with concise labels and no helper captions. Integration contains the existing shared Status API and Background API switches. An information button opens a foreground dialog describing endpoint paths, status JSON, image formats, backend caching/access and application implementation requirements. Background API hides the Background section; disabling it restores the prior local background source. The local source picker offers Solid Color and Upload Image. Only Solid Color exposes a per-card color picker.

Managers configure **Card Background Fallback** in the existing portal theme controls under Canvas. The `cardBackground` field persists in the light/dark theme JSON and defaults to `#b8c2d0` in light mode and `#394454` in dark mode. The value drives `--card-background-fallback` for uploaded and API backgrounds, while solid cards retain their own color. No schema migration is required for this theme field, and the existing Manager-only customization API enforces its authorization.

The shared styled file uploader opens the browser file picker without exposing its native input UI. File-input cancel events are stopped/ignored by parent dialog cancellation handlers, keeping the editor open. A pointer that starts and ends on the native dialog backdrop dismisses it; clicks inside the dialog or drags beginning inside do not. Active saves prevent dismissal. Close icons have explicit zero padding and centered grid alignment. The redundant pinned-section caption is removed.

## Shared SVG icon registry

In Manage categories, choose an existing icon or use **Add custom SVG** to supply an SVG file and its name. Maintainers and Managers of the current portal may add icons; Guests, Members and signed-in users without membership cannot. Uploading saves the icon immediately and selects it for the current draft without implicitly saving the category. Other portals can select it from the same registry. Opening category management refreshes registry metadata.

Custom SVGs are limited to 32 KiB and 256 shared additions. Names must be unique across the registry; built-in names are reserved by those records. Additions are immutable and no edit/delete API is exposed, avoiding unexpected changes to artwork already used by other portals. Portal deletion does not remove shared artwork.

The `saxes` XML parser rebuilds only passive vector elements and allowlisted presentation attributes. Paths, basic shapes, groups, transforms, local gradients, clipping and masks are supported. ViewBox or pixel/numeric dimensions are normalized. Scripts, handlers, CSS styles, animation, embedded images, use elements, external URLs, doctypes/entities and unsupported namespaces are rejected. Document size, nesting, node count and attribute sizes are bounded. Normalized SVGs are served with SVG MIME type, nosniff, same-origin resource policy and a restrictive sandbox CSP. CSS masks keep artwork in the current theme color without injecting SVG into the application DOM. Decorative checkmarks do not change option accessible names.

The registry's metadata is returned with each catalog, while artwork is fetched separately by immutable key and browser-cached. Large SVG data is not repeated in catalog polling responses. SQL backups contain the complete registry.

## Backend integrations

Status and background settings are independent. Disabled status produces no badge or fetch. Status responses require `status` (`operational`, `degraded`, `maintenance`, `offline`), a string `message` (up to 500 characters), and a parseable `updatedAt` timestamp. The message and timestamp are available in the badge tooltip. The badge shows Checking before the first result and Offline if the status endpoint fails. Older publishers and cached statuses using `unknown` are displayed as Offline. Image failures revert to the configured fallback color.

Each integration uses a full HTTP(S) URL and can use a separate publishing origin. Enter the origin and optional directory in the editor. For status, TRUNK tries `/trunk-status.php` first and falls back to `/trunk-status.json` when PHP returns HTTP 404 or 410. Both endpoints return JSON with `Content-Type: application/json`. Other PHP failures show Offline. For backgrounds it tries `/trunk-bg.html` first, then `/trunk-bg.php`, then `/trunk-bg.png` when neither provides usable HTML. The editor lists all three filenames to the right of the shared publisher URL. Stored background URLs ending in any of these filenames use the same automatic selection. The backend enforces these final path segments and rejects credentials, queries and fragments. Integrations carry no user sessions, application credentials or Entra tokens.

Only the backend contacts publishers. The Status API checks at most once per minute. The Background API has a per-card **Refresh interval** slider from one second to 15 minutes, with one minute as the default for new cards. Existing cards keep the one-minute HTML check and 15-minute PNG fallback interval until a curator selects a value. The selected interval applies to either format.

Visible catalog and pinned cards sharing a publisher origin and directory use the fastest active interval. SQL Server coordinates one in-flight refresh per publisher URL across application processes. Missed intervals collapse into a single eligible refresh after the current one completes. Server and origin budgets can delay refreshes, and failure backoff preserves the last good background. Background changes go to the affected cards over the portal event stream. Saving a card or reading its cache can also schedule an initial or due check. Sub-minute refreshes require an active viewer. Each portal checks card access when serving cached content.

Each fetch has a five-second deadline including DNS. Status and HTML have a 64 KiB response limit, and PNG has a 3 MiB limit. TRUNK requires HTTP 200 and the expected MIME type and rejects redirects. Every DNS answer is checked, and the chosen address is pinned to the socket. Public addresses and RFC1918/ULA publishing addresses are allowed. Loopback, metadata/link-local, multicast, mapped/translated and reserved/documentation ranges remain blocked. Internal HTTPS publishers require certificates trusted by TRUNK.

### HTML backgrounds

Enable Background API in the card editor and enter the publisher URL up to the filename. HTML uses the same publisher and network rules as PNG. Contents are visible to everyone with read access to the card's portal, including guests on public portals.

Return HTTP 200 and `Content-Type: text/html; charset=utf-8` from `/trunk-bg.html` or `/trunk-bg.php`. For the PHP endpoint, the publisher executes the PHP and returns the rendered output. The publisher URL must respond directly without an HTTP redirect.

Use self-contained HTML with inline styles or a `<style>` block. Trunk rebuilds supported elements, attributes, and CSS before storing the content. Common layout, typography, colors, gradients, transforms, transitions and `@keyframes` are supported. External assets, URL values, scripts, links, and forms are removed. The sandboxed frame honors reduced motion and refreshes when its cached content changes. Trunk supplies the card label, launch link and controls.

## API

Catalog routes require `?instanceId=<id>` unless noted. Pin writes use the source portal’s ID. Shortcut reads and personal-link mutations are global, with an optional portal ID on personal saves to order duplicate matches.

| Route | Methods | Access |
| --- | --- | --- |
| `/api/portal` | GET | Guest read |
| `/api/portal/applications` | POST | Maintainer |
| `/api/portal/applications/:id` | PATCH, DELETE | Maintainer |
| `/api/portal/applications/:id/image` | GET; PUT, DELETE | Guest read; Maintainer write |
| `/api/portal/applications/:id/background-html` | GET | Guest read, scoped to the card’s instance |
| `/api/portal/categories` | POST | Maintainer |
| `/api/portal/categories/:id` | PATCH, DELETE | Maintainer |
| `/api/portal/shortcuts` | GET | Signed-in owner |
| `/api/portal/pins` | PUT `{id,pinned,url?}` | Signed-in user with read access to the source |
| `/api/portal/personal-applications` | POST `{name,url,color}` | Signed-in owner |
| `/api/portal/personal-applications/:id` | PATCH, DELETE | Signed-in owner |
| `/api/portal/icons` | POST `{name,svg}` with `instanceId` | Maintainer |
| `/api/portal/icons/:key` | GET immutable shared SVG | Guest read; no instance parameter |

PATCH card bodies include `version`; DELETE card and PUT/DELETE image use `?version=<rowversion>`. Catalog and card-background image responses use private/no-store browser caching to preserve scope and promptly reflect changes; upstream resource caching is enforced in SQL Server.

## Verification

Run from `TRUNK/` using vendored Yarn: `check`, `test`, `build`. Tests cover fixed filenames, URL/field/image/status validation, IP restrictions, successful private publisher fetches, redirect rejection, oversized responses and timeouts.

`node tests/portal.mjs` uses the existing HTTPS dev routes, SQL script and Playwright. It creates uniquely named instances/users/sessions and removes only its own fixtures, preserving preexisting dev data. Set `TRUNK_CHROMIUM_EXECUTABLE` to an installed Chromium when needed. It verifies role boundaries, catalog isolation, pins, category CRUD, stale edits, raster uploads, browser add/edit/delete/category management/search/filter/pin, light/dark themes, responsive layout, disabled status badges, cached status/background delivery, SSRF failure caching and the existing instance deletion flow. Screenshots are saved under `TRUNK/test-results/`.

The older foundation suite still requires an empty dev database and uses its original cleanup behavior; its workspace expectation now checks for the portal body. Do not run it against populated development data. The portal suite does not access production data. No production migration, deployment, live Entra flow or external application configuration is part of these tests.

Validated on the existing TRUNK dev environment: Svelte/TypeScript checks (zero errors/warnings), 76 backend tests, production build, idempotent migration reapplication, and all 16 portal API/browser workflow checks passed. The final workflow run asserts canonical hexadecimal rowversions. Test fixtures were removed. Production was not migrated or deployed.

Shared registry verification additionally covers named uploads, duplicate names, rejected active SVG, guest/member/cross-instance upload denials, public SVG delivery headers, assignment in two independent portals, thumbnail options, real editor upload, custom scrollbar interaction and survival after instance deletion.
