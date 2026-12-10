import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { buildFitCalculationInput, buildMonotonicJobUpdateData, needsTaxonomyReprocessing, resolveJobPlatform, ScrapingController } from './scraping.controller';
import { FitCalculatorService } from '../scoring/services/fit-calculator.service';
import { RoleClassifierService } from '../scoring/services/role-classifier.service';

test('reprocesses jobs without a primary taxonomy assignment', () => {
  assert.equal(needsTaxonomyReprocessing(undefined), true);
});

test('reprocesses jobs with a primary assignment from an older classifier', () => {
  assert.equal(needsTaxonomyReprocessing({ classifierVersion: 'v1' }), true);
});

test('skips jobs with a current primary taxonomy assignment', () => {
  assert.equal(needsTaxonomyReprocessing({ classifierVersion: 'taxonomy-rules-v1' }), false);
});

test('resolves UPWORK as default platform for standard Upwork externalId', () => {
  const platform = resolveJobPlatform({ externalUpworkId: '~01abc987654321', rawApifyPayload: {} });
  assert.equal(platform, 'UPWORK');
});

test('resolves LINKEDIN platform when externalId has li: prefix or payload has _platform LINKEDIN', () => {
  assert.equal(resolveJobPlatform({ externalUpworkId: 'li:401928374' }), 'LINKEDIN');
  assert.equal(resolveJobPlatform({ externalUpworkId: 'random-id', rawApifyPayload: { _platform: 'LINKEDIN' } }), 'LINKEDIN');
});

test('resolves direct application (LINKEDIN style) when externalId has ext: prefix or payload has _platform CUSTOM', () => {
  assert.equal(resolveJobPlatform({ externalUpworkId: 'ext:171829384:abc' }), 'LINKEDIN');
  assert.equal(resolveJobPlatform({ externalUpworkId: 'custom-id', rawApifyPayload: { _platform: 'CUSTOM' } }), 'LINKEDIN');
});

test('returns shared market evidence independently of tenant snapshots', async () => {
  const controller = Object.assign(Object.create(ScrapingController.prototype), {
    tenantContext: { getTenantId: () => 'tenant-1' },
    resolveActiveProfile: async () => null,
    marketTrendCalculator: { calculate: () => new Map() },
    marketRadarOperations: { getHealth: async () => ({ latestSnapshotAsOf: null, latestCompletedScrapeAt: null }) },
    marketRadarMatrix: { calculateMatrix: async () => [] },
    prisma: {
      marketCategorySnapshot: { findMany: async () => [] },
      marketRadarDecision: { findMany: async () => [] },
      sharedUpworkJob: {
        findMany: async () => [
          { postedAt: new Date('2026-11-06T02:00:00.000Z'), segments: [{ segment: 'social-media-content' }] },
        ],
      },
      marketRadarCoveragePage: {
        findMany: async () => [{ segment: 'social-media-content', outputCursor: 'next-page' }],
      },
      marketHistoricalEstimate: { findMany: async () => [] },
    },
  }) as ScrapingController;

  const result = await controller.getPersistedMarketRadar();

  assert.deepEqual(result.data.categories, []);
  assert.deepEqual(result.data.sharedMarketEvidence, [{
    segment: 'social-media-content',
    sampleJobs: 1,
    oldestPostedAt: new Date('2026-11-06T02:00:00.000Z'),
    newestPostedAt: new Date('2026-11-06T02:00:00.000Z'),
    coverage: 'PARTIAL',
  }]);
});

test('persists platform, effective provider, and costUsd on BatchRun when a run finishes or fails', async () => {
  const prevProvider = process.env.UPWORK_SCRAPING_PROVIDER;
  process.env.UPWORK_SCRAPING_PROVIDER = 'LAMBDA';
  const batchUpdates: Array<{ where: any; data: any }> = [];

  try {
    const controller = Object.assign(Object.create(ScrapingController.prototype), {
      logger: { log: () => {}, warn: () => {}, error: () => {} },
      progressService: { emitProgress: () => {}, getLatestEvent: () => null },
      lambdaUpworkScraper: { scrapeJobs: async () => [] },
      apifyService: {
        runUpworkScraperWithMeta: async () => ({
          items: [],
          usageTotalUsd: 0.0375,
          runId: 'apify-run-42',
        }),
      },
      prisma: {
        positioningProfile: { findFirst: async () => null },
        scrapeConfig: { findFirst: async () => null },
        batchRun: {
          update: async (args: any) => {
            batchUpdates.push(args);
            return args;
          },
        },
      },
    }) as ScrapingController;

    await (controller as any).executeBatchPipeline('batch-1', 'tenant-1', ['AI UX'], 15, 'UPWORK');

    assert.equal(batchUpdates.length, 1);
    assert.equal(batchUpdates[0].data.platform, 'UPWORK');
    assert.equal(batchUpdates[0].data.provider, 'APIFY');
    assert.equal(batchUpdates[0].data.costUsd, 0.0375);
    assert.equal(batchUpdates[0].data.apifyRunId, 'apify-run-42');
    assert.equal(batchUpdates[0].data.status, 'COMPLETED');
  } finally {
    process.env.UPWORK_SCRAPING_PROVIDER = prevProvider;
  }
});

