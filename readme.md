# Sprint

Sprint is an inventory app for clothing stores. Track variants, photos, stock, deliveries and sales. Employees sign in with their own accounts, and administrators approve stock reductions and archived products.

![Desktop inventory with sample products](docs/screenshots/desktop.webp)

[Mobile inventory](docs/screenshots/mobile.webp) · [Product gallery](docs/screenshots/gallery.webp)

The screenshots show a sample catalog from the earlier Andes build.

## Start locally

You need Docker with Compose and OpenSSL. The setup script generates local credentials and certificates. See [the environment template](.env.example) for the configuration keys.

```sh
git clone https://github.com/matezepam/app-inventory.git
cd app-inventory
sh ops/setup.sh
docker compose up --build -d --wait
```

Sign in to GitHub through your Git client before cloning this private repository. A fresh install generates its own credentials. To keep your previous accounts and data, follow the restore instructions below from a fresh clone.

Open https://localhost:8443. Import `ops/tls/ca.crt` into the device's trusted certificate authorities before connecting. Keep the CA private key and `.env` private. An HTTP request on port 8080 redirects to HTTPS. For Podman, use `podman compose up --build -d` with a Compose provider installed.

On a fresh database, the service creates the initial administrator from `ADMIN_USERNAME`, `ADMIN_NAME` and `ADMIN_PASSWORD` in `.env`. Change that password in Settings after signing in. For existing PostgreSQL volumes, `POSTGRES_PASSWORD` only applies at cluster initialization. Set the generated `.env` values to match the database roles' provisioned passwords before restarting, or rotate both database passwords and then update `.env`. Preserve the data volumes during the upgrade.

For portal development, start Compose and run `npm ci` and `npm run dev` from `portal`. Open https://127.0.0.1:5173. Vite forwards API calls to the Compose HTTPS endpoint on port 8443 and validates its local certificate. For a separately started Spring Boot instance, set `ANDES_API_ORIGIN=http://127.0.0.1:8080` when starting Vite. The Nginx login rate limit applies to the Compose endpoint.

## Restore a backup

Install Git, Docker with Compose, OpenSSL, GnuPG and curl. In a fresh clone, before running setup, retrieve the encrypted backup from the private backup branch:

```sh
git fetch origin backup
(umask 077; git show FETCH_HEAD:sprint-data.tar.gpg > ../sprint-data.tar.gpg)
bash ops/restore.sh ../sprint-data.tar.gpg
```

Enter the backup password when GnuPG prompts. The restore imports both PostgreSQL databases, including employee accounts, inventory photos and audit history. It also restores local configuration and TLS certificates. Only the encrypted archive is stored on GitHub.

After restore, use `docker compose --project-name sprint-restored` to manage this installation. Prefix the command with `sudo` if your Docker installation requires it. Import `ops/tls/ca.crt` on the new device, open https://localhost:8443 and sign in with your existing account.

## Accounts and access

All employees have individual accounts. Managers can read, create, edit and restore inventory and view Activity. Archive and stock reduction require administrator approval. Administrators can approve requests and create, disable and reactivate employee accounts in Settings. Disabled accounts and password changes revoke existing access. Both roles can change their own passwords. The initial review and final confirmation must come from the same account. Each new inventory audit event carries the actor's ID, username and name.

Spring Security uses BCrypt password hashes and server-side sessions with Secure, HttpOnly, SameSite=Lax cookies. Login rotates the session ID. Requests that modify data require a session CSRF token. Nginx limits login requests and exposes TLS 1.2 and 1.3. The service and databases stay on the private Compose network. Sessions are shared by service instances through PostgreSQL and expire after 30 minutes without requests. The portal refreshes the visible catalog or Activity at most every 30 seconds through the same API, with an additional refresh on window focus.

The Compose ports and generated certificate apply to the local machine. For a store LAN installation, use a certificate with the store hostname, install the issuing CA on employee devices, bind only to the intended interface, and update the Nginx redirect for that hostname. This setup requires no external authentication or real-time subscription.

## Layout

| Folder | Contents |
| --- | --- |
| `portal` | UI, filtering, pagination, confirmation dialogs and browser settings |
| `service` | API, product validation, inventory storage and audit publishing |
| `ops` | Nginx and audit database setup |

