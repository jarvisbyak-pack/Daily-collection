# AK Pack Fitness — Daily Collection

A framework-free, modular daily collection application backed by Supabase PostgreSQL and Supabase Auth. The browser keeps a local offline cache; authenticated changes synchronize to the shared gym workspace.

## Application structure

- `index.html` — document shell and global overlays
- `styles.css` — shared styling, authentication and migration screens
- `views/` — modular application tabs
- `js/bootstrap.js` — Supabase authentication gate and view loader
- `js/supabase-auth.js` — Supabase client, sign-in and profile lookup
- `js/supabase-sync.js` — relational data loading, merge, offline cache and synchronization
- `js/fresh-app.js` — existing collection workflows, rendering and local cache
- `supabase/migrations/` — database changes made for this integration
- `backend/Code.gs` — legacy Google Apps Script source retained for rollback only

## Supabase configuration

The application uses the existing AK Pack Fitness Supabase project:

- Project reference: `famvsphhxnhpkpuwbksq`
- Gym ID: `28d5ad98-3bad-48fd-833c-239a8e215a64`
- Browser client: Supabase JS `2.121.0`
- Authentication: Supabase Auth email/password
- Database: Supabase PostgreSQL with Row Level Security

`js/supabase-auth.js` contains the project URL and **publishable** key. A publishable key is intended for browser use; never place a service-role key, database password, or other secret in this repository.

The owner invitation was sent to `gainethics@gmail.com`. The owner must accept the invitation and complete password setup before signing in.

## Data synchronization and migration

The application maps its existing screens to the normalized Supabase tables:

- Members → `clients` and `memberships`
- Collections → `payments`
- Trainers → `trainers`
- PT clients → `pt_clients`
- Trainer advances → `trainer_advances`
- Cash handovers → `cash_handovers`
- Day closing → `daily_closings`
- Settings → `gym_settings`
- Activity → `activity_logs`

On first sign-in, if this browser already has local records, the app presents an explicit merge choice. Matching membership rows are paired one-to-one; repeated source membership IDs are not treated as duplicates. The user can also download a local JSON backup before choosing the cloud workspace.

Subsequent changes are synchronized incrementally. The local cache is retained for offline continuity. Deleted records are archived with `deleted_at` or inactive status rather than physically removed from the database. Backup restore merges records into the current cloud workspace instead of replacing it.

## Legacy Google Apps Script

The Google Apps Script source remains in `backend/Code.gs` for rollback/reference only. It is no longer the active cloud-sync path. Do not deploy it or configure a second cloud sync endpoint while Supabase is active.

## Running and deployment

This is a static site with native ES modules. No bundler is required. It must be served over HTTPS or a local web server; do not open `index.html` as a `file://` URL.

The Supabase client library is loaded from the pinned jsDelivr ES module URL. The deployed origin must be present in Supabase Auth's allowed redirect URL list so invitation links can return to the application.

## Verification

Run JavaScript syntax checks:

```sh
node --check js/bootstrap.js
node --check js/fresh-app.js
node --check js/supabase-auth.js
node --check js/supabase-sync.js
```

Do not merge this feature branch into `main` until the owner invitation is accepted and authenticated browser testing passes. Spacefast automatically deploys production from `main`.