test('returns chronological scraping history with computed durationMs, null costUsd for legacy runs, and totalObservedCostUsd', async () => {
  const controller = Object.assign(Object.create(ScrapingController.prototype), {
    tenantContext: { getTenantId: () => 'tenant-1' },
    prisma: {
      batchRun: {
        findMany: async () => [
          {
            id: 'run-new',
            tenantId: 'tenant-1',
            platform: 'UPWORK',
            provider: 'APIFY',
            costUsd: '0.042500',
            apifyRunId: 'apify-1',
            startedAt: new Date('2026-12-03T10:00:00.000Z'),
            finishedAt: new Date('2026-12-03T10:00:45.500Z'),
            jobsFound: 30,
            highFitCount: 4,
            mediumFitCount: 10,
            status: 'COMPLETED',
          },
          {
            id: 'run-legacy',
            tenantId: 'tenant-1',
            platform: null,
            provider: null,
            costUsd: null,
            apifyRunId: null,
            startedAt: new Date('2026-11-20T17:18:57.000Z'),
            finishedAt: new Date('2026-11-20T17:19:43.000Z'),
            jobsFound: 30,
            highFitCount: 0,
            mediumFitCount: 0,
            status: 'COMPLETED',
          },
        ],
      },
    },
  }) as ScrapingController;

  const result = await (controller as any).getScrapingHistory();

  assert.equal(result.runs.length, 2);
  assert.equal(result.runs[0].durationMs, 45500);
  assert.equal(result.runs[0].costUsd, 0.0425);
  assert.equal(result.runs[1].durationMs, 46000);
  assert.equal(result.runs[1].costUsd, null);
  assert.equal(result.runs[1].provider, null);
  assert.equal(result.summary.totalRuns, 2);
  assert.equal(result.summary.observedCostRuns, 1);
  assert.equal(result.summary.totalObservedCostUsd, 0.0425);
});

test('preserves known proposalsCount, postedAt, and paymentVerification when re-scrape returns null values', () => {
  const existingPostedAt = new Date('2026-11-20T10:00:00.000Z');
  const existing = {
    proposalsCount: 12,
    proposalsCountKnown: true,
    postedAt: existingPostedAt,
    postedAtKnown: true,
    isPaymentVerified: true,
    paymentVerificationKnown: true,
  };
  const normalized = {
    title: 'AI Designer',
    description: 'Updated desc',
    budgetType: 'FIXED',
    budgetFixed: 2000,
    hourlyMin: null,
    hourlyMax: null,
    clientCountry: 'United States',
    clientRating: 4.9,
    clientTotalSpend: 10000,
    proposalsCount: null,
    proposalsCountKnown: false,
    isPaymentVerified: false,
    paymentVerificationKnown: false,
    jobUrl: 'https://www.upwork.com/jobs/~01',
    postedAt: null,
    postedAtKnown: false,
  };

  const updateData = buildMonotonicJobUpdateData(existing, normalized as any, { _platform: 'UPWORK' }, 'batch-2');
  assert.equal(updateData.proposalsCount, 12);
  assert.equal(updateData.proposalsCountKnown, true);
  assert.equal(updateData.postedAt, existingPostedAt);
  assert.equal(updateData.postedAtKnown, true);
  assert.equal(updateData.isPaymentVerified, true);
  assert.equal(updateData.paymentVerificationKnown, true);
});

test('updates proposalsCount, batchRunId, and _lastObservedAt when re-scrape returns valid observations', () => {
  const existingPostedAt = new Date('2026-11-20T10:00:00.000Z');
  const newPostedAt = new Date('2026-11-20T10:05:00.000Z');
  const existing = {
    proposalsCount: 4,
    proposalsCountKnown: true,
    postedAt: existingPostedAt,
    postedAtKnown: true,
    isPaymentVerified: false,
    paymentVerificationKnown: false,
  };
  const normalized = {
    title: 'AI Designer',
    description: 'Updated desc',
    budgetType: 'FIXED',
    budgetFixed: 2500,
    hourlyMin: null,
    hourlyMax: null,
    clientCountry: 'United States',
    clientRating: 4.9,
    clientTotalSpend: 10000,
    proposalsCount: 19,
    proposalsCountKnown: true,
    isPaymentVerified: true,
    paymentVerificationKnown: true,
    jobUrl: 'https://www.upwork.com/jobs/~01',
    postedAt: newPostedAt,
    postedAtKnown: true,
  };

  const updateData = buildMonotonicJobUpdateData(existing, normalized as any, { _platform: 'UPWORK' }, 'batch-3');
  assert.equal(updateData.proposalsCount, 19);
  assert.equal(updateData.proposalsCountKnown, true);
  assert.equal(updateData.postedAt, newPostedAt);
  assert.equal(updateData.isPaymentVerified, true);
  assert.equal((updateData as any).batchRun?.connect?.id, 'batch-3');
  assert.ok(typeof (updateData.rawApifyPayload as any)?._lastObservedAt === 'string');
});