Inventory stores product UUIDs, image bytes and extensible `attributes` JSON. Unicode whitespace is collapsed and SKUs are uppercased with spaces removed. PostgreSQL rejects duplicate active SKUs and duplicate name, category, color and size combinations. Product versions prevent stale changes. A confirmed edit and its audit event are committed together to inventory. The publisher retries delivery to the separate audit database every two seconds. Each event records the timestamp, action, version and both snapshots. Use Activity to revert the latest change for a product, including a deletion. Review tokens expire after ten minutes. Recent confirmations can be retried with the same token.

## API and Postman

Import `ops/postman.json`. Trust `ops/tls/ca.crt` in Postman, set `username` and `password` with your local Postman values, keep its cookie jar enabled and run the collection in order. It retrieves a CSRF token before and after login. The create example uses a random SKU and name. API errors return a status, message and timestamp.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Service availability |
| GET | `/api/session` | Current employee and CSRF token |
| POST | `/api/login` | Sign in using URL-encoded credentials |
| POST | `/api/logout` | Invalidate the session |
| POST | `/api/password` | Change your password |
| GET/PATCH | `/api/profile` | Read or update your private profile with an expected version |
| GET | `/api/profile/avatar` | Download your private profile photo |
| GET | `/api/catalog-transfer` | Stream a versioned catalog export (administrator) |
| GET/POST | `/api/employees` | Search, page or create employees (administrator) |
| PATCH | `/api/employees/{id}` | Enable or disable an account (administrator) |
| GET | `/api/summary` | Stock totals |
| GET | `/api/products` | Search, filter, sort and paginate |
| GET | `/api/products/{id}` | Inspect a product by UUID |
| POST | `/api/images` | Upload multipart field `file` |
| GET | `/api/images/{id}` | Read an image |
| GET | `/api/audit` | Paginated change history with optional `user` filter |
| GET/POST | `/api/products/{id}/comments` | Read or write product comments |
| PATCH | `/api/products/{id}/comments/{comment}` | Edit a comment you wrote |
| GET | `/api/team` | Active staff available for assignments |
| GET/POST | `/api/work` | List work or create a task or approval request |
| PATCH | `/api/work/{id}` | Mark read, complete a task, or decide a request |
| GET | `/api/export` | Download a PDF or XLSX inventory report |
| GET | `/api/statistics` | Daily sales and paginated product performance |
| GET | `/api/statistics/events` | Authenticated live sales updates (event stream) |
| POST | `/api/review` | Validate and preview an operation |
| POST | `/api/confirm/{token}` | Commit a reviewed operation |

Example filters: `?q=jacket&category=outerwear&color=navy-blue&priority=high&status=in-transit&sort=stock&page=1&limit=8`. Add `new=true` for the last seven days. Supported sort values are `recent`, `oldest`, `name` and `stock`.

For a review use `{"action":"create","data":{...}}`, `{"action":"edit","id":"…","version":1,"data":{...}}`, `{"action":"delete","id":"…","version":1}`, or `{"action":"revert","event":"…"}`. Pass the returned token to the confirmation endpoint. Review endpoints use a stable UUID rather than a name slug.

## Hosting later

