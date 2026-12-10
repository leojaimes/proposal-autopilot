import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ApifyJobAdapter } from '../adapters/apify-job.adapter';
import { buildRefreshMergeOutcome, extractUpworkNumericJobIdFromUrl, matchRefreshItemsToCandidates, selectUpworkRefreshCandidates } from './upwork-selective-refresh';

test('selects up to max 10 active <=48h HIGH/MEDIUM 18-19 digit candidates absent from batch, handles invalid _lastObservedAt without NaN, and prioritizes stalest decision-zone jobs', () => {
  const now = new Date('2026-12-05T18:00:00.000Z');
  const hAgo = (h: number) => new Date(now.getTime() - h * 3600_000);
  const base = { status: 'NEEDS_REVIEW', fitTier: 'HIGH', overallScore: 80, proposalsCount: 4, postedAt: hAgo(20), postedAtKnown: true };

  const pool: any[] = [
    { ...base, id: 'skip-in-batch', externalUpworkId: '2128000000000000001' },
    { ...base, id: 'skip-seed', externalUpworkId: 'armando-seed-022119071174467180028' },
    { ...base, id: 'skip-li', externalUpworkId: 'li:401234567890123456' },
    { ...base, id: 'skip-old-posted', externalUpworkId: '2128000000000000002', postedAt: hAgo(60) },
    { ...base, id: 'skip-applied', externalUpworkId: '2128000000000000003', status: 'APPLIED' },
    { ...base, id: 'skip-low', externalUpworkId: '2128000000000000004', fitTier: 'LOW' },
    { ...base, id: 'skip-recent-obs', externalUpworkId: '2128000000000000005', rawApifyPayload: { _lastObservedAt: hAgo(1).toISOString() } },
    { ...base, id: 'pick-invalid-obs', externalUpworkId: '2128000000000000006', overallScore: 92, rawApifyPayload: { _lastObservedAt: 'invalid-date' } },
    { ...base, id: 'pick-missing-obs', externalUpworkId: '2128000000000000007', overallScore: 86, rawApifyPayload: {} },
    { ...base, id: 'pick-stale-12h', externalUpworkId: '2128000000000000008', overallScore: 88, rawApifyPayload: { _lastObservedAt: hAgo(12).toISOString() } },
  ];
  for (let i = 10; i < 20; i++) {
    pool.push({ ...base, id: `extra-${i}`, externalUpworkId: `21280000000000000${i}`, overallScore: 70, fitTier: 'MEDIUM', rawApifyPayload: { _lastObservedAt: hAgo(6).toISOString() } });
  }

  const selected = selectUpworkRefreshCandidates(pool, {
    now,
    excludeExternalIds: new Set(['2128000000000000001']),
    maxCandidates: 10,
  });

  assert.equal(selected.length, 10);
  assert.equal(selected[0].id, 'pick-invalid-obs');
  assert.equal(selected[1].id, 'pick-missing-obs');
  assert.equal(selected[2].id, 'pick-stale-12h');
  assert.ok(selected.every((c: any) => /^\d{18,19}$/.test(c.externalUpworkId)));
});

test('preserves original title/description/budget/rawApifyPayload and marks _listingUnavailable on spike not-found and blank-shell responses', () => {
  const existing = {
    id: 'job-1',
    externalUpworkId: '2128267817227759892',
    title: 'UI/UX Designer needed for clickable Figma prototype.',
    description: 'Clean prototype in Figma.',
    proposalsCount: 4,
    proposalsCountKnown: true,
    postedAt: new Date('2026-12-02T23:19:28.347Z'),
    postedAtKnown: true,
    isPaymentVerified: true,
    paymentVerificationKnown: true,
    rawApifyPayload: { buyer: { location: { country: 'United States' } }, ontologySkills: [{ prefLabel: 'Figma' }] },
  };
  const spikeNotFound = { id: 0, upwork_job_id: '2128267817227759892', type: 'not found', type_description: 'job not found (id mismatch)', title: '', link: null, data: null, job_detail: null, budget: null, buyer: null };
  const blankShell = { upwork_job_id: '2128267817227759892', type: 'unexpected_status', title: '   ', job_detail: null, description: '' };

  for (const rawItem of [spikeNotFound, blankShell]) {
    const outcome = buildRefreshMergeOutcome(existing, rawItem, { observedAtIso: '2026-12-05T18:00:00.000Z' });
    assert.equal(outcome.kind, 'UNAVAILABLE');
    assert.equal(outcome.isUnavailableListing, true);
    assert.equal((outcome.jobUpdateData as any).title, undefined);
    assert.equal((outcome.jobUpdateData as any).description, undefined);
    assert.equal(outcome.jobUpdateData.rawApifyPayload._listingUnavailable, true);
    assert.deepEqual(outcome.jobUpdateData.rawApifyPayload.buyer, existing.rawApifyPayload.buyer);
    assert.deepEqual(outcome.jobUpdateData.rawApifyPayload.ontologySkills, existing.rawApifyPayload.ontologySkills);
    assert.equal(outcome.jobUpdateData.rawApifyPayload._lastObservedAt, '2026-12-05T18:00:00.000Z');
  }
});

