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
