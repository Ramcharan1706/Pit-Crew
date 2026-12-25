# PitCrew — Neon PostgreSQL security upgrade

PitCrew is a conditional ALGO transfer application on **Algorand Testnet**. A background monitor detects price conditions; a user still signs every payment. It is not an autonomous trading or swap engine.

## Start here

1. **Important:** the previous archive included an apparent remote database credential. Rotate it in the original database provider and review Git history. The new archive contains placeholders only. Do not reuse the previous credential.
2. Create a fresh Neon PostgreSQL project/database and copy **both** connection strings from Neon's Connect dialog. See [DEPLOYMENT.md](DEPLOYMENT.md).
3. Use Node.js 22 LTS, npm, and two terminals.

### Backend (PowerShell)

```powershell
cd projects/Pitcrew-backend
Copy-Item .env.example .env
# Edit .env: replace DATABASE_URL and DIRECT_URL with the actual Neon URLs.
npm ci
npm run db:validate
npm run db:deploy
npm run build
npm start
```

On macOS/Linux use `cp .env.example .env`. API runs at http://localhost:3001. Verify `/health` returns `ok: true` and `db: up`.

### Frontend (second terminal from repository root)

```powershell
cd projects/Pitcrew-frontend
Copy-Item .env.example .env
npm ci
npm run dev
```

Open http://localhost:5173. Connect a standard, funded Pera Testnet wallet. Select **Verify wallet ownership**; the proof is a zero-fee zero-amount standalone self-payment, never sent to the network. Then create an intent, wait for a fresh-price trigger, and approve. Check actual transaction details inside the wallet.

## Changes

- Neon-ready Prisma configuration: pooled runtime URL + direct migration URL.
- Original migration history preserved; new migration uses exact integer microALGO, exact target price, persistent auth sessions, one-time challenge storage, payment reservations and unique transaction IDs.
- Mandatory wallet proof, signature validation, owner-scoped APIs, authenticated Socket.IO rooms, session revocation/expiry, rate limits, exact CORS allowlist.
- No fixed market-price fallback; stale/unavailable market data pauses trigger evaluation.
- Server constructs and reserves payment before signing; verifies exact signed bytes, stores one transaction ID before broadcast, safely reconciles on-chain confirmation; no new payment until the previous transaction's window has conclusively ended.
- Confirmation compares expected transaction ID, sender, recipient, amount, Testnet genesis, note and type; rejects rekey/close/group fields.
- Generic client status mutation removed; expired active and triggered intents are cancelled; pending submissions remain reserved until chain reconciliation resolves them.
- Runtime settings centralized, deployment configs cleaned, frontend security screens and pending feedback integrated.
- Source code/builds and automated tests. Old SQLite data, actual credentials, old serverless backend configs and misleading test script removed.

## Repository layout

- `projects/Pitcrew-frontend`: React / TypeScript / Vite
- `projects/Pitcrew-backend`: Express / Prisma / PostgreSQL
- `projects/Pitcrew-contracts`: existing optional Algorand Python helper, not used to custody or execute payments
- `render.yaml`: persistent backend connected to your own Neon database

## Testing

`cd projects/Pitcrew-backend && npm test` runs deterministic unit tests, with no network or funds. For the integration suite, first build and deploy migrations to a **disposable local PostgreSQL database named pitcrew_test**, set `TEST_DATABASE_URL` to that local URL and run `npm run test:integration`. It clears the disposable database's tables and uses loopback blockchain and price mocks. Do not run it with an existing database. The test deliberately rejects remote URLs. See TESTING.md.

## Important limits

The dashboard remains based on the original UI. No new autonomous trading, DEX swaps, multi-asset execution, AI, or on-chain intent storage were added. This is a security hardening pass for the Testnet workflow, not a third-party security audit. Pera is the enabled Testnet wallet. Defly was disabled and its legacy WalletConnect v1 dependency removed after the audit; Exodus was removed from this Testnet-only configuration. Standard single-key signing accounts only; multisig and rekeyed account support is not provided. A wallet's signing compatibility must be checked on Testnet. The app requires an always-running backend; use one instance initially (the in-memory rate limiter and Socket.IO delivery are process-local). Use a fresh Neon database and do not migrate old records without a backup and review. Historical executed records, if imported, were not retroactively verified.