test('returns null proposalsAlreadyIn in getDailyReport when proposalsCountKnown is false', async () => {
  const controller = Object.assign(Object.create(ScrapingController.prototype), {
    tenantContext: { getTenantId: () => 'tenant-1' },
    resolveActiveProfile: async () => null,
    prisma: {
      scrapeConfig: { findFirst: async () => null },
      jobPost: {
        findMany: async () => [
          {
            id: 'job-unknown-prop',
            title: 'AI Designer',
            description: 'Desc',
            budgetType: 'NOT_SHOWN',
            budgetFixed: null,
            hourlyMin: null,
            hourlyMax: null,
            clientCountry: 'United States',
            clientRating: 4.9,
            clientTotalSpend: 10000,
            proposalsCount: 0,
            proposalsCountKnown: false,
            isPaymentVerified: false,
            jobUrl: 'https://www.upwork.com/jobs/~01',
            externalUpworkId: '~01',
            postedAt: new Date('2026-12-03T10:00:00.000Z'),
            createdAt: new Date('2026-12-03T10:05:00.000Z'),
            status: 'NEEDS_REVIEW',
            rawApifyPayload: {},
            fitEvaluations: [{
              overallScore: 60,
              fitTier: 'MEDIUM',
              strategicLane: 'CORE_AI_UX',
              normalizedRole: 'AI Designer',
              skillScore: 80,
              aiFeasibilityScore: 80,
              clientQualityScore: 80,
              recencyScore: 90,
              isCapped: false,
              capReason: null,
              detectedGaps: null,
              suggestedProofStory: null,
              status: 'NEEDS_REVIEW',
            }],
            proposals: [],
          },
        ],
      },
    },
  }) as ScrapingController;

  const report = await controller.getDailyReport();
  assert.equal(report.length, 1);
  assert.equal(report[0].proposalsAlreadyIn, null);
  assert.equal(report[0].drivers.some((d) => d.title === 'Ventana dorada de postulación'), false);
});

test('prioritizes active recent jobs over expired (>7d) or skipped jobs in getDailyReport', async () => {
  const now = new Date();
  const tenDaysAgo = new Date(now.getTime() - 10 * 24 * 3600 * 1000);
  const controller = Object.assign(Object.create(ScrapingController.prototype), {
    tenantContext: { getTenantId: () => 'tenant-1' },
    resolveActiveProfile: async () => null,
    prisma: {
      scrapeConfig: { findFirst: async () => null },
      jobPost: {
        findMany: async () => [
          {
            id: 'old-high',
            title: 'Old Frozen Job',
            description: 'Desc',
            budgetType: 'NOT_SHOWN',
            budgetFixed: null,
            hourlyMin: null,
            hourlyMax: null,
            clientCountry: 'United States',
            clientRating: 4.9,
            clientTotalSpend: 10000,
            proposalsCount: 2,
            proposalsCountKnown: true,
            isPaymentVerified: true,
            jobUrl: 'https://www.upwork.com/jobs/~old',
            externalUpworkId: '~old',
            postedAt: tenDaysAgo,
            createdAt: tenDaysAgo,
            status: 'NEEDS_REVIEW',
            rawApifyPayload: {},
            fitEvaluations: [{ overallScore: 95, fitTier: 'HIGH', strategicLane: 'CORE_AI_UX', normalizedRole: 'AI', skillScore: 95, aiFeasibilityScore: 100, clientQualityScore: 95, recencyScore: 100, isCapped: false, capReason: null, detectedGaps: null, suggestedProofStory: null, status: 'NEEDS_REVIEW' }],
            proposals: [],
          },
          {
            id: 'fresh-med',
            title: 'Fresh Active Job',
            description: 'Desc',
            budgetType: 'NOT_SHOWN',
            budgetFixed: null,
            hourlyMin: null,
            hourlyMax: null,
            clientCountry: 'United States',
            clientRating: 4.9,
            clientTotalSpend: 10000,
            proposalsCount: 3,
            proposalsCountKnown: true,
            isPaymentVerified: true,
            jobUrl: 'https://www.upwork.com/jobs/~fresh',
            externalUpworkId: '~fresh',
            postedAt: now,
            createdAt: now,
            status: 'NEEDS_REVIEW',
            rawApifyPayload: {},
            fitEvaluations: [{ overallScore: 70, fitTier: 'MEDIUM', strategicLane: 'CORE_AI_UX', normalizedRole: 'AI', skillScore: 75, aiFeasibilityScore: 100, clientQualityScore: 90, recencyScore: 100, isCapped: false, capReason: null, detectedGaps: null, suggestedProofStory: null, status: 'NEEDS_REVIEW' }],
            proposals: [],
          },
        ],
      },
    },
  }) as ScrapingController;

  const report = await controller.getDailyReport();
  assert.equal(report[0].id, 'fresh-med');
  assert.equal(report[1].id, 'old-high');
});