test('updates proposalsCount from detail fixture, preserves prior known fields on Login-required, and ignores duplicate or unrequested IDs', () => {
  const adapter = new ApifyJobAdapter({} as any);
  const candDetail = { id: 'c-det', externalUpworkId: '2128260491415618194', proposalsCount: 5, proposalsCountKnown: true, postedAt: new Date('2026-12-02T22:50:24.680Z'), postedAtKnown: true, isPaymentVerified: true, paymentVerificationKnown: true, rawApifyPayload: { _platform: 'UPWORK' } };
  const candPriv = { id: 'c-priv', externalUpworkId: '2128201716735018176', proposalsCount: 8, proposalsCountKnown: true, postedAt: new Date('2026-12-02T18:56:47.366Z'), postedAtKnown: true, isPaymentVerified: true, paymentVerificationKnown: true, rawApifyPayload: { _platform: 'UPWORK' } };

  const rawItems = [
    { upwork_job_id: '2128260491415618194', type: 'detail', title: 'PM AI', job_detail: 'Hands-on PM', job_status: 'Active · 0/1 hired', publish_time: '2026-12-02T22:50:24.680Z', isPaymentMethodVerified: true, client_activity: { totalApplicants: 60, totalInvitedToInterview: 2 }, last_viewed_at: '2026-12-04T14:26:29.916Z' },
    { upwork_job_id: '2128260491415618194', type: 'detail', title: 'Duplicate should ignore', job_detail: 'Dup', client_activity: { totalApplicants: 99 } },
    { upwork_job_id: '9999999999999999999', type: 'detail', title: 'Unrequested rogue', job_detail: 'Rogue', client_activity: { totalApplicants: 1 } },
    { upwork_job_id: '2128201716735018176', type: 'private', title: 'Convert AI Prototype', job_detail: 'Prototype', job_status: 'Login required', publish_time: '2026-12-02T18:56:47.366Z', client_activity: null, isPaymentMethodVerified: null },
  ];

  const matched = matchRefreshItemsToCandidates([candDetail as any, candPriv as any], rawItems);
  assert.equal(matched.length, 2);

  const detOut = buildRefreshMergeOutcome(matched[0].candidate, matched[0].rawItem, { observedAtIso: '2026-12-05T18:00:00.000Z', normalized: adapter.normalizeRaw(matched[0].rawItem) });
  assert.equal(detOut.kind, 'OBSERVED');
  assert.equal((detOut.jobUpdateData as any).proposalsCount, 60);
  assert.equal((detOut.jobUpdateData as any).proposalsCountKnown, true);
  assert.equal(detOut.jobUpdateData.rawApifyPayload._listingUnavailable, false);

  const privOut = buildRefreshMergeOutcome(matched[1].candidate, matched[1].rawItem, { observedAtIso: '2026-12-05T18:00:00.000Z', normalized: adapter.normalizeRaw(matched[1].rawItem) });
  assert.equal(privOut.kind, 'OBSERVED');
  assert.equal((privOut.jobUpdateData as any).proposalsCount, 8);
  assert.equal((privOut.jobUpdateData as any).proposalsCountKnown, true);
  assert.equal((privOut.jobUpdateData as any).isPaymentVerified, true);
});

test('extracts 18-19 digit Upwork job ID from ~02 Upwork URLs', () => {
  assert.equal(
    extractUpworkNumericJobIdFromUrl('https://www.upwork.com/jobs/~022128260491415618194'),
    '2128260491415618194',
  );
  assert.equal(
    extractUpworkNumericJobIdFromUrl('https://www.upwork.com/freelance-jobs/apply/Senior-AI-Engineer_~022128260491415618194/?referrer_url_path=/nx/search/jobs'),
    '2128260491415618194',
  );
});

test('returns null when URL is not a numeric ~02 Upwork job URL', () => {
  assert.equal(extractUpworkNumericJobIdFromUrl(''), null);
  assert.equal(extractUpworkNumericJobIdFromUrl('https://www.linkedin.com/jobs/view/401928374'), null);
  assert.equal(extractUpworkNumericJobIdFromUrl('https://www.upwork.com/jobs/~01abcdef1234567890'), null);
  assert.equal(extractUpworkNumericJobIdFromUrl('https://www.upwork.com/nx/search/jobs/?q=react'), null);
  assert.equal(extractUpworkNumericJobIdFromUrl('https://example.com/jobs/~022128260491415618194'), null);
});
