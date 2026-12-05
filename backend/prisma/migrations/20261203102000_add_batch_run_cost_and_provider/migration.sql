SET lock_timeout = '3s';

-- Add batch execution lineage and cost columns safely (nullable, metadata-only DDL)
ALTER TABLE "batch_runs"
  ADD COLUMN IF NOT EXISTS "platform" VARCHAR(20),
  ADD COLUMN IF NOT EXISTS "provider" VARCHAR(20),
  ADD COLUMN IF NOT EXISTS "cost_usd" DECIMAL(10,6),
  ADD COLUMN IF NOT EXISTS "apify_run_id" VARCHAR(100);