test('does not emit "Vacante ultra fresca (<6h)" driver in getDailyReport when postedAt is 21 hours old', async () => {
  const h21Ago = new Date(Date.now() - 21 * 3600 * 1000);
  const controller = Object.assign(Object.create(ScrapingController.prototype), {
    tenantContext: { getTenantId: () => 't-1' },
    resolveActiveProfile: async () => null,
    prisma: {
      scrapeConfig: { findFirst: async () => null },
      jobPost: {
        findMany: async () => [
          {
            id: 'job-21h',
            title: 'Editorial Figma Designer',
            description: 'Desc',
            budgetType: 'NOT_SHOWN',
            budgetFixed: null,
            hourlyMin: null,
            hourlyMax: null,
            clientCountry: 'United States',
            clientRating: 4.7,
            clientTotalSpend: 73889,
            proposalsCount: 56,
            proposalsCountKnown: true,
            isPaymentVerified: true,
            paymentVerificationKnown: true,
            jobUrl: 'https://www.upwork.com/jobs/~21h',
            externalUpworkId: '~21h',
            postedAt: h21Ago,
            postedAtKnown: true,
            createdAt: h21Ago,
            status: 'NEEDS_REVIEW',
            rawApifyPayload: {},
            fitEvaluations: [{ overallScore: 60, fitTier: 'MEDIUM', strategicLane: 'CORE_AI_UX', normalizedRole: 'Designer', skillScore: 95, aiFeasibilityScore: 20, clientQualityScore: 100, recencyScore: 90, isCapped: false, capReason: null, detectedGaps: null, suggestedProofStory: null, status: 'NEEDS_REVIEW' }],
            proposals: [],
          },
        ],
      },
    },
  }) as ScrapingController;

  const report = await controller.getDailyReport();
  const titles = (report[0].drivers || []).map((d: any) => d.title);
  assert.equal(titles.includes('Vacante ultra fresca (<6h)'), false);
});

test('refreshRecentTopCandidates refreshes eligible <=48h jobs without touching Proposals and handles detail + not-found + costUsd', async () => {
  const now = new Date();
  const h12Ago = new Date(now.getTime() - 12 * 3600_000);
  const jobUpdates: any[] = [];
  const fitUpdates: any[] = [];
  let capturedMaxCharge: number | undefined;
  let claudeCalled = false;

  const detailJob = { id: 'j-det', externalUpworkId: '2128260491415618194', title: 'PM AI', description: 'Hands-on PM', status: 'NEEDS_REVIEW', proposalsCount: 5, proposalsCountKnown: true, isPaymentVerified: true, paymentVerificationKnown: true, postedAt: h12Ago, postedAtKnown: true, clientTotalSpend: 10000, clientRating: 4.9, clientCountry: 'United States', rawApifyPayload: { buyer: { location: { country: 'United States' } } }, fitEvaluations: [{ fitTier: 'HIGH', overallScore: 88 }] };
  const missingJob = { id: 'j-nf', externalUpworkId: '2128267817227759892', title: 'UI/UX Prototype', description: 'Figma clean', status: 'NEEDS_REVIEW', proposalsCount: 4, proposalsCountKnown: true, isPaymentVerified: true, paymentVerificationKnown: true, postedAt: h12Ago, postedAtKnown: true, clientTotalSpend: 5000, clientRating: 5, clientCountry: 'United States', rawApifyPayload: { ontologySkills: [{ prefLabel: 'Figma' }] }, fitEvaluations: [{ fitTier: 'HIGH', overallScore: 90 }] };

  const controller = Object.assign(Object.create(ScrapingController.prototype), {
    logger: { log: () => {}, warn: () => {} },
    apifyAdapter: { normalizeRaw: (raw: any) => ({ title: raw.title, description: raw.job_detail, budgetType: 'NOT_SHOWN', budgetFixed: null, hourlyMin: null, hourlyMax: null, clientCountry: 'United States', clientRating: 4.9, clientTotalSpend: 10000, proposalsCount: raw.client_activity?.totalApplicants ?? null, proposalsCountKnown: raw.client_activity?.totalApplicants != null, isPaymentVerified: true, paymentVerificationKnown: true, postedAt: h12Ago, postedAtKnown: true, skills: ['Figma'], clientHireRate: null, jobUrl: raw.link }) },
    apifyService: { runUpworkUpdateByIdsWithMeta: async (ids: string[], opts: any) => { capturedMaxCharge = opts?.maxTotalChargeUsd; return { runId: 'upd-1', usageTotalUsd: 0.001, items: [{ upwork_job_id: '2128260491415618194', type: 'detail', title: 'PM AI', job_detail: 'Hands-on PM', publish_time: h12Ago.toISOString(), isPaymentMethodVerified: true, client_activity: { totalApplicants: 60 } }, { id: 0, upwork_job_id: '2128267817227759892', type: 'not found', title: '', job_detail: null, buyer: null }] }; } },
    fitCalculator: { calculate: (inp: any) => ({ overallScore: inp.isUnavailableListing ? 20 : 65, fitTier: inp.isUnavailableListing ? 'LOW' : 'MEDIUM', recencyScore: 100, isCapped: Boolean(inp.isUnavailableListing), capReason: inp.isUnavailableListing ? 'EXPIRED_LISTING: unavailable' : null, summaryRationale: 'ok' }) },
    claudeProposal: { generate: async () => { claudeCalled = true; throw new Error('Should not regenerate proposal'); } },
    prisma: { jobPost: { findMany: async () => [detailJob, missingJob], update: async (args: any) => { jobUpdates.push(args); const base = args.where.id === 'j-det' ? detailJob : missingJob; return { ...base, ...args.data }; } }, fitEvaluation: { updateMany: async (args: any) => { fitUpdates.push(args); return { count: 1 }; } } },
  }) as any;

  const res = await controller.refreshRecentTopCandidates({ tenantId: 't-1', activeProfile: { id: 'p-1', geoFilterMode: 'WEIGHTED_PREFERENCE' }, scrapeConfig: { searchKeywords: ['AI PM'], targetCountries: [], excludedCountries: [] }, excludeIds: [], excludeExternalIds: new Set(), baseCostUsd: null, batchRunId: 'b-1' });

  assert.equal(capturedMaxCharge, 0.02);
  assert.equal(res.refreshedCount, 2);
  assert.equal(res.costUsd, 0.001);
  assert.equal(claudeCalled, false);
  const nfUpdate = jobUpdates.find(u => u.where.id === 'j-nf');
  assert.equal(nfUpdate.data.title, undefined);
  assert.equal(nfUpdate.data.rawApifyPayload._listingUnavailable, true);
  assert.ok(fitUpdates.some(f => f.where.jobPostId === 'j-nf' && f.data.capReason === 'EXPIRED_LISTING: unavailable'));
});

