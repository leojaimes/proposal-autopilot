import test, { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { ApifyJobAdapter } from './apify-job.adapter';

describe('ApifyJobAdapter - Unit Test Suite', () => {
  const mockApifyService: any = {
    runUpworkScraper: async () => [],
  };

  const adapter = new ApifyJobAdapter(mockApifyService);

  it('should extract and normalize both city and country from Upwork raw buyer/client/nation payload', () => {
    const rawWithBuyerLocation = {
      upwork_job_id: '~01982734',
      title: 'Full Stack Engineer (NestJS / Angular)',
      job_detail: 'Need an engineer for long-term project in LatAm.',
      buyer: {
        location: {
          city: 'Bogota',
          country: 'Colombia',
        },
      },
    };

    const normalized1 = adapter.normalizeRaw(rawWithBuyerLocation);
    assert.strictEqual(normalized1.clientCountry, 'Bogota, Colombia');

    const rawWithNation = {
      id: '~01982735',
      title: 'AI Solutions Architect',
      description: 'Looking for architect.',
      nation: 'Mexico/Guadalajara',
    };

    const normalized2 = adapter.normalizeRaw(rawWithNation);
    assert.strictEqual(normalized2.clientCountry, 'Guadalajara, Mexico');
  });

  it('preserves null proposalsCount and unknown payment verification when job_status is Login required', () => {
    const rawLoginRequired = {
      upwork_job_id: '2123821895508784111',
      title: 'AI Agent Engineer for Manufacturing',
      job_detail: 'Build an AI agent.',
      job_status: 'Login required',
      client_activity: null,
      buyer: null,
      isPaymentMethodVerified: null,
      publish_time: '2026-11-20T16:52:55.598Z',
    };

    const normalized = adapter.normalizeRaw(rawLoginRequired);
    assert.strictEqual(normalized.proposalsCount, null);
    assert.strictEqual(normalized.proposalsCountKnown, false);
    assert.strictEqual(normalized.paymentVerificationKnown, false);
    assert.strictEqual(normalized.isPaymentVerified, false);
  });

  it('normalizes hyperbach flat payload fields (applicants, date_posted, total_spent, payment_verified, price_min/max)', () => {
    const rawHyperbach = {
      id: '21190011223344',
      url: 'https://www.upwork.com/jobs/~01hyperbach',
      title: 'Senior UX Architect',
      description: 'Design system and AI workflows.',
      date_posted: '2026-11-07T14:15:21.442Z',
      client_total_applicants: 14,
      total_spent: 45000,
      buyer_payment_verified: true,
      buyer_score: 4.92,
      client_location: 'United States',
      buyer_city: 'Austin',
      price_type: 'hourly',
      price_min: 55,
      price_max: 85,
      hire_rate: 75,
      skills: ['Figma', 'Design Systems'],
    };

    const normalized = adapter.normalizeRaw(rawHyperbach);
    assert.strictEqual(normalized.proposalsCount, 14);
    assert.strictEqual(normalized.proposalsCountKnown, true);
    assert.strictEqual(normalized.clientTotalSpend, 45000);
    assert.strictEqual(normalized.isPaymentVerified, true);
    assert.strictEqual(normalized.paymentVerificationKnown, true);
    assert.strictEqual(normalized.clientRating, 4.92);
    assert.strictEqual(normalized.clientCountry, 'Austin, United States');
    assert.strictEqual(normalized.budgetType, 'HOURLY');
    assert.strictEqual(normalized.hourlyMin, 55);
    assert.strictEqual(normalized.hourlyMax, 85);
    assert.strictEqual(normalized.clientHireRate, 75);
    assert.ok(normalized.postedAt instanceof Date);
    assert.strictEqual(normalized.postedAtKnown, true);
  });

  it('keeps standard flash_mage/upwork normalization unchanged', () => {
    const rawFlashMage = {
      upwork_job_id: '2117426699895094374',
      title: 'Web application developer',
      job_detail: 'Build a NestJS + Angular platform.',
      budget_type: 'FIXED',
      budget: { type: 'FIXED', amount: 2500 },
      publish_time: '2026-11-03T01:21:07.687Z',
      isPaymentMethodVerified: true,
      client_activity: { totalApplicants: 24 },
      buyer: {
        stats: { score: 4.62, totalCharges: { amount: 2977.08 }, totalAssignments: 7, totalJobsWithHires: 7 },
        location: { country: 'United States', city: 'Austin' },
      },
      ontologySkills: [{ prefLabel: 'NestJS' }, { prefLabel: 'Angular' }],
    };

    const normalized = adapter.normalizeRaw(rawFlashMage);
    assert.strictEqual(normalized.externalId, '2117426699895094374');
    assert.strictEqual(normalized.proposalsCount, 24);
    assert.strictEqual(normalized.proposalsCountKnown, true);
    assert.strictEqual(normalized.budgetType, 'FIXED');
    assert.strictEqual(normalized.budgetFixed, 2500);
    assert.strictEqual(normalized.clientTotalSpend, 2977.08);
    assert.strictEqual(normalized.clientRating, 4.62);
    assert.strictEqual(normalized.clientHireRate, 100);
    assert.strictEqual(normalized.isPaymentVerified, true);
    assert.deepStrictEqual(normalized.skills, ['NestJS', 'Angular']);
  });

  it('extracts buyer feedbackCount, openJobsCount, activeContractsCount, and totalHiresCount from Upwork raw payload', () => {
    const rawWithClientTrust = {
      upwork_job_id: '2128260491415618194',
      title: 'Product Designer for Software Startup',
      job_detail: 'B2B SaaS compliance dashboard.',
      isPaymentMethodVerified: true,
      buyer: {
        stats: {
          score: 4.99,
          totalCharges: { amount: 211236.47 },
          feedbackCount: 56,
          totalAssignments: 129,
          totalJobsWithHires: 73,
          activeAssignmentsCount: 33,
        },
        jobs: { openCount: 5 },
        location: { country: 'United States', city: 'Sacramento' },
      },
    };

    const normalized = adapter.normalizeRaw(rawWithClientTrust);
    assert.strictEqual(normalized.clientFeedbackCount, 56);
    assert.strictEqual(normalized.clientOpenJobsCount, 5);
    assert.strictEqual(normalized.clientActiveContractsCount, 33);
    assert.strictEqual(normalized.clientTotalHiresCount, 129);
  });

  it('parses string hourly budget ranges like "10.0-30.0" into hourlyMin and hourlyMax', () => {
    const rawWithStringBudget = {
      upwork_job_id: '2128260491415618194',
      title: 'Product Designer for Software Startup',
      job_detail: 'B2B SaaS compliance dashboard.',
      budget_type: 'HOURLY',
      budget: '10.0-30.0',
    };

    const normalized = adapter.normalizeRaw(rawWithStringBudget);
    assert.strictEqual(normalized.budgetType, 'HOURLY');
    assert.strictEqual(normalized.hourlyMin, 10);
    assert.strictEqual(normalized.hourlyMax, 30);
    assert.strictEqual(normalized.budgetFixed, null);
  });
});

