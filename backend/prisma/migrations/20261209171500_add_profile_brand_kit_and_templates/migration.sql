SET lock_timeout = '2s';

ALTER TABLE "positioning_profiles"
  ADD COLUMN IF NOT EXISTS "brand_kit" JSONB,
  ADD COLUMN IF NOT EXISTS "document_templates" JSONB;
