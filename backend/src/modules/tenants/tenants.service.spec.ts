import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { TenantsService } from './tenants.service';

test('deleting a profile clears only historical profile links before removing it', async () => {
  const calls: string[] = [];
  const tenantId = 'tenant-1';
  const deletedProfileId = 'profile-old';
  const nextProfileId = 'profile-next';
  const tx = {
    positioningProfile: {
      findMany: async () => [
        { id: deletedProfileId, isActive: true },
        { id: nextProfileId, isActive: false },
      ],
      findFirst: async () => ({ id: nextProfileId, tenantId, searchKeywords: [] }),
      update: async ({ where }: any) => { calls.push(`activate:${where.id}`); },
      delete: async ({ where }: any) => { calls.push(`delete:${where.id}`); },
    },
    fitEvaluation: {
      updateMany: async ({ data, where }: any) => { calls.push(`fit:${where.positioningProfileId}:${data.positioningProfileId}`); },
    },
    proposal: {
      updateMany: async ({ data, where }: any) => { calls.push(`proposal:${where.positioningProfileId}:${data.positioningProfileId}`); },
    },
    scrapeConfig: {
      findFirst: async () => null,
      create: async () => { calls.push('scrape-config:create'); },
    },
  };
  const prisma = {
    $transaction: async (work: any) => work(tx),
    tenant: {
      findUnique: async () => ({ positioningProfiles: [], scrapeConfigs: [], credentials: [] }),
    },
  };
  const service = new TenantsService(prisma as any, {} as any);

  await service.deleteProfile(tenantId, deletedProfileId);

  assert.deepEqual(calls, [
    `activate:${nextProfileId}`,
    'scrape-config:create',
    `fit:${deletedProfileId}:null`,
    `proposal:${deletedProfileId}:null`,
    `delete:${deletedProfileId}`,
  ]);
});

test('profile deletion migration preserves historical evaluations and proposals', async () => {
  const migration = await readFile(
    resolve(__dirname, '../../../prisma/migrations/20261022173000_preserve_profile_history_on_delete/migration.sql'),
    'utf8',
  );
  assert.match(migration, /fit_evaluations_positioning_profile_id_fkey[\s\S]*ON DELETE SET NULL/u);
  assert.match(migration, /proposals_positioning_profile_id_fkey[\s\S]*ON DELETE SET NULL/u);
});

test('getProfileCv returns stored baseCv or default template', async () => {
  const tenantId = 'tenant-1';
  const profileId = 'profile-1';
  const prismaWithCv = {
    positioningProfile: {
      findFirst: async () => ({ id: profileId, baseCv: { slug: 'ats-cv', name: 'Custom ATS CV' } }),
    },
  };
  const service = new TenantsService(prismaWithCv as any, {} as any);
  const cv = await service.getProfileCv(tenantId, profileId);
  assert.equal(cv.name, 'Custom ATS CV');
  assert.equal(cv.slug, 'ats-cv');
});

test('updateProfileCv persists baseCv JSON in positioningProfile', async () => {
  const tenantId = 'tenant-1';
  const profileId = 'profile-1';
  let savedData: any = null;
  const prisma = {
    positioningProfile: {
      findFirst: async () => ({ id: profileId }),
      update: async ({ data }: any) => {
        savedData = data;
        return { id: profileId, baseCv: data.baseCv };
      },
    },
  };
  const service = new TenantsService(prisma as any, {} as any);
  const res = await service.updateProfileCv(tenantId, profileId, {
    name: 'Updated Leonardo CV ATS',
    slug: 'ats-cv',
    css: '',
    translations: {} as any,
  });
  assert.equal(res.success, true);
  assert.equal(savedData.baseCv.name, 'Updated Leonardo CV ATS');
});

test('synthesizeProfileFromCv rejects PDF without %PDF magic bytes', async () => {
  const service = new TenantsService({} as any, {} as any);
  await assert.rejects(
    async () => {
      await service.synthesizeProfileFromCv('tenant-1', undefined, {
        buffer: Buffer.from('NOT_A_PDF_DATA_CONTENT'),
        originalname: 'corrupt.pdf',
      });
    },
    (err: any) => {
      assert.equal(err.status, 400);
      assert.match(err.message, /firma binaria inválida/);
      return true;
    },
  );
});

test('synthesizeProfileFromCv rejects text or document with less than 50 characters', async () => {
  const service = new TenantsService({} as any, {} as any);
  await assert.rejects(
    async () => {
      await service.synthesizeProfileFromCv('tenant-1', 'Demasiado corto', undefined);
    },
    (err: any) => {
      assert.equal(err.status, 400);
      assert.match(err.message, /menos de 50 caracteres legibles/);
      return true;
    },
  );
});

test('synthesizeProfileFromCv processes valid text input and delegates to claudeProposal', async () => {
  let invokedText = '';
  const mockClaude = {
    synthesizeProfileFromCv: async (text: string) => {
      invokedText = text;
      return { personaName: 'Senior Architect', headline: 'AI Systems' };
    },
  };
  const service = new TenantsService({} as any, mockClaude as any);
  const sampleCvText = 'Experienced Fullstack Systems Architect with more than 10 years building distributed applications in TypeScript, Node, and Python.';
  const result = await service.synthesizeProfileFromCv('tenant-1', sampleCvText, undefined);

  assert.equal(result.success, true);
  assert.equal(result.data.personaName, 'Senior Architect');
  assert.equal(invokedText, sampleCvText);
});

test('updateProfileDocumentTemplate_persists_brandKit_and_templates_scoped_by_tenant', async () => {
  const tenantId = 'tenant-1';
  const profileId = 'profile-1';
  let findWhere: any = null;
  let savedData: any = null;
  const prisma = {
    positioningProfile: {
      findFirst: async ({ where }: any) => {
        findWhere = where;
        return { id: profileId };
      },
      update: async ({ data }: any) => {
        savedData = data;
        return {
          id: profileId,
          brandKit: data.brandKit,
          documentTemplates: data.documentTemplates,
        };
      },
    },
  };
  const service = new TenantsService(prisma as any, {} as any);
  const res = await (service as any).updateProfileDocumentTemplate(tenantId, profileId, {
    brandKit: { primaryColor: '#7C3AED', footerText: 'Armando UX Studio' },
    documentTemplates: {
      ats_cv: [{ id: 'experience', order: 1 }],
    },
  });

  assert.deepEqual(findWhere, { id: profileId, tenantId });
  assert.equal(res.success, true);
  assert.equal(savedData.brandKit.primaryColor, '#7C3AED');
  assert.equal(savedData.documentTemplates.ats_cv[0].id, 'experience');
});

