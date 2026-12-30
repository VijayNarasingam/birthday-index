# The Birthday Index

A tiny birthday password vault. Type a day and month — if that birthday is filed in the index, the matching Instagram ID unlocks.

- **Password** = the birthday (day + month only; the year is ignored)
- **Result** = the Instagram handle filed under that date, with **Open Instagram** and **Copy ID**
- Works on phones and desktop, keyboard friendly, fonts self-hosted
- Every valid lookup (date + found / not found + time) is saved to a Neon Postgres database
- A private admin panel at `/admin` shows the saved lookups

## Files

| File | What it is |
| --- | --- |
| `index.html` | Page markup |
| `styles.css` | All styling (fonts live in `fonts/`) |
| `app.js` | Form handling, stamp animation, copy button, sends each lookup to the API |
| `lookup.js` | Pure date validation + lookup logic (browser, Node, and server) |
| `data.js` | **Generated** from the Excel sheet — don't edit by hand |
| `server.js` | Local Node HTTP server: static site + API + admin pages |
| `lib/app.js` | Shared API + admin page logic (used by `server.js` and `api/`) |
| `lib/db.js` | Postgres pool and table setup (Neon) |
| `api/lookup.js`, `api/admin/*.js` | Vercel serverless functions for `/api/*` routes |
| `api/admin-page.js` | Vercel serverless function for `/admin` |
| `vercel.json` | Vercel rewrites for `/admin` and function file includes |
| `.vercelignore` | Files not uploaded to Vercel (server.js, scripts, tests, .env) |
| `admin-login.html`, `admin-login.js` | Admin login page (shown at `/admin` without a session) |
| `admin.html`, `admin.js`, `admin.css` | Admin dashboard (lookups table, filters, sort, top-dates chart) |
| `scripts/build_index.py` | Reads `date_month_id.xlsx` → writes `data.js` |
| `scripts/test_lookup.js` | Checks every Excel row and edge cases |
| `tests/api.test.js` | API + admin integration tests (uses the real database) |
| `fonts/` | Self-hosted Fraunces, Courier Prime, Archivo (latin subset, woff2) |
| `.env.example` | Template for secrets — copy to `.env` and fill in |

## Run locally

1. Copy `.env.example` to `.env` and set:
   - `DATABASE_URL` — Neon connection string for the `birthday-index` project
   - `ADMIN_PASSWORD` — a long random password for `/admin`
2. Install dependencies and start:

   ```powershell
   npm install
   npm start
   ```

3. Open <http://127.0.0.1:5517> for the site and <http://127.0.0.1:5517/admin> for the admin panel.

The server creates the `lookups` table automatically on first start.

## Database

Neon Postgres, project `birthday-index`, database `neondb`, table `lookups`:

| Column | Type | Meaning |
| --- | --- | --- |
| `id` | BIGSERIAL | Primary key |
| `day` | SMALLINT | Day typed by the user (1–31) |
| `month` | SMALLINT | Month typed by the user (1–12) |
| `found` | BOOLEAN | True if that date has an ID in the index |
| `looked_up_at` | TIMESTAMPTZ | Time of the lookup (default now) |
| `source` | TEXT | Where the lookup came from (`web`) |
| `session_id` | TEXT | Random anonymous browser id (cookie `bi_sid`) |

Only valid real dates are saved. Invalid input (like 31 April) is rejected and not saved. The server decides `found` from its own copy of the index; it never trusts a `found` value from the browser.

## API

- `POST /api/lookup` with JSON `{ "day": 17, "month": 10 }` → `204`. Saves the lookup. Public.
- `POST /api/admin/login` with JSON `{ "password": "..." }` → sets an HttpOnly signed session cookie.
- `POST /api/admin/logout` → clears the session cookie.
- `GET /api/admin/lookups?day=&month=&found=yes|no&sort=newest|oldest|date&limit=&offset=` → list + total. Requires admin session.
- `GET /api/admin/stats` → summary counts + top dates + last 14 days. Requires admin session.

Admin APIs return `401` without a valid session. The admin pages send `noindex`, and `robots.txt` blocks `/admin` and `/api/`.

**Privacy note:** the birthday-to-Instagram-ID index itself (`data.js`) is still public in the browser, as before. Only the lookup history is private and admin-only.

## Update the birthdays

1. Edit `date_month_id.xlsx` (columns `Date | Month | ID`, row 1 = headers). Put the ID without `@`.
2. Rebuild `data.js`:

   ```powershell
   python scripts/build_index.py
   ```

   The script looks for `date_month_id.xlsx` in this folder first, then one level up (`E:\opencode\date_month_id.xlsx`). To point somewhere else:

   ```powershell
   python scripts/build_index.py --xlsx "D:\path\to\date_month_id.xlsx"
   ```

3. Restart the server (it loads `data.js` at startup), then refresh the page.
4. Optional sanity check:

   ```powershell
   node scripts/test_lookup.js
   ```

Rules in the Excel:

- Only the **day + month** from the Date column are used. The year is ignored on purpose.
- `29 February` is valid (no year involved). `31 April`, `30 February` and similar are rejected before lookup.
- The script stops with the row number if it finds a duplicate day+month, a Month name that disagrees with the Date, or an ID that isn't a valid Instagram username (letters, numbers, periods, underscores; max 30).

## Deploy (Vercel)

The API runs as Vercel functions in `api/`. Static files are served as-is. Set these Production environment variables in the Vercel project:

- `DATABASE_URL` — Neon connection string for the `birthday-index` project
- `ADMIN_PASSWORD` — admin password for `/admin`

Do not deploy `.env`; it is ignored and not committed.

## Tests

```powershell
npm test                  # API + admin integration tests (writes and cleans up test rows)
node scripts/test_lookup.js   # lookup logic and data checks
```

## Good to know

- One birthday per visit: after a handle unlocks, refresh the page (F5) to look up another one.
- The page works offline except lookup saving, the "Open Instagram" link, and the Instagram profile itself.
- Nothing else is stored on the user's side: no localStorage, no analytics. Only the anonymous `bi_sid` cookie for grouping lookups, and the admin session cookie after login.
- Users never see lookup history or admin data. Only their own result appears on the page.
