# PitCrew frontend

React, Vite, TypeScript, Tailwind CSS and TxnLab wallets. Copy .env.example to .env and configure VITE_BACKEND_URL. Run npm ci, npm run dev. Build with npm run build.

Connect a standard Pera Algorand Testnet wallet and verify ownership. The backend accepts only a zero-fee, zero-amount proof for login (never broadcast), and creates the payment transaction only when an intent triggers. The user verifies and signs the exact payment; the backend submits and confirms it. No private keys or backend secrets belong in the frontend.

See root README and DEPLOYMENT.md.