For commercial use, Vercel requires a plan that allows it. See [Vercel Fair Use](https://vercel.com/docs/limits/fair-use-guidelines). To keep subscription costs at zero, use Compose on existing store hardware.

If you choose Vercel, set the project root to `portal` and use the Vite preset. Run Spring Boot behind a trusted HTTPS ingress with login rate limiting and two private PostgreSQL databases. Flyway applies the inventory and audit migrations at startup. Configure both JDBC URLs and credentials as shown in `service/src/main/resources/application.properties`. Add a rewrite before the SPA routes in `portal/vercel.json` from `/api/:path*` to `https://your-api-origin/api/:path*`.

## Photos and responsive layout

The desktop catalog uses a table. The mobile catalog uses cards and bottom navigation, with the same inventory, settings and permissions. A product has four photo slots: Front, Back, Detail and On model. Unfilled slots are allowed, and a legacy single photo appears in Front. Open a product's thumbnail to browse with a swipe, arrow buttons, keyboard arrows or the view selectors.

The API accepts an `images` object using `front`, `back`, `detail`, and `on-model` as keys. Each value is the ID returned by a separate image upload. Each upload accepts up to 4 MiB of PNG or JPEG data. See the catalog section for stored sizes. The API still accepts the older `image` field as the front view.

## Checks before merging

GitHub Actions provides the Build and Compose and browser tests workflows. Build compiles the React/TypeScript portal and verifies the Java/Kotlin service. Compose builds Docker images, starts Nginx and both databases, and runs Playwright against the HTTPS deployment. The desktop project also tests API permissions, CSRF, filters, duplicates, image compatibility, concurrent edits, audit, and rollback.

To protect the production branch, require these seven check names on the production branch: `Portal compile`, `Service compile`, `Compose / desktop`, `Compose / iphone`, `Compose / android`, `Compose / team`, and `Compose / statistics`. Connect Vercel's production branch to that protected branch. The workflows validate changes without supplying any production deployment credentials.

To run the browser suite locally, use a disposable Compose installation:

```sh
set -a
. ./.env
set +a
npm --prefix portal ci
cd portal
npx playwright install chromium webkit
npm test -- --project=desktop
```

Run the `iphone` and `android` profiles separately. The CI matrix starts a fresh stack per profile, keeping each below the login rate limit. The iPhone profile uses WebKit by default. Where WebKit cannot run, `IPHONE_CHROMIUM=1` checks the iPhone layout in Chromium.

Use `TEST_URL` for another local test endpoint. Tests create products and employees, so run them only against disposable data.

## Team workflow, identity and reports

Create employee accounts as an administrator in Settings. Each employee can sign in from both a phone and a computer using the same credentials and deployment URL. Each browser keeps its own session. The inventory is shared. Use Activity or `GET /api/audit?user=USERNAME` to filter by the employee who confirmed an inventory change. The employee UUID works as the filter value too.

A UUID identifies a product throughout edits and restoration. Two active products cannot share a normalized SKU or the same name, category, color and size. After an administrator archives a product, a new record may reuse its name and SKU, with a new UUID. The archived UUID stays in Activity. A restore whose SKU or variant is now occupied returns a conflict.

Product rows and mobile cards display the creation date in Ecuador mainland time (UTC−5). Select the name to see the full UUID, observations and photos, and to write a comment, edit your own comment, or assign a task. Work includes personal notifications, task completion and approval decisions. Managers request archive or outbound stock from the product. Administrators can approve or reject from Work. A request is bound to the product version at submission and must be resubmitted if the product has since changed.

The PDF and Excel buttons export the current catalog filters, independent of pagination. Reports include SKU, UUID, size, color, inventory, delivery status, UTC−5 creation time and observations. Each export supports up to 2,000 matching products. The API route is `GET /api/export?format=pdf` or `format=xlsx`.

## Ecuador electronic invoicing

Inventory reports and fiscal documents have separate numbering and lifecycles. See [SRI integration requirements](ops/sri.md) before connecting issuance to inventory.

Administrators can use Billing to create or edit an internal invoice draft using inventory item snapshots, buyer data, quantity, prices, an explicit tax percentage and payment method. Draft PDFs have an internal reference and a conspicuous draft label. Drafts leave product stock untouched. Use the separate SRI workflow for a fiscal sequence, the authorized XML and RIDE.

## Catalog size and input validation

The catalog pages results on the server and loads lightweight thumbnails. Full images remain available in the gallery. New uploads are stored as optimized JPEGs up to 1,600 pixels on the longest side and 256 KiB. The catalog thumbnail is at most 320 pixels and 16 KiB. JPEG orientation is applied before metadata is stripped, and transparent areas use a white background. Identical optimized photos share one record. Existing photos retain their IDs, content and format. The inventory database requires PostgreSQL's [pg_trgm extension](https://www.postgresql.org/docs/17/pgtrgm.html) for indexed text search. In a managed database, enable it if the application role cannot create extensions.

New product data and staff text use Unicode compatibility normalization before validation. Latin letters, accents, ñ, standard digits and visible punctuation are supported. Other alphabets and invisible characters are rejected. The SKU is stored in uppercase using ASCII letters, digits, dots, underscores or hyphens. Password handling is separate. PostgreSQL unique indexes still guard simultaneous writes. Existing data is preserved and canonical duplicate checks also match older records with decomposed accents.

Scale checks use a disposable PostgreSQL database containing 30,000 synthetic catalog rows. In the local run, 400 HTTPS requests with eight concurrent readers measured p95 of 69 ms for the first page, 78 ms for page 3,000, 65 ms for a SKU search, and 94 ms for category/color filtering with stock sorting. Image storage and Internet latency are outside that measurement. Inventory PDF and Excel reports retain the 2,000-row limit per export.

In a local upload test, four sample clothing photos used 9.25 MiB before import and 0.65 MiB after optimization, including thumbnails. At the per-photo caps, 120,000 distinct new photos would use about 31.1 GiB for JPEG data, plus database overhead and backups. The typical size depends on image detail and dimensions.

## Portable catalog and account hardening

Flyway tracks independent migration histories for inventory and audit. A database from before Flyway receives baseline 0 and the first idempotent migrations before the new account schema is applied. The Compose team job starts from the legacy schema and verifies the in-place upgrade. Deploy the same migration history to each environment. Test an upgrade on a restored backup before production. Existing application sessions expire when moving from the in-memory store to PostgreSQL. Do not mix service versions with incompatible session classes during a rollout.

The authenticated employee can edit their own name, login, phone, address and profile photo in Settings. Phone, address and photo are optional and visible only to that employee. Profile changes use a version check and an atomic row update. There is a 10-second cooldown between saves and a 24-hour cooldown between username changes. Renaming requires the current password, preserves the UUID and invalidates existing sessions. Former usernames stay reserved for the original owner. The centralized rate limits and form trap supplement request parsing bounds and proxy rules. Passwords are never put in catalog transfers.

Administrators can download an NDJSON catalog using Settings or `GET /api/catalog-transfer`. Version 1 starts with a format record followed by one product per line, including stable UUIDs, versions, timestamps, archived status, custom attributes and image references. The stream uses a database cursor. Fetch media through the authenticated image API before switching deployments. This transfer is for catalog data. Use separate PostgreSQL backups for accounts, work, invoices, media and audit. A NoSQL destination would need its own importer, uniqueness constraints and versioned writes before cutover.

For other applications, reuse the HTTPS API and its documented contracts. For employee lists, use `q` for search, `limit` for page size and the last username as `after`; names and login names have search indexes. Reusing the same sign-in across independent apps requires an identity provider and scoped access. Shared sessions allow multiple replicas of this service, but production capacity at millions of users depends on the amount of concurrent traffic and the datastore, ingress and operational setup.

A local PostgreSQL check with one million synthetic employee rows confirmed indexed point lookups, 50-row cursor pages and selective directory searches. This verifies query plans at that data volume. The session and rate-limit integration check used two JVM instances against the same migrated databases. End-to-end capacity for production traffic must be measured separately.

## Sales statistics and accessibility

On a product, use **Record sale** to submit a quantity and a receipt or transaction reference. Each product accepts a reference once unless the request was rejected. More than one different sale can be pending for the same SKU. Approval checks the stock available at that moment. An administrator approves it in **Work**. Approval subtracts stock and records the sale in one transaction. Transfers and invoice drafts do not enter the rankings. Administrators can reverse approved sales from **Activity**, which restores stock and updates the statistics. A repeated approval cannot record twice.

**Statistics** shows daily unit sales, best-selling variants and active variants without a sale over 7, 30 or 90 calendar days in mainland Ecuador time. Confirmed sales produce a PostgreSQL notification and an authenticated event stream pushes an invalidation so open dashboards can retrieve a fresh snapshot. If a proxy drops the stream, the dashboard reconnects and polls every 20 seconds. Verify event streaming on the intended external host before production.

**Settings → Accessibility** stores a local browser preference for original colors, black on white or white on black. The chart supports pointer tooltips and keyboard navigation, with daily values in a table. The charting library is [Recharts](https://github.com/recharts/recharts), an MIT-licensed dependency with approximately 28,000 stars and more than 500 contributor records when checked. It loads only when Statistics is opened. The Compose statistics job verifies trends, permissions, approvals, reversal, live updates and display preferences.
