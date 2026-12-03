# D1 production enable runbook

One-time cutover from SQLite sessions to D1. Run every step by hand; nothing in
this document is executed by an agent. The order is a hard requirement (see
`app/d1-projects-notes.md`): enabling backup before the owner mappings are
imported and `MELODIFY_SESSION_BACKEND=d1` is live orphans every new backup.
Stop at the first failed check. Each step starts from the repository root
(`D:\Melodify-deploy`).

Resumable multi-store account deletion (with periodic retry and pending-deletion
login blocking) is implemented and reviewed. Still verify each step below by
hand before enabling the production flags.

## 0. Prerequisites

- Node 20+ and `npx wrangler@4 login`; `npx wrangler@4 whoami` prints the
  account ID (32 hex characters) — keep it for `MELODIFY_D1_ACCOUNT_ID`.
- Cloudflare API token for Render: My Profile → API Tokens → Create Custom
  Token → Permissions `Account` / `D1` / `Edit`, Account Resources = that
  account. After step 1, edit the token's D1 resource to **Only select** →
  database `melodify`, so it can only touch this database.
  (Create the token after step 1 if the dashboard cannot scope to a database
  that does not exist yet.)
- Store the token only in Render (step 5) and, for step 4, in local shell
  environment variables. Never commit it, never print it, and clear it from the
  shell after step 4.
- `npx wrangler@4 d1` commands run from `app/` (where `wrangler.jsonc` lives)
  unless a step says otherwise.

## 1. Create the database and add the binding

```powershell
cd app
npx wrangler@4 d1 create melodify
```

Success: the output prints the new `database_id` (a UUID), and
`npx wrangler@4 d1 list` shows `melodify`.

Add to `app/wrangler.jsonc` (keep the existing keys):

```jsonc
  "d1_databases": [
    {
      "binding": "MELODIFY_DB",
      "database_name": "melodify",
      "database_id": "<uuid from d1 create>"
    }
  ],
```

Success: `npx wrangler@4 d1 info melodify` returns the same name and ID.

Rollback: remove the `d1_databases` block, then `npx wrangler@4 d1 delete melodify`
(only while the database is empty).

## 2. Apply both schemas remotely

```powershell
cd app
npx wrangler@4 d1 execute melodify --remote --file d1-projects-schema.sql
npx wrangler@4 d1 execute melodify --remote --file ../worker/melodify/d1_session_schema.sql
```

Wrangler asks for confirmation before touching the remote database; add `-y` to
skip the prompt.

Success: this lists `auth_active_sessions`, `auth_members`,
`private_project_rate_limits`, `private_project_snapshots`:

```powershell
npx wrangler@4 d1 execute melodify --remote --command "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
```

Rollback: drop the four tables only if no real data exists yet; otherwise use
time-travel (step 7). Dropping tables is destructive.

## 3. Import the legacy subject→owner mappings

The legacy mappings live in the API's `google_members` table inside the SQLite
file `<data dir>/jobs.sqlite` (default `.data/jobs.sqlite`; on Render
`/opt/render/project/src/.data/jobs.sqlite` unless the disk path is overridden).
Copy that file off Render first, then run the export locally:

```powershell
cd worker
python -m melodify.d1_migrate --db <legacy jobs.sqlite> --out mapping.sql --dry-run
python -m melodify.d1_migrate --db <legacy jobs.sqlite> --out mapping.sql
```

(`python` may be any 3.10+ interpreter here; the tool uses only the standard
library.)

Both runs print `rows`, `written`, `invalid`, `duplicates`. Success: exit code
0, `invalid: 0`, `duplicates: 0`, and `written` equals `rows`. Any invalid or
duplicate row must be resolved first (a duplicate owner violates the unique
constraint and the import will fail). The dry run writes nothing; the real run
writes one `INSERT ... ON CONFLICT(subject) DO NOTHING` per mapping, so
re-running the import is safe.

Apply it, then verify:

```powershell
cd ../app
npx wrangler@4 d1 execute melodify --remote --file ../worker/mapping.sql
npx wrangler@4 d1 execute melodify --remote --command "SELECT COUNT(*) FROM auth_members"
npx wrangler@4 d1 execute melodify --remote --command "SELECT subject, owner FROM auth_members WHERE subject='<known subject>'"
```

Success: the count equals `SELECT COUNT(*) FROM google_members` on the legacy
file, and every spot-checked `owner` is byte-identical to the legacy
`google_members.owner`. Only accounts with no legacy row may get the
`google:<subject>` owner.

Rollback: `DELETE FROM auth_members;` — only before step 5. After the session
switch, delete only the rows this import added and re-run it after fixing.

## 4. Verify REST batch atomicity against real D1