test('preserves baseCostUsd and completes safely without updating jobs when Apify selective refresh throws', async () => {
  const now = new Date();
  const h12Ago = new Date(now.getTime() - 12 * 3600_000);
  let updateCalled = false;
  let warnMsg = '';

  const controller = Object.assign(Object.create(ScrapingController.prototype), {
    logger: { log: () => {}, warn: (msg: string) => { warnMsg = msg; } },
    apifyService: {
      runUpworkUpdateByIdsWithMeta: async () => {
        throw new Error('Apify 503 timeout');
      },
    },
    prisma: {
      jobPost: {
        findMany: async () => [{
          id: 'j-fail',
          externalUpworkId: '2128260491415618194',
          status: 'NEEDS_REVIEW',
          postedAt: h12Ago,
          postedAtKnown: true,
          rawApifyPayload: {},
          fitEvaluations: [{ fitTier: 'HIGH', overallScore: 88 }],
        }],
        update: async () => { updateCalled = true; return {}; },
      },
      fitEvaluation: { updateMany: async () => { updateCalled = true; return { count: 0 }; } },
    },
  }) as any;

  const res = await controller.refreshRecentTopCandidates({
    tenantId: 't-1',
    activeProfile: { id: 'p-1' },
    scrapeConfig: null,
    excludeIds: [],
    excludeExternalIds: new Set(),
    baseCostUsd: 0.0425,
    batchRunId: 'b-err',
  });

  assert.equal(res.costUsd, 0.0425);
  assert.equal(res.refreshedCount, 0);
  assert.deepEqual(res.refreshedJobIds, []);
  assert.equal(updateCalled, false);
  assert.ok(warnMsg.includes('Apify 503 timeout'));
});

test('buildFitCalculationInput preserves geoFilterMode, searchKeywords, client hiring metrics, and monotonic known flags', () => {
  const postedAt = new Date('2026-12-08T10:00:00.000Z');
  const input = buildFitCalculationInput({
    job: {
      title: 'Senior AI UX Architect',
      description: 'Design AI agent workflows',
      clientTotalSpend: 25000,
      clientRating: 4.9,
      clientCountry: 'Spain',
      proposalsCount: 4,
      proposalsCountKnown: true,
      isPaymentVerified: true,
      postedAt,
      postedAtKnown: true,
      rawApifyPayload: {
        client_activity: {
          totalHired: 12,
          numberOfPositionsToHire: 2,
          totalInvitedToInterview: 5,
        },
      },
    },
    normalized: {
      skills: ['UX Architecture', 'AI'],
      clientHireRate: 78,
      clientFeedbackCount: 56,
      clientOpenJobsCount: 5,
      clientActiveContractsCount: 33,
      clientTotalHiresCount: 129,
      paymentVerificationKnown: true,
      proposalsCount: null,
      postedAt: null,
    },
    activeProfile: {
      coreRoles: ['AI UX Architect'],
      hybridRoles: [],
      tangentialRoles: [],
      excludedRoles: [],
      weightSkill: 0.4,
      weightAi: 0.2,
      weightClient: 0.2,
      weightRecency: 0.2,
      geoFilterMode: 'WEIGHTED_PREFERENCE',
      searchKeywords: ['AI UX', 'Design Systems'],
    },
    scrapeConfig: {
      searchKeywords: [],
      targetCountries: ['United States'],
      excludedCountries: ['India'],
    },
  });

  assert.equal(input.geoFilterMode, 'WEIGHTED_PREFERENCE');
  assert.deepEqual(input.activeQueries, ['AI UX', 'Design Systems']);
  assert.equal(input.clientHireRate, 78);
  assert.equal(input.clientFeedbackCount, 56);
  assert.equal(input.clientOpenJobsCount, 5);
  assert.equal(input.clientActiveContractsCount, 33);
  assert.equal(input.clientTotalHiresCount, 129);
  assert.equal(input.paymentVerificationKnown, true);
  assert.equal(input.source, 'UPWORK');
  assert.equal(input.totalHired, 12);
  assert.equal(input.positionsToHire, 2);
  assert.equal(input.totalInvitedToInterview, 5);
  assert.equal(input.proposalsCount, 4);
  assert.equal(input.postedDate, postedAt);
});

