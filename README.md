# PitCrew

PitCrew is a Testnet-only conditional ALGO transfer application. The backend watches market conditions and records intents; a user must still review and sign every payment in their wallet. It is not an autonomous trading, swap, or custody application.

## Project layout and stack

- `projects/Pitcrew-frontend`: React, TypeScript, Vite, TxnLab wallets, Pera Wallet, deployed on Vercel.
- `projects/Pitcrew-backend`: Express, Socket.IO, Prisma, PostgreSQL, Algorand Testnet, deployed as a persistent Render service.
- `projects/Pitcrew-contracts`: AlgoKit / Algorand Python smart-contract project. It is not part of the current intent payment lifecycle; existing contracts are retained unchanged.
- `render.yaml`: Render Blueprint for the backend.
- `projects/Pitcrew-frontend/vercel.json`: Vercel SPA routing and build output settings.

## Local development

Use Node.js 22 and npm. The backend pins Node 22 for Render so it does not silently move to a new major Node release. Open two PowerShell terminals from the repository root.

### Backend

```powershell
cd projects/Pitcrew-backend
Copy-Item .env.example .env
# Edit .env and provide your own Neon pooled and direct PostgreSQL connection strings.
npm ci
npm run db:validate
npm run db:deploy
npm run build
npm start
```

The local API listens on `http://localhost:3001`. Its `/health` endpoint must return `ok: true` and `db: "up"`.

### Frontend

```powershell
cd projects/Pitcrew-frontend
Copy-Item .env.example .env
npm ci
npm run dev
```

Open `http://localhost:5173`. The local `.env.example` uses localhost only for development. A production build requires an explicit HTTPS `VITE_BACKEND_URL`; missing, insecure, or localhost production values stop the build.

## Environment variables

### Render backend

Set backend variables in the Render dashboard. Secrets belong only in Render's environment settings or ignored local `.env` files.

| Variable | Required | Configuration |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Neon pooled PostgreSQL URL for runtime queries. Its host must contain `-pooler.` and its TLS mode must be enabled. |
| `DIRECT_URL` | Yes | Neon direct, non-pooled PostgreSQL URL for Prisma migrations. It must target the same project, database, and role as `DATABASE_URL`. |
| `NODE_ENV` | Yes | `production`. |
| `ALLOWED_ORIGINS` | Yes | Exact HTTPS frontend origins, comma-separated; no wildcard or path. Example: `https://your-existing-vercel-domain.example`. |
| `PORT` | Render-managed | Render supplies the port; do not hard-code it in production. |
| `TRUST_PROXY` | Recommended | `1` when using Render's trusted proxy; otherwise `0`. |
| `AUTH_SESSION_TTL_MS` | Optional | Defaults to `3600000`; accepted range is 60000–86400000. Authentication remains mandatory. |
| `ALGOD_SERVER` | Optional | Defaults to `https://testnet-api.algonode.cloud`; production requires HTTPS and the server verifies Testnet genesis. |
| `ALGOD_TOKEN` | Optional | Server-only API token if the chosen Algod provider requires one. |
| `ALGOD_PORT` | Optional | Server-only Algod port; usually omit with the hosted HTTPS endpoint. |
| `COINGECKO_API_KEY` | Optional | Server-only CoinGecko demo key. |
| `TEST_DATABASE_URL` | Tests only | Disposable local PostgreSQL database named `pitcrew_test`. Never use Neon or production. |
| `TEST_INDEXER_URL`, `TEST_PRICE_URL` | Tests only | Local mock URLs used by integration tests; do not configure on Render. |

Use Neon's **pooled** connection string (hostname includes `-pooler.`) for `DATABASE_URL`. Use the **direct** connection string (hostname excludes `-pooler.`) for `DIRECT_URL`. Both must point to the same Neon branch, database, and role and preserve Neon's TLS query parameters. In Render, set the value to the URI itself; surrounding single or double quotes are accepted, but special characters in the username or password must be percent-encoded (for example, `@` as `%40`). Prisma schema declares `url = env("DATABASE_URL")` and `directUrl = env("DIRECT_URL")`.

### Vercel frontend

Set these in Vercel for Production; set them for Preview only if previews should access the configured backend.

| Variable | Value |
| --- | --- |
| `VITE_BACKEND_URL` | Required HTTPS Render API origin, e.g. `https://your-existing-render-service.example`. No path, query, credentials, or trailing slash. |
| `VITE_ALGOD_NETWORK` | `testnet` |
| `VITE_ALGOD_SERVER` | `https://testnet-api.algonode.cloud` |
| `VITE_INDEXER_SERVER` | `https://testnet-idx.algonode.cloud` |

Every `VITE_` variable is public browser code. Never put a database URL, API key, wallet secret, or other credential in a frontend variable. Keep the existing production Vercel and Render domains; configure them through the dashboards instead of committing URLs.

## Deployment configuration

### Render

Use the repository's root `render.yaml` Blueprint or configure a persistent Node web service manually:

| Setting | Value |
| --- | --- |
| Root directory | `projects/Pitcrew-backend` |
| Runtime | Node 22 |
| Build command | `npm ci --include=dev && npm run build` |
| Pre-deploy command | `npm run db:deploy` |
| Start command | `npm start` |
| Health check path | `/health` |

Render supplies `PORT`. The pre-deploy migration uses `DIRECT_URL`; migrations are additive/transformative and never run a database reset. Start with one service instance because rate limits and Socket.IO rooms are process-local. Review service pricing and plan behavior before deployment; a sleeping service cannot monitor continuously.

The API connects to PostgreSQL before listening. Startup validation rejects invalid PostgreSQL URLs, mismatched Neon pooled/direct endpoints, missing TLS in production, unsafe CORS origins, invalid ports, and non-HTTPS production Algod URLs. `/health` executes `SELECT 1`; database failures return HTTP 503 with a safe response and log only the error class/code, never connection credentials.

### Vercel

Set the project root directory to `projects/Pitcrew-frontend`, use Vite, install with `npm ci`, build with `npm run build`, and publish `dist`. `vercel.json` supplies the SPA rewrite. Configure the existing production Render API origin as `VITE_BACKEND_URL`. Add the exact Vercel origin to Render's `ALLOWED_ORIGINS`, then redeploy as needed.

### Safely update the existing GitHub `main`

Keep the existing clone, Git repository, branch history, and deployment domains. Before a commit, inspect `git status --short`, `git diff --check`, and `git diff`; stage only intended source, tests, and documentation. Keep `.env`, `node_modules`, database files, and `dist` out of Git. Push with a normal `git push origin main` after review. Do not force-push, reset, replace `.git`, or copy an archive over the repository. This guide does not execute a commit or push for you.

## Authentication and transaction safety

- Wallet ownership verification is mandatory. A one-time challenge is a zero-amount, zero-fee self-payment proof; the backend verifies the exact signed bytes and the Testnet account key. Authentication proofs are never broadcast.
- A valid signature may authenticate a new Testnet address that Algod has not seen yet; the backend treats only an account-lookup 404 as “not created,” while other node errors fail closed. Existing rekeyed accounts remain rejected.
- Only standard single-key signing accounts are supported; rekeyed accounts, delegated/multisig signatures, and unsupported wallet signatures are rejected. Verify with a Pera Testnet wallet before using the flow; if Pera refuses the proof, stop and investigate rather than bypassing login or changing the proof to a payable transaction.
- Bearer sessions are kept in memory by the frontend and hashed in PostgreSQL. API routes and Socket.IO require an authenticated wallet session and are scoped to that wallet.
- The backend constructs and reserves an intent payment before asking for user approval. The wallet must approve the exact transaction. Signed bytes and transaction ID are persisted before submission; retries only rebroadcast the same signed transaction, and no new payment is constructed while the prior reservation could still settle.
- Transaction confirmation checks the reserved ID, sender, receiver, amount, Testnet genesis, note, transaction type, and disallowed close/rekey/group fields. Duplicate transaction IDs are prevented in the database.
- Price triggers require fresh market data. If price data is unavailable or stale, the backend does not create or trigger an intent from a fallback price.
- Keep Testnet only. Do not make real payments or launch on Mainnet without a separate review and explicit migration of the design.

## Root-cause findings and fixes

| Reported issue | Finding | Change |
| --- | --- | --- |
| Frontend contacted localhost in production | API services and Socket.IO each had their own localhost fallback, so an unset Vercel variable silently targeted the browser's localhost. | One shared backend origin now feeds HTTP and Socket.IO; localhost is development-only, and production builds reject missing, insecure, or local origins. |
| `/health` returned a generic 503 | The global error handler replaced database errors with a generic response, while the app started listening without first connecting to PostgreSQL. | Startup connects to PostgreSQL before listening. Readiness reports `db: "down"` and logs only safe error names/codes; database credentials and exception messages are not logged. |
| Wallet ownership verification failed | Auth checked Algod account data after verifying the signature. Algod returns 404 for a valid new/unfunded Testnet address, which previously blocked sign-in despite a valid ownership proof. | Only that 404 is treated as an account not yet created. Exact transaction signature verification is still mandatory, existing rekeyed accounts are still rejected, other Algod failures fail closed, and proofs are never broadcast. Live Pera compatibility still requires a Testnet test. |
| Neon connectivity uncertain | No Neon credentials were provided locally, so actual reachability cannot be established from this workspace. | Startup now validates PostgreSQL URLs, Neon pooled/direct pairing, and production TLS; the health endpoint executes a real `SELECT 1`. Test credentials are placeholders only. |
| Build/advisory warnings | The frontend used vulnerable old Vite/PostCSS versions, bundled Node polyfills including unused crypto/vm shims, and eagerly loaded all pages. | Updated Vite/PostCSS and compatible transitive dependencies, removed broad Node polyfills in favor of a small Buffer shim, lazy-loaded pages and transaction utilities, and split wallet bundles. npm audit reports no known issues; the production build no longer has a >1 MB chunk warning. |

## Backend API summary

Public endpoints:

- `GET /health`: service and database readiness.
- `GET /market/price`: latest market data and freshness state.

Authenticated endpoints:

- `POST /auth/challenge`, `POST /auth/verify`, `GET /auth/session`, `POST /auth/logout`.
- `GET /profile/settings/:walletAddress`, `PUT /profile/settings/:walletAddress`.
- `POST /intents`, `GET /intents/:userAddress`, `GET /intents/:userAddress/search`, `GET /intent/:id`.
- `POST /intents/:id/cancel`.
- `POST /intents/:id/prepare-execution`, `POST /intents/:id/submit-execution`, `POST /intents/:id/confirm-execution`.

There is no client-controlled intent status mutation route. Authenticated Socket.IO events are delivered to wallet-scoped rooms.

## Database migrations and existing data

Back up existing data and test migrations on an isolated Neon branch or disposable PostgreSQL database before deploying to a retained database. `npm run db:validate` checks the Prisma schema; `npm run db:deploy` applies checked-in migrations without resetting the database.

The security migration converts legacy floating-point amounts to integer microALGO, calculates exact target prices, cancels legacy active/triggered intents, and adds transaction uniqueness constraints plus auth tables. The migration can fail if historical transaction IDs duplicate; investigate and resolve based on an approved data plan rather than deleting records to force the migration. Previously executed records remain legacy and are not retroactively verified. SQLite sample data is not automatically imported.

To inspect table names in Neon SQL editor:

```sql
SELECT tablename
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;
```

Never run `prisma migrate reset` against production.

## Testing and verification

From `projects/Pitcrew-backend`:

```powershell
npm ci
npm run build
npm test
```

Integration test, only against a disposable local PostgreSQL database named `pitcrew_test`:

```powershell
$env:DATABASE_URL = "postgresql://postgres:local@127.0.0.1:5432/pitcrew_test"
$env:DIRECT_URL = $env:DATABASE_URL
$env:TEST_DATABASE_URL = $env:DATABASE_URL
npm run db:deploy
npm run build
npm run test:integration
```

The integration test intentionally clears tables in that test database and rejects non-local or differently named database URLs. It uses loopback Algod, indexer, and price mocks; it does not broadcast to a blockchain. The GitHub Actions workflow runs the tests with disposable PostgreSQL.

From `projects/Pitcrew-frontend`:

```powershell
npm ci
$env:VITE_BACKEND_URL = "https://your-render-service.example"
npm run build
```

The automated checks cover TypeScript/production builds, security tests, mock API/authentication and transaction lifecycle, and local migrations when the test database is available. Actual Neon account connectivity, live Render/Vercel configuration, Pera mobile/extension signing, live market/indexer availability, and Testnet settlement are **not verified by local tests**. Do not describe production or live-chain behavior as verified without separately running those checks.

## Troubleshooting

- **Health returns 503 / database unavailable:** inspect Render logs for the sanitized error code (for example Prisma `P1001` indicates a network/host reachability problem). Confirm Neon is active and both URLs have correct host, database, role, password, and TLS settings. Never paste connection strings in logs, tickets, or source.
- **Startup fails URL validation:** check that Render's `DATABASE_URL` and `DIRECT_URL` values are the full Neon URIs, that special characters in credentials are percent-encoded, `DATABASE_URL` is pooled (`-pooler.`), `DIRECT_URL` is unpooled, both target the same database/role, both use TLS, and `ALLOWED_ORIGINS` contains exact HTTPS origins. Never paste connection strings into logs or chat.
- **Frontend cannot connect:** confirm the Vercel production `VITE_BACKEND_URL` is the current HTTPS Render origin, redeploy after changing it, and set the matching origin in Render `ALLOWED_ORIGINS`. Never use localhost in Vercel.
- **401:** connect a wallet and explicitly verify ownership again; a reload requires a new proof because the frontend token is memory-only.
- **403/CORS:** compare the frontend scheme and host exactly with Render's `ALLOWED_ORIGINS`. Do not use wildcard origins.
- **Pera refuses to sign a login proof:** stop. Test compatibility on Testnet and investigate the wallet adapter; do not bypass authentication or make the proof payable.
- **Migration fails:** check migration state and backups on the isolated database first; do not reset production or delete historical transactions without a reviewed recovery plan.
- **Market unavailable:** check CoinGecko status/key and the timestamps in the response. Do not replace missing/stale data with a static price.
- **Payment pending:** wait for indexer reconciliation and the original transaction validity window. Do not create another payment while a reservation remains pending.

## AlgoKit contracts development

The existing Python smart-contract helper is maintained separately from the web application's backend-driven intent flow. Its contracts and generated artifacts were intentionally left unchanged.

Prerequisites for contract development: Python 3.12+, Poetry, AlgoKit CLI 2.0+, and Docker only when using LocalNet. From `projects/Pitcrew-contracts`, bootstrap dependencies with `algokit project bootstrap all`. For a local chain, run `algokit localnet start`. Build with `algokit project run build` and deploy to a selected environment with `algokit project deploy localnet` (or the intended network). Generate environment files with `algokit generate env-file`; keep real credentials in ignored environment files and never commit them. Generated TypeScript clients, if needed, can be linked with `algokit project link` from the frontend/workspace project.