```powershell
cd worker
$env:MELODIFY_D1_ACCOUNT_ID="<account id>"
$env:MELODIFY_D1_DATABASE_ID="<database id>"
$env:MELODIFY_D1_TOKEN="<scoped token>"
.venv\Scripts\python.exe scripts\d1_batch_check.py
Remove-Item Env:MELODIFY_D1_TOKEN
```

The script inserts a duplicate primary key in one batch and then checks whether
the first insert survived.

Success: `PASS: batch is atomic`, exit code 0.

- `FAIL: batch not atomic` (exit 1): stop. D1 kept a write from a failed batch;
  do not enable anything until this is explained.
- Exit 2: configuration or network error (bad IDs, token, scope, or
  connectivity). Fix and rerun.

Rollback: none needed; the script drops `d1_batch_check_tmp` in a `finally`
block. If it warns that the drop failed:
`npx wrangler@4 d1 execute melodify --remote --command "DROP TABLE IF EXISTS d1_batch_check_tmp"`.

## 5. Switch Render sessions to D1

First record the current owner for a test account — this value must not change.
Sign in, then run this in the browser console on the app origin:

```js
const me = await (await fetch('/api/auth/me', { credentials: 'include' })).json();
const id = await (await fetch('/api/auth/storage-identity', { credentials: 'include', headers: { 'X-Melodify-Session': me.session_id } })).json();
console.log(id.owner);
```

Save the printed owner. Then set on the Render service (Environment):

```text
MELODIFY_SESSION_BACKEND=d1
MELODIFY_D1_ACCOUNT_ID=<account id>
MELODIFY_D1_DATABASE_ID=<database id>
MELODIFY_D1_TOKEN=<scoped token>   # secret
```

Deploy Render (Manual Deploy → Deploy latest commit, or push).

Success: the service starts (startup fails closed with
`session registry unavailable` if D1 or the schema is unreachable), then sign in
again and rerun the snippet: `owner` is byte-identical to the recorded value and
`kind` is `"cookie"`.

Note: every existing session is rejected because the D1 ledger has no rows for
them. All users must sign in again — expected, not an incident.

Rollback: set `MELODIFY_SESSION_BACKEND=sqlite` (leave the D1 vars) and redeploy
Render. SQLite sessions on the disk are intact; users who signed in under D1
sign in again.

## 6. Enable the private-projects route and app backup

Only after step 5 passes with an unchanged owner.

1. Add to `app/wrangler.jsonc` (keep the existing keys):

   ```jsonc
     "vars": {
       "MELODIFY_PRIVATE_PROJECTS_ENABLED": "true",
       "MELODIFY_BROWSER_ORIGIN": "https://<exact site origin>"
     },
   ```

   `MELODIFY_BROWSER_ORIGIN` must be the exact browser `Origin` — scheme + host,
   no trailing slash, e.g. the Worker custom domain or
   `https://melodify.<account>.workers.dev`.

2. Rebuild the web app with the flag baked in:

   ```powershell
   cd app
   $env:EXPO_PUBLIC_MELODIFY_CLOUD_BACKUP="true"
   npm run export:web
   ```

3. Deploy the Worker (binding + vars + fresh `dist` in one deploy):

   ```powershell
   npx wrangler@4 deploy
   ```

Success:

```powershell
curl.exe -i -X OPTIONS https://<site>/api/private-projects -H "Origin: https://<site>"
```

returns `204` with `Access-Control-Allow-Origin`; a wrong or missing origin
returns `403`, and the flag off returns `503`. In the app, the backup controls
appear and backing up a small project returns `200`; `GET` returns the same
revision.

Rollback: set `MELODIFY_PRIVATE_PROJECTS_ENABLED` to `"false"` (or remove the
`vars` block), redeploy the Worker, and rebuild/redeploy the app without
`EXPO_PUBLIC_MELODIFY_CLOUD_BACKUP`. The route returns 503, the app hides
backup, and D1 snapshots are kept and readable after re-enabling.

## 7. Rollback reference

| Step | Rollback | Notes |
| --- | --- | --- |
| 1 | Remove the binding; `d1 delete melodify` | Irreversible; empty database only |
| 2 | Drop the four tables | Only before any real data |
| 3 | `DELETE FROM auth_members;` | Only before step 5 |
| 4 | Nothing | Script drops its own table |
| 5 | `MELODIFY_SESSION_BACKEND=sqlite`, redeploy Render | D1 rows stay; no loss on the Render disk |
| 6 | Flags off, redeploy Worker and app | D1 backups stay |

D1 time-travel (for steps 2–3 or any bad remote write). `info` shows the current
bookmark and valid restore points; a restore is itself a write, so take a
bookmark before experimenting:

```powershell
cd app
npx wrangler@4 d1 time-travel info melodify
npx wrangler@4 d1 time-travel restore melodify --timestamp <unix seconds>
```

Restore affects the whole database and is limited to Cloudflare's retention
window. Prefer rolling back the session backend (step 5) and the flags (step 6)
before restoring data.
