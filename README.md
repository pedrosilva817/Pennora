# Pennora

A personal finance Progressive Web App: expenses, income, budgets, debts, a home-build tracker and an investment portfolio with live quotes. It runs entirely on Cloudflare's free tier, works offline and syncs between phone and desktop.

The interface is in European Portuguese.

## Features

### Everyday money
- **Movements**: expenses, income and transfers to investments. Each has a category, a date and an optional note.
- **Filters**: by month (with previous/next stepping), by type, by category and by free-text search.
- **Categories**: you can create, rename and reorder your own. Each one has a fixed colour and an icon, picked from a built-in set or suggested automatically from the name.
- **Recurring entries**: mark a movement as "repeat every month" and the app adds it automatically.
- **Summary**: any month (previous/next stepping), with its income, expenses, amount invested and balance, a six-month bar chart, spending by category as a ring or bars, and the daily average.
- **Statement import**: reads bank statements (CSV, Excel, PDF) on the device, so the file is never uploaded. Movements are categorised automatically and you review them before saving.

### Investments
- Portfolio of ETFs, stocks, crypto and bonds, with prices converted to EUR automatically.
- Tracks the average buy price across purchases. "Register new purchase" recalculates it.
- **Per-asset charts**:
  - intraday and multi-period ranges;
  - drag a span on the chart to zoom into it;
  - a hover readout with date and value;
  - a market-open indicator.
- **Portfolio evolution**: daily value rebuilt from each purchase and historical closing prices.
- Allocation pie chart; on small screens, tickers are shown instead of full names.

### Home build and debts
- **Construção**: a dedicated ledger for a house build, separate from everyday movements, with expenses by supplier and category, a category filter and an optional overall budget.
- **Debts**: balance, payment history and pace-to-payoff projections, with several visualisations.

### Accounts and privacy
- Username and password login, with an optional "keep me signed in for 30 days".
- One owner. There is no sign-up, and the database itself refuses a second owner.
- **Shared home build**: the owner can give one other person their own login that sees and edits only the home-build tracker. The server refuses them everything else.
- Change your password from the account menu. A password change signs out every other session.
- **Privacy mode**: the eye icon hides every amount on screen.
- Light and dark themes.
- JSON backup export and import.

### Offline first
- Data is cached locally in IndexedDB. Changes made offline are queued and sent when the connection returns.
- A service worker caches the app shell, so it opens instantly and can be installed on a phone like a native app.

### Bank sync (optional)
- Read-only connection to a bank account through a regulated PSD2 aggregator. It imports balances and movements without downloading statements.
- There is no payment code anywhere: the app can only read account information.

## Architecture

| Part | Location | What it does |
|---|---|---|
| Front end | `public/` | Plain HTML, CSS and JavaScript, with no build step. `db.js` is the local IndexedDB store and the offline queue; `sync.js` handles sync and sessions; `evo.js` draws the portfolio evolution; `extrato.js` parses statements on the device. |
| API | `functions/api/` | Cloudflare Pages Functions: auth, data, operations, quotes, history, intraday, search and bank sync. |
| Shared server code | `lib/` | Password hashing and sessions (`auth.js`), brute-force protection (`guard.js`), per-account storage rules (`store.js`), market data (`quotes.js`), bank aggregator client (`eb.js`). |
| Database | `migrations/` | Cloudflare D1 (SQLite). Items are stored as JSON documents, scoped to an account. |
| Legacy single-page build | `online/` | An older self-contained version, built from `public/` with `npm run online`. |

### Security model
- **Passwords**:
  - hashed with PBKDF2-SHA256 and a per-user salt;
  - the same error message is returned whether the username or the password is wrong;
  - a dummy hash is checked even for unknown users, to avoid timing leaks.
- **Sessions**:
  - an HMAC-signed, `HttpOnly`, `Secure`, `SameSite=Strict` cookie;
  - each session carries a generation counter, so one password change revokes every session.
- **Isolation**:
  - every database query is filtered by the account of the session user;
  - the guest login is limited on the server to an allow-list of routes and to home-build items, and is stored apart from the owner so that older deployments cannot sign it in;
  - the client also sends its expected account, and a mismatch makes the device wipe its local copy.
- **Abuse limits**:
  - per-IP and global rate limits on login, with growing lockouts;
  - per-account caps on item count and storage size.
- **Headers**:
  - a strict Content-Security-Policy that allows only the app's own scripts;
  - no framing allowed, and `nosniff`.
- **Secrets**: all of them live in Cloudflare environment secrets and never in the repository. Local development uses `.dev.vars`, which is git-ignored and holds only test values.

### Market data
Quotes come from a public, unofficial market-chart endpoint and are cached server-side for a few minutes. If it stops working, only `lib/quotes.js` needs to change. Tickers follow Yahoo-style symbols, for example `VWCE.DE`, `IWDA.AS`, `AAPL` and `BTC-EUR`.

## Running locally

Requires Node.js 18 or later.

```sh
npm install
npm run db:local     # apply migrations to the local D1
npm run dev          # http://localhost:8788
```

Create a `.dev.vars` file with local-only values:

```
SESSION_SECRET=<any long random string>
APP_USER=<your username>
APP_PASSWORD=<your password>
```

Then open the app and sign in with those values. The first sign-in creates the only user, storing just a hash of the password.

On Windows, if you get `SQLITE_CANTOPEN`, the folder path is too long. Add `-- --persist-to <short path>` to both `db:local` and `dev`.

## Deploying to Cloudflare

One-time setup:

```sh
npx wrangler login
npx wrangler d1 create <db-name>                 # put the database_id in wrangler.toml
npm run db:remote
npx wrangler pages project create <project> --production-branch main
npx wrangler pages secret put SESSION_SECRET --project-name <project>
npx wrangler pages secret put APP_USER --project-name <project>
npx wrangler pages secret put APP_PASSWORD --project-name <project>   # delete it after the first sign-in
```

Optional secrets for bank sync: `EB_APP` and `EB_KEY`. Set them from a folder outside the project, so no key file ever sits in the repository.

After each change, bump the cache version in `public/sw.js`, so installed apps pick up the update, and run:

```sh
npm run deploy
```

## License

Private project. All rights reserved.
