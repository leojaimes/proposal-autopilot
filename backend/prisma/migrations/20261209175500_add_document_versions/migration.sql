SET lock_timeout = '2s';

CREATE TABLE IF NOT EXISTS "document_versions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" UUID NOT NULL,
  "job_post_id" UUID NOT NULL,
  "positioning_profile_id" UUID NOT NULL,
  "doc_type" VARCHAR(40) NOT NULL,
  "version" INTEGER NOT NULL,
  "lang" VARCHAR(10) NOT NULL DEFAULT 'en',
  "title" VARCHAR(500) NOT NULL,
  "sections_json" JSONB NOT NULL,
  "r2_pdf_key" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "document_versions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "document_versions_tenant_id_job_post_id_positioning_profile_key"
  ON "document_versions"("tenant_id", "job_post_id", "positioning_profile_id", "doc_type", "lang", "version");

CREATE INDEX IF NOT EXISTS "document_versions_tenant_id_job_post_id_positioning_profile_idx"
  ON "document_versions"("tenant_id", "job_post_id", "positioning_profile_id", "doc_type", "lang");
