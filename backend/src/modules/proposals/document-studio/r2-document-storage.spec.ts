import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { buildR2DocumentKey } from './r2-document-storage';
import { DocumentVersionService } from '../document-version.service';

describe('R2 Document Storage & Taxonomic Versioning (Story 5)', () => {
  it('buildR2DocumentKey_produces_taxonomic_path_per_project_tenant_job_profile_docType_and_version', () => {
    const key = buildR2DocumentKey({
      project: 'proposal-autopilot',
      tenantId: 'tenant-1',
      jobId: 'job-99',
      profileId: 'prof-7',
      docType: 'technical_proposal',
      version: 2,
      lang: 'en',
      ext: 'pdf',
    });

    assert.equal(
      key,
      'proposal-autopilot/tenants/tenant-1/jobs/job-99/prof-7/technical_proposal/v2_en.pdf',
    );
  });

  it('saveDocumentVersion_increments_version_number_and_uploads_pdf_to_r2', async () => {
    let createdPayload: any = null;
    let uploadedKey = '';
    const prismaMock: any = {
      documentVersion: {
        findFirst: async () => ({ version: 1 }),
        create: async ({ data }: any) => {
          createdPayload = data;
          return { id: 'ver-2', ...data };
        },
      },
    };
    const r2Mock: any = {
      isConfigured: () => true,
      putBuffer: async (key: string) => {
        uploadedKey = key;
      },
    };

    const service = new DocumentVersionService(prismaMock, r2Mock);
    const saved = await service.saveVersion({
      tenantId: 'tenant-1',
      jobPostId: 'job-99',
      positioningProfileId: 'prof-7',
      docType: 'technical_proposal',
      lang: 'en',
      title: 'UX Architect Proposal',
      sections: { executive_summary: 'Updated pitch' },
      pdfBuffer: Buffer.from('%PDF-1.4'),
    });

    assert.equal(saved.version, 2);
    assert.equal(
      uploadedKey,
      'proposal-autopilot/tenants/tenant-1/jobs/job-99/prof-7/technical_proposal/v2_en.pdf',
    );
    assert.equal(createdPayload.r2PdfKey, uploadedKey);
  });

  it('getDocumentVersionArtifact_returns_cached_buffer_from_r2_by_version', async () => {
    const expectedPdf = Buffer.from('%PDF-1.4 cached');
    const prismaMock: any = {
      documentVersion: {
        findFirst: async () => ({
          id: 'ver-2',
          version: 2,
          lang: 'en',
          docType: 'ats_cv',
          title: 'CV',
          sectionsJson: { summary: 'UX' },
          r2PdfKey: 'proposal-autopilot/tenants/t1/jobs/j1/p1/ats_cv/v2_en.pdf',
        }),
      },
    };
    const r2Mock: any = {
      isConfigured: () => true,
      getBuffer: async (key: string) => (key.endsWith('v2_en.pdf') ? expectedPdf : null),
    };

    const service = new DocumentVersionService(prismaMock, r2Mock);
    const hit = await service.getCachedPdf('t1', 'j1', 'p1', 'ats_cv', 'en', 2);

    assert.deepEqual(hit?.buffer, expectedPdf);
    assert.equal(hit?.record.version, 2);
  });

  it('saveDocumentVersion_generates_and_uploads_pdf_to_r2_for_all_docTypes_including_ats_cv_and_letter', async () => {
    const uploadedKeys: string[] = [];
    let versionSeq = 0;
    const prismaMock: any = {
      documentVersion: {
        findFirst: async () => (versionSeq ? { version: versionSeq } : null),
        create: async ({ data }: any) => {
          versionSeq += 1;
          return { id: `ver-${versionSeq}`, ...data };
        },
      },
    };
    const r2Mock: any = {
      isConfigured: () => true,
      putBuffer: async (key: string) => {
        uploadedKeys.push(key);
      },
    };

    const service = new DocumentVersionService(prismaMock, r2Mock);
    for (const docType of ['technical_proposal', 'ats_cv', 'ats_letter'] as const) {
      const saved = await service.saveVersion({
        tenantId: 't1',
        jobPostId: 'j1',
        positioningProfileId: 'p1',
        docType,
        lang: 'es',
        title: 'Doc',
        sections: { summary: 'Test' },
        pdfBuffer: Buffer.from(`%PDF-${docType}`),
      });
      assert.ok(saved.r2PdfKey?.endsWith(`/${docType}/v${saved.version}_es.pdf`));
    }
    assert.equal(uploadedKeys.length, 3);
  });

  it('getVersionPdf_returns_r2_buffer_with_cache_hit_and_backfills_r2_on_cache_miss', async () => {
    const cachedBuf = Buffer.from('%PDF-HIT');
    const renderedBuf = Buffer.from('%PDF-BACKFILL');
    let fallbackCalls = 0;
    let putKey = '';
    let updatedR2Key = '';

    // 1. HIT case: exists in R2, must NOT invoke renderFallback
    const hitService = new DocumentVersionService(
      {
        documentVersion: {
          findFirst: async () => ({
            id: 'v1',
            version: 1,
            r2PdfKey: 'proposal-autopilot/tenants/t1/jobs/j1/p1/ats_cv/v1_en.pdf',
          }),
        },
      } as any,
      {
        isConfigured: () => true,
        getBuffer: async () => cachedBuf,
      } as any,
    );

    const hitRes = await (hitService as any).getOrBackfillVersionPdf({
      tenantId: 't1',
      jobPostId: 'j1',
      positioningProfileId: 'p1',
      docType: 'ats_cv',
      lang: 'en',
      version: 1,
      renderFallback: async () => {
        fallbackCalls += 1;
        return renderedBuf;
      },
    });
    assert.equal(hitRes?.cacheStatus, 'HIT');
    assert.deepEqual(hitRes?.buffer, cachedBuf);
    assert.equal(fallbackCalls, 0, 'Must not call Gotenberg when R2 has the PDF');

    // 2. MISS case: missing in R2, calls renderFallback and backfills R2 + DB
    const missService = new DocumentVersionService(
      {
        documentVersion: {
          findFirst: async () => ({ id: 'v2', version: 2, r2PdfKey: null }),
          update: async ({ data }: any) => {
            updatedR2Key = data.r2PdfKey;
            return {};
          },
        },
      } as any,
      {
        isConfigured: () => true,
        getBuffer: async () => null,
        putBuffer: async (key: string) => {
          putKey = key;
        },
      } as any,
    );

    const missRes = await (missService as any).getOrBackfillVersionPdf({
      tenantId: 't1',
      jobPostId: 'j1',
      positioningProfileId: 'p1',
      docType: 'ats_cv',
      lang: 'en',
      version: 2,
      renderFallback: async () => {
        fallbackCalls += 1;
        return renderedBuf;
      },
    });
    assert.equal(missRes?.cacheStatus, 'MISS');
    assert.deepEqual(missRes?.buffer, renderedBuf);
    assert.equal(fallbackCalls, 1);
    assert.equal(putKey, 'proposal-autopilot/tenants/t1/jobs/j1/p1/ats_cv/v2_en.pdf');
    assert.equal(updatedR2Key, putKey);
  });
});