test('reprocessExistingJobs uses platform-specific adapter and produces identical FitScoreOutput to scraping', async () => {
  const fitCalculator = new FitCalculatorService(new RoleClassifierService());
  const postedAt = new Date('2026-12-08T10:00:00.000Z');
  const activeProfile = {
    id: 'prof-1',
    coreRoles: ['AI UX Architect'],
    hybridRoles: [],
    tangentialRoles: [],
    excludedRoles: [],
    weightSkill: 0.4,
    weightAi: 0.2,
    weightClient: 0.2,
    weightRecency: 0.2,
    geoFilterMode: 'WEIGHTED_PREFERENCE',
    searchKeywords: ['AI UX'],
  };
  const scrapeConfig = {
    searchKeywords: [],
    targetCountries: ['United States'],
    excludedCountries: [],
  };
  const upworkNormalized = {
    title: 'AI UX Architect',
    description: 'Build AI UX workflows',
    skills: ['AI UX'],
    clientTotalSpend: 10000,
    clientRating: 4.9,
    clientCountry: 'Spain',
    clientHireRate: 80,
    proposalsCount: null,
    isPaymentVerified: true,
    postedAt: null,
  };
  const upworkJob = {
    id: 'job-up',
    externalUpworkId: '~01upwork',
    title: 'AI UX Architect',
    description: 'Build AI UX workflows',
    clientTotalSpend: 10000,
    clientRating: 4.9,
    clientCountry: 'Spain',
    proposalsCount: 3,
    proposalsCountKnown: true,
    isPaymentVerified: true,
    postedAt,
    postedAtKnown: true,
    taxonomyClassificationState: 'CLASSIFIED',
    rawApifyPayload: {
      client_activity: { totalHired: 5, numberOfPositionsToHire: 1, totalInvitedToInterview: 2 },
    },
  };
  const linkedinJob = {
    id: 'job-li',
    externalUpworkId: 'li:999',
    title: 'AI UX Lead',
    description: 'Lead AI UX',
    clientTotalSpend: 0,
    clientRating: 0,
    clientCountry: null,
    proposalsCount: 0,
    proposalsCountKnown: false,
    isPaymentVerified: true,
    postedAt,
    postedAtKnown: true,
    taxonomyClassificationState: 'CLASSIFIED',
    rawApifyPayload: { _platform: 'LINKEDIN' },
  };

  const expectedScrapingOutput = fitCalculator.calculate(
    buildFitCalculationInput({ job: upworkJob, normalized: upworkNormalized, activeProfile, scrapeConfig }),
  );

  const upserts = new Map<string, any>();
  let linkedinCalls = 0;
  const controller = Object.assign(Object.create(ScrapingController.prototype), {
    logger: { log: () => {}, warn: () => {} },
    tenantContext: { getTenantId: () => 't-1' },
    resolveActiveProfile: async () => activeProfile,
    marketTaxonomyAssignments: { loadActiveRules: async () => [{ taxonomyVersion: 1 }] },
    progressService: { emitProgress: () => {}, getLatestEvent: () => null },
    taxonomyClassificationWork: { queueForJob: async () => {} },
    taxonomyClassificationEvents: { enqueue: () => {}, drain: async () => {} },
    marketRadarOperations: { rebuildAfterSuccessfulBatch: async () => ({ categories: 0 }) },
    fitCalculator,
    apifyAdapter: { normalizeRaw: () => upworkNormalized },
    linkedInAdapter: {
      normalizeRaw: () => {
        linkedinCalls++;
        return { ...upworkNormalized, title: 'AI UX Lead', description: 'Lead AI UX' };
      },
    },
    prisma: {
      jobPost: {
        findMany: async (args: any) => (args?.where?.rawApifyPayload ? [upworkJob, linkedinJob] : []),
      },
      scrapeConfig: { findFirst: async () => scrapeConfig },
      jobCategoryAssignment: { findMany: async () => [{ jobPostId: 'job-up', classifierVersion: 'taxonomy-rules-v1' }, { jobPostId: 'job-li', classifierVersion: 'taxonomy-rules-v1' }] },
      fitEvaluation: {
        upsert: async (args: any) => { upserts.set(args.where.uq_job_post_profile.jobPostId, args.update); },
      },
    },
  }) as any;

  await controller.reprocessExistingJobs();

  const persisted = upserts.get('job-up');
  assert.equal(linkedinCalls, 1);
  assert.equal(persisted.overallScore, expectedScrapingOutput.overallScore);
  assert.equal(persisted.fitTier, expectedScrapingOutput.fitTier);
  assert.equal(persisted.capReason, expectedScrapingOutput.capReason);
});

