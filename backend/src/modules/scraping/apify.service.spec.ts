import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ApifyService } from './apify.service';

test('returns extracted items together with usageTotalUsd cost from the Apify actor run', async () => {
  const service = new ApifyService();
  (service as any).client = {
    actor: () => ({
      call: async () => ({
        id: 'run-upwork-1',
        status: 'SUCCEEDED',
        defaultDatasetId: 'ds-1',
        usageTotalUsd: 0.0425,
      }),
    }),
    dataset: () => ({
      listItems: async () => ({ items: [{ upwork_job_id: '~01abc', title: 'AI Designer' }] }),
    }),
  };

  const result = await (service as any).runUpworkScraperWithMeta(['AI UX'], 10);

  assert.equal(result.items.length, 1);
  assert.equal(result.usageTotalUsd, 0.0425);
  assert.equal(result.runId, 'run-upwork-1');

  (service as any).client = {
    actor: () => ({
      call: async () => ({
        id: 'run-li-1',
        status: 'SUCCEEDED',
        defaultDatasetId: 'ds-2',
      }),
    }),
    dataset: () => ({
      listItems: async () => ({ items: [{ id: 'li-1' }, { id: 'li-2' }] }),
    }),
  };

  const liResult = await (service as any).runLinkedInScraperWithMeta(['AI UX'], 1);
  assert.equal(liResult.items.length, 1);
  assert.equal(liResult.usageTotalUsd, null);
  assert.equal(liResult.runId, 'run-li-1');
});

test('strips NOT clauses and boolean operators cleanly in runUpworkScraperWithMeta', async () => {
  const service = new ApifyService();
  let capturedInput: any = null;
  (service as any).client = {
    actor: () => ({
      call: async (input: any) => {
        capturedInput = input;
        return { id: 'run-q', status: 'SUCCEEDED', defaultDatasetId: 'ds-q', usageTotalUsd: 0.01 };
      },
    }),
    dataset: () => ({ listItems: async () => ({ items: [] }) }),
  };

  await service.runUpworkScraperWithMeta([
    '("AI SaaS platform" OR "multi-tenant AI") AND ("CTO") NOT ("crypto" OR "tutor" OR "unpaid")',
  ], 10);

  assert.deepEqual(capturedInput.query, ['AI SaaS platform multi-tenant AI CTO']);
});

test('calls flash_mage/upwork in update_boolean mode with validated 18-19 digit job IDs, maxTotalChargeUsd, and returns items with usageTotalUsd', async () => {
  const service = new ApifyService();
  let capturedInput: any = null;
  let capturedOptions: any = null;
  (service as any).client = {
    actor: () => ({
      call: async (input: any, options?: any) => {
        capturedInput = input;
        capturedOptions = options;
        return { id: 'jN7ksWpt9ETOVfhsR', status: 'SUCCEEDED', defaultDatasetId: 'ds-upd-1', usageTotalUsd: 0.001 };
      },
    }),
    dataset: () => ({
      listItems: async () => ({
        items: [{ upwork_job_id: '2128260491415618194', type: 'detail', client_activity: { totalApplicants: 60 } }],
      }),
    }),
  };

  const result = await (service as any).runUpworkUpdateByIdsWithMeta(
    ['2128260491415618194', 'armando-seed-022119', '2128260491415618194', 'li:123', '2128213940053464695'],
    { maxTotalChargeUsd: 0.01 },
  );

  assert.equal(capturedInput.update_boolean, true);
  assert.equal(capturedInput.authentication, 'no_authentication');
  assert.deepEqual(capturedInput.update_job_ids, ['2128260491415618194', '2128213940053464695']);
  assert.equal(capturedOptions?.maxTotalChargeUsd, 0.01);
  assert.equal(result.items.length, 1);
  assert.equal(result.usageTotalUsd, 0.001);
  assert.equal(result.runId, 'jN7ksWpt9ETOVfhsR');
});

test('returns empty result without calling Apify when no valid 18-19 digit job IDs remain', async () => {
  const service = new ApifyService();
  let actorCalled = false;
  (service as any).client = {
    actor: () => {
      actorCalled = true;
      throw new Error('Should not call Apify actor when no valid IDs exist');
    },
  };

  const result = await service.runUpworkUpdateByIdsWithMeta([
    'armando-seed-ux-022117504500077062245',
    'li:401234567890123456',
    '~022128267817227759892',
    '12345',
    '',
  ]);

  assert.equal(actorCalled, false);
  assert.deepEqual(result, { items: [], usageTotalUsd: null, runId: null });
});
