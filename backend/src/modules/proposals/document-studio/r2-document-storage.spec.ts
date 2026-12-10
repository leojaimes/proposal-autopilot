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
});