test('scrapes Upwork job by URL via Apify, normalizes, scores with active profile, and persists jobPost with fitEvaluation and proposal', async () => {
  let apifyIds: string[] = [];
  let upsertedJob: any = null;
  let upsertedEval: any = null;
  let upsertedProposal: any = null;
  const controller = Object.assign(Object.create(ScrapingController.prototype), {
    logger: { log: () => {}, warn: () => {} },
    tenantContext: { getTenantId: () => 'tenant-1' },
    resolveActiveProfile: async () => ({ id: 'prof-1', personaName: 'AI Architect', coreRoles: ['ai engineer'], hybridRoles: [], tangentialRoles: [], excludedRoles: [], searchKeywords: ['ai'], weightSkill: 40, weightAi: 30, weightClient: 20, weightRecency: 10 }),
    apifyService: {
      runUpworkUpdateByIdsWithMeta: async (ids: string[]) => {
        apifyIds = ids;
        return {
          runId: 'run-import-1',
          usageTotalUsd: 0.001,
          items: [{ upwork_job_id: '2128260491415618194', type: 'detail', title: 'Senior AI Engineer', job_detail: 'Build LangGraph agents', publish_time: new Date().toISOString(), isPaymentMethodVerified: true }],
        };
      },
    },
    apifyAdapter: {
      normalizeRaw: (raw: any) => ({
        externalId: raw.upwork_job_id, title: raw.title, description: raw.job_detail, companyName: 'Upwork Client',
        budgetType: 'HOURLY', budgetFixed: null, hourlyMin: 60, hourlyMax: 90, clientCountry: 'United States',
        clientRating: 5, clientTotalSpend: 50000, proposalsCount: 5, proposalsCountKnown: true,
        isPaymentVerified: true, paymentVerificationKnown: true, jobUrl: 'https://www.upwork.com/jobs/~022128260491415618194',
        postedAt: new Date(), postedAtKnown: true, skills: ['Python', 'LangGraph'], rawPayload: raw,
      }),
    },
    fitCalculator: new FitCalculatorService(new RoleClassifierService()),
    prisma: {
      scrapeConfig: { findFirst: async () => null },
      jobPost: { upsert: async (args: any) => { upsertedJob = { id: 'job-imported-1', ...args.create }; return upsertedJob; } },
      fitEvaluation: { upsert: async (args: any) => { upsertedEval = args.create; return upsertedEval; } },
      proposal: { upsert: async (args: any) => { upsertedProposal = args.create; return upsertedProposal; } },
    },
  }) as any;

  const result = await controller.importUpworkJobByUrl({ url: 'https://www.upwork.com/jobs/~022128260491415618194' });
  assert.deepEqual(apifyIds, ['2128260491415618194']);
  assert.equal(upsertedJob.externalUpworkId, '2128260491415618194');
  assert.equal(upsertedJob.rawApifyPayload._platform, 'UPWORK');
  assert.ok(typeof upsertedEval.overallScore === 'number');
  assert.equal(upsertedProposal.jobPostId, 'job-imported-1');
  assert.equal(result.success, true);
  assert.equal(result.jobPost.id, 'job-imported-1');
});

test('marks imported Upwork job as priority in rawApifyPayload without altering its real fit score', async () => {
  let upsertedJob: any = null;
  let upsertedEval: any = null;
  const controller = Object.assign(Object.create(ScrapingController.prototype), {
    logger: { log: () => {}, warn: () => {} },
    tenantContext: { getTenantId: () => 'tenant-1' },
    resolveActiveProfile: async () => ({ id: 'prof-1', personaName: 'AI Architect', coreRoles: [], hybridRoles: [], tangentialRoles: [], excludedRoles: [], searchKeywords: [], weightSkill: 40, weightAi: 30, weightClient: 20, weightRecency: 10 }),
    apifyService: {
      runUpworkUpdateByIdsWithMeta: async () => ({
        runId: 'run-2',
        usageTotalUsd: 0.001,
        items: [{ upwork_job_id: '2128260491415618194', type: 'detail', title: 'WordPress Basic Site', job_detail: 'Simple blog setup', publish_time: new Date().toISOString(), isPaymentMethodVerified: false }],
      }),
    },
    apifyAdapter: {
      normalizeRaw: (raw: any) => ({
        externalId: raw.upwork_job_id, title: raw.title, description: raw.job_detail, companyName: 'Client',
        budgetType: 'FIXED', budgetFixed: 200, hourlyMin: null, hourlyMax: null, clientCountry: 'India',
        clientRating: 0, clientTotalSpend: 0, proposalsCount: 20, proposalsCountKnown: true,
        isPaymentVerified: false, paymentVerificationKnown: true, jobUrl: 'https://www.upwork.com/jobs/~022128260491415618194',
        postedAt: new Date(), postedAtKnown: true, skills: ['WordPress'], rawPayload: raw,
      }),
    },
    fitCalculator: new FitCalculatorService(new RoleClassifierService()),
    prisma: {
      scrapeConfig: { findFirst: async () => null },
      jobPost: { upsert: async (args: any) => { upsertedJob = { id: 'job-low-1', ...args.create }; return upsertedJob; } },
      fitEvaluation: { upsert: async (args: any) => { upsertedEval = args.create; return upsertedEval; } },
      proposal: { upsert: async (args: any) => args.create },
    },
  }) as any;

  await controller.importUpworkJobByUrl({ url: 'https://www.upwork.com/jobs/~022128260491415618194' });
  assert.equal(upsertedJob.rawApifyPayload._isPriority, true);
  assert.ok(upsertedEval.overallScore < 100);
});

