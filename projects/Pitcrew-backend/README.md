# PitCrew backend

Express, Socket.IO, Prisma and Neon PostgreSQL. See the root README and DEPLOYMENT.md for configuration.

Required env: DATABASE_URL (pooled), DIRECT_URL (direct), ALLOWED_ORIGINS (exact in production). Copy .env.example to .env and use the connection strings supplied by Neon. Run npm ci, npm run db:deploy, npm run build, npm start.

Protected routes require a bearer token issued after signing a one-time wallet proof:
- POST /auth/challenge, POST /auth/verify, GET /auth/session, POST /auth/logout
- GET /profile/settings/:walletAddress, PUT /profile/settings/:walletAddress
- POST /intents, GET /intents/:userAddress, GET /intents/:userAddress/search, GET /intent/:id
- POST /intents/:id/cancel
- POST /intents/:id/prepare-execution, POST /intents/:id/submit-execution, POST /intents/:id/confirm-execution

Public GET /health and /market/price disclose service health and market data only. No client status mutation endpoint. A reservation is persisted before signing; submitted bytes are never disclosed in response payloads. Only the exact same signed transaction may be rebroadcast while awaiting confirmation.

Tests: npm test. For local mock integration follow TESTING.md at repository root.
