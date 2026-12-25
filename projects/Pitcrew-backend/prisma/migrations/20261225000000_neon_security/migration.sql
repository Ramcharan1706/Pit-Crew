-- Existing historical records remain. Cancel pre-upgrade open intents because
-- they were created under the old authentication and price rules.
-- Back up existing databases and review historical transaction IDs before applying.
ALTER TABLE "intents" ADD COLUMN "targetPrice" DOUBLE PRECISION,
 ADD COLUMN "amountMicroAlgo" BIGINT,
 ADD COLUMN "pendingTxId" VARCHAR(255),
 ADD COLUMN "preparedTxn" TEXT,
 ADD COLUMN "signedTxn" TEXT,
 ADD COLUMN "lastValidRound" BIGINT,
 ADD COLUMN "submittedAt" TIMESTAMP(3);
UPDATE "intents" SET
 "amountMicroAlgo" = ROUND("amountAlgo"::numeric * 1000000)::bigint,
 "targetPrice" = "initialPrice"::double precision *
 CASE WHEN "condition" = 'price_breakout_pct' THEN 1 + "targetValue"::double precision / 100 ELSE 1 - "targetValue"::double precision / 100 END;
UPDATE "intents" SET "status" = 'cancelled', "cancelledAt" = CURRENT_TIMESTAMP,
 "cancelReason" = 'Migration: recreate intent under verified security rules'
 WHERE "status" IN ('active', 'triggered');
ALTER TABLE "intents" ALTER COLUMN "targetPrice" SET NOT NULL,
 ALTER COLUMN "amountMicroAlgo" SET NOT NULL,
 DROP COLUMN "amountAlgo",
 ALTER COLUMN "userAddress" TYPE VARCHAR(58),
 ALTER COLUMN "recipient" TYPE VARCHAR(58),
 ALTER COLUMN "condition" TYPE VARCHAR(50),
 ALTER COLUMN "status" TYPE VARCHAR(50),
 ALTER COLUMN "targetValue" TYPE DOUBLE PRECISION,
 ALTER COLUMN "initialPrice" TYPE DOUBLE PRECISION,
 ALTER COLUMN "triggerPrice" TYPE DOUBLE PRECISION,
 ALTER COLUMN "executionTxId" TYPE VARCHAR(255),
 ALTER COLUMN "cancelReason" TYPE VARCHAR(255);
ALTER TABLE "profile_settings" ALTER COLUMN "walletAddress" TYPE VARCHAR(58);
CREATE UNIQUE INDEX "intents_executionTxId_key" ON "intents"("executionTxId");
CREATE UNIQUE INDEX "intents_pendingTxId_key" ON "intents"("pendingTxId");
CREATE INDEX "intents_status_expirationAt_idx" ON "intents"("status", "expirationAt");
CREATE TABLE "auth_challenges" (
 "id" TEXT PRIMARY KEY,
 "address" VARCHAR(58) NOT NULL,
 "unsignedTxn" TEXT NOT NULL,
 "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "auth_challenges_expiresAt_idx" ON "auth_challenges"("expiresAt");
CREATE TABLE "auth_sessions" (
 "tokenHash" VARCHAR(64) PRIMARY KEY,
 "address" VARCHAR(58) NOT NULL,
 "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "auth_sessions_expiresAt_idx" ON "auth_sessions"("expiresAt");
CREATE INDEX "auth_sessions_address_idx" ON "auth_sessions"("address");