test('orders priority jobs first in getDailyReport regardless of fitScore while keeping real fitScore', async () => {
  const now = new Date();
  const baseEval = { fitTier: 'HIGH', strategicLane: 'CORE_AI_UX', normalizedRole: 'AI', skillScore: 80, aiFeasibilityScore: 80, clientQualityScore: 80, recencyScore: 80, isCapped: false, capReason: null, detectedGaps: null, suggestedProofStory: null, status: 'NEEDS_REVIEW' };
  const baseJob = { description: 'Desc', budgetType: 'NOT_SHOWN', budgetFixed: null, hourlyMin: null, hourlyMax: null, clientCountry: 'United States', clientRating: 4.9, clientTotalSpend: 10000, proposalsCount: 3, proposalsCountKnown: true, isPaymentVerified: true, postedAt: now, createdAt: now, status: 'NEEDS_REVIEW', proposals: [] };
  const controller = Object.assign(Object.create(ScrapingController.prototype), {
    tenantContext: { getTenantId: () => 't-1' },
    resolveActiveProfile: async () => null,
    prisma: {
      scrapeConfig: { findFirst: async () => null },
      jobPost: {
        findMany: async () => [
          { ...baseJob, id: 'normal-95', title: 'High Fit Normal', jobUrl: 'https://www.upwork.com/jobs/~95', externalUpworkId: '~95', rawApifyPayload: {}, fitEvaluations: [{ ...baseEval, overallScore: 95 }] },
          { ...baseJob, id: 'priority-42', title: 'Imported Priority', jobUrl: 'https://www.upwork.com/jobs/~42', externalUpworkId: '~42', rawApifyPayload: { _isPriority: true }, fitEvaluations: [{ ...baseEval, overallScore: 42, fitTier: 'LOW' }] },
        ],
      },
    },
  }) as ScrapingController;

  const report = await controller.getDailyReport();
  assert.equal(report[0].id, 'priority-42');
  assert.equal((report[0] as any).isPriority, true);
  assert.equal(report[0].fitScore, 42);
  assert.equal(report[1].id, 'normal-95');
});

test('rejects invalid Upwork URLs with BadRequestException and unavailable listings with NotFoundException', async () => {
  const controller = Object.assign(Object.create(ScrapingController.prototype), {
    tenantContext: { getTenantId: () => 't-1' },
    apifyService: {
      runUpworkUpdateByIdsWithMeta: async () => ({ runId: 'run-nf', usageTotalUsd: 0, items: [{ id: 0, upwork_job_id: '2128260491415618194', type: 'not found' }] }),
    },
  }) as any;

  await assert.rejects(() => controller.importUpworkJobByUrl({ url: 'https://linkedin.com/jobs/view/123' }), /URL de Upwork inválida/);
  await assert.rejects(() => controller.importUpworkJobByUrl({ url: 'https://www.upwork.com/jobs/~022128260491415618194' }), /No se pudo obtener la vacante/);
});

test('updates existing jobPost as priority without duplicating when importing an already-saved Upwork URL', async () => {
  let upsertArgs: any = null;
  const controller = Object.assign(Object.create(ScrapingController.prototype), {
    logger: { log: () => {}, warn: () => {} },
    tenantContext: { getTenantId: () => 't-1' },
    resolveActiveProfile: async () => null,
    apifyService: {
      runUpworkUpdateByIdsWithMeta: async () => ({
        runId: 'run-dup', usageTotalUsd: 0.001,
        items: [{ upwork_job_id: '2128260491415618194', type: 'detail', title: 'Existing Job', job_detail: 'Updated desc', publish_time: new Date().toISOString() }],
      }),
    },
    apifyAdapter: {
      normalizeRaw: (raw: any) => ({
        externalId: raw.upwork_job_id, title: raw.title, description: raw.job_detail, companyName: 'Client',
        budgetType: 'NOT_SHOWN', budgetFixed: null, hourlyMin: null, hourlyMax: null, clientCountry: 'US',
        clientRating: 5, clientTotalSpend: 1000, proposalsCount: 2, proposalsCountKnown: true,
        isPaymentVerified: true, paymentVerificationKnown: true, jobUrl: 'https://www.upwork.com/jobs/~022128260491415618194',
        postedAt: new Date(), postedAtKnown: true, skills: [], rawPayload: raw,
      }),
    },
    fitCalculator: new FitCalculatorService(new RoleClassifierService()),
    prisma: {
      scrapeConfig: { findFirst: async () => null },
      jobPost: {
        upsert: async (args: any) => {
          upsertArgs = args;
          return { id: 'existing-id-1', ...args.update };
        },
      },
    },
  }) as any;

  const res = await controller.importUpworkJobByUrl({ url: 'https://www.upwork.com/jobs/~022128260491415618194' });
  assert.deepEqual(upsertArgs.where.uq_tenant_external_job, { tenantId: 't-1', externalUpworkId: '2128260491415618194' });
  assert.equal(upsertArgs.update.rawApifyPayload._isPriority, true);
  assert.equal(res.jobPost.id, 'existing-id-1');
});
