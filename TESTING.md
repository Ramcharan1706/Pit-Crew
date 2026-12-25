# Verification report

This upgrade was reviewed locally using Node.js 24, the repository's locked packages, Prisma 5.22 and an isolated local PostgreSQL test instance. Deployment is configured for Node 22 LTS; CI tests Node 22. No original database, live Neon account, live blockchain transaction, or private wallet was accessed.

## Automated checks

- Backend Prisma client generation and TypeScript build.
- Frontend TypeScript + Vite production build.
- All three PostgreSQL migrations applied to a fresh disposable local PostgreSQL database.
- Prisma migrate diff reported no difference between migrated database schema and schema.prisma.
- Four deterministic unit tests: exact integer amounts; correct target direction and absolute price; stale-price guard; exact cryptographically valid transaction signing and rejection of tampered signatures.
- One integration scenario with local PostgreSQL and mock network services, testing required authentication, challenge replay rejection, session logout, foreign-wallet isolation, forbidden CORS, server-owned lifecycle, absolute trigger creation, single transaction reservation, rejection of incorrect signatures and IDs, duplicate-submission protection, wrong transfer confirmation rejection, and valid confirmation.
- Test-only mock URLs work only in NODE_ENV=test. The test accepts only a local disposable database named pitcrew_test and intentionally clears its tables. It never broadcasts a real payment.

## How to repeat

From the backend folder:

```sh
npm ci
npm run build
npm test
```

For the integration test, create the disposable local PostgreSQL database pitcrew_test. Configure DATABASE_URL, DIRECT_URL and TEST_DATABASE_URL with the same local disposable database URL. Run npm run db:deploy followed by npm run test:integration. The integration test requires the compiled backend. The included GitHub Actions workflow builds both projects and tests against disposable PostgreSQL 16.

From the frontend folder:

```sh
npm ci
npm run build
```

## Not verified

Actual Neon TLS/database access (user supplies credentials), live Pera wallet signing/session compatibility on mobile or extension, live Indexer and CoinGecko service behavior, real Testnet blockchain settlement, Render/Vercel account deployment, throughput or multi-instance scalability. Contract helper was not rebuilt or changed. External dependency audit is point-in-time and not an application security audit. Use only Testnet until real wallet/chain tests and a security review are completed.

## Dependency audit

After compatible dependency updates, removing unused backend packages, excluding legacy Defly WalletConnect v1 and overriding vulnerable transitive versions, npm audit --omit=dev reported 0 known runtime dependency vulnerabilities for both frontend and backend on the verification date. This does not cover every dev dependency, malicious packages, application logic or future advisories. The frontend build still reports a large vendor bundle warning; functionality builds successfully, but further bundle splitting is a performance improvement.
