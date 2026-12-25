# Neon + Render + Vercel deployment

## 1. Create the Neon PostgreSQL database

- Sign in at https://neon.com/ and create a new project (name: pitcrew).
- Create/select a database and role. Choose a region near your backend.
- Open **Connect** and copy the **pooled** connection URI. Use it for DATABASE_URL.
- Turn pooling off in the connection dialog and copy the **direct** URI. Use it for DIRECT_URL. Both URLs must target the same branch/database/role. Preserve the TLS query parameters that Neon gives you (typically sslmode=require).
- Put them into projects/Pitcrew-backend/.env locally. Keep the real URLs secret. Do not paste them into GitHub, frontend environment variables, screenshots, messages or .env.example.
- Run npm ci, npm run db:validate, and npm run db:deploy from the backend folder. This creates intents, profile_settings, auth_challenges and auth_sessions and the migration tracking table.
- In Neon SQL editor, verify with:
```sql
SELECT tablename
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;
```

The pooled connection is for normal application queries; direct is intended for migrations. Reference: https://neon.com/docs/connect/connection-pooling

### Existing database

Prefer a new database and recreate Testnet intents. If you must retain an old PostgreSQL database, back it up and use a test branch before applying migration history. Existing active/triggered intents are cancelled by the new migration; Float amounts from the old schema are rounded to 6 decimal places, and already-executed entries are legacy records, not newly verified. The unique index on executionTxId can fail if prior data contains duplicates; investigate carefully rather than deleting history. The original SQLite sample is not imported. Never run a reset against production.

## 2. Push to GitHub

Extract the archive. Copy the CONTENTS of the top-level PitCrew-Neon folder to your repository root, including hidden configuration files, preserving the existing Git repository. Delete obsolete tracked files (old backend .env.production, prisma/dev.db, serverless API files, obsolete backend render.yaml, root vercel.json and old deployment test scripts), and rotate any leaked credentials. Review git status/diff before committing. Never push node_modules, .env, database files or dist. Keep both package-lock.json files.

## 3. Render backend (persistent service)

Create a new Web Service from your GitHub repo or use the supplied root render.yaml Blueprint. The bundled Blueprint chooses a paid always-on Starter service; review actual pricing before approving any service. A sleeping free service cannot monitor continuously. You can configure manually:

| Setting | Value |
| --- | --- |
| Root directory | projects/Pitcrew-backend |
| Runtime | Node 22 |
| Build command | npm ci --include=dev && npm run build |
| Pre-deploy command | npm run db:deploy |
| Start command | npm start |
| Health check | /health |

If your selected hosting plan does not support a pre-deploy command, run npm run db:deploy locally with your Neon environment variables before deploying. Do not run schema resets. Render provides PORT automatically.

Set backend environment variables in the hosting dashboard:

| Key | Value |
| --- | --- |
| DATABASE_URL | Neon pooled URI |
| DIRECT_URL | Neon direct URI |
| NODE_ENV | production |
| ALLOWED_ORIGINS | Exact frontend https origin (e.g. https://your-project.vercel.app) |
| AUTH_SESSION_TTL_MS | 3600000 |
| TRUST_PROXY | 1 on the trusted one-proxy Render edge |
| ALGOD_SERVER | https://testnet-api.algonode.cloud |
| COINGECKO_API_KEY | Optional CoinGecko demo key, server only |

Do not add AUTH_REQUIRED=false: authentication is mandatory. Do not add a wildcard origin. If the final Vercel domain isn't available yet, choose a stable exact domain, then update and restart the backend after it is known. Indexer is pinned to the public Testnet indexer in normal mode. Keep one backend replica initially. Verify https://YOUR-RENDER-HOST/health and /market/price. The health route checks the DB; market price can be unavailable without DB being down.

## 4. Vercel frontend

Import the same repository, use **projects/Pitcrew-frontend** as Root Directory and Vite as framework. The frontend vercel.json includes SPA routing. Install with npm ci, build with npm run build, output dist. Set VITE_BACKEND_URL to the actual HTTPS Render URL (without trailing slash), VITE_ALGOD_NETWORK=testnet, VITE_ALGOD_SERVER=https://testnet-api.algonode.cloud, VITE_INDEXER_SERVER=https://testnet-idx.algonode.cloud. No secret belongs in a VITE_ variable. Redeploy on changes. Set Render ALLOWED_ORIGINS to the exact Vercel origin.

## 5. Test before publishing

- Connect a fresh funded Pera Testnet wallet and verify it. Confirm the proof is zero amount, zero fee, self receiver and never broadcast. Abort if wallet modifies a proof or cannot sign it.
- Create a small Testnet intent using live price; verify it appears in Neon.
- Check that stale feed displays unavailable and cannot create/trigger an intent.
- Connect a different wallet; it must not read the original wallet's intents.
- When a condition triggers, approve a payment with the intended recipient, amount and Testnet network inside your wallet. No mainnet funds.
- Stop before any public/mainnet launch if the wallet flow or confirmation is not working. Wait for indexer confirmation; never repeat a distinct transaction while pending.
- Check cancellation, expiration, reload, session expiry and reconnection.

## Troubleshooting

- Prisma P1001: copy the correct Neon connection URI and confirm network reachability.
- Prisma P1012: both DATABASE_URL and DIRECT_URL are required. Use PostgreSQL, not a SQLite file URL.
- Migration failure: verify the direct URL points to the intended database; investigate migration state and backups. A fresh project is safest.
- 401: connect wallet, then explicitly verify ownership. Reload requires a new proof.
- CORS 403: compare the exact frontend scheme/host/port with ALLOWED_ORIGINS.
- Price unavailable: check CoinGecko status/key. Do not substitute a static price.
- Pending: the existing reservation remains protected until the Testnet indexer confirms the payment or reaches beyond the last valid round. A provider outage can delay retry.
- If Pera refuses to sign the zero-fee proof, stop: actual wallet compatibility must be tested and the auth adapter may need updating. Do not bypass login or change the fee. Defly and Exodus are not enabled in this security-focused Testnet build.
