import { JobReportItem } from '../../core/models/pipeline.model';
import { DispatchTerminalComponent } from './dispatch-terminal.component';

describe('DispatchTerminalComponent.getClientBadge', () => {
  const baseJob: JobReportItem = {
    id: 'job-1',
    fitScore: 90,
    fitLabel: 'High',
    jobTitle: 'Product Designer for Software Startup',
    budget: 'HOURLY 10-30',
    clientCountry: 'United States',
    clientRating: 4.99,
    clientTotalSpent: 211236.47,
    verifiedPayment: 'Yes',
    paymentVerificationKnown: true,
    proposalsAlreadyIn: 4,
    contactNameFound: 'Hiring Team',
    coverLetter: '',
    proposalDocLink: '',
    applyLink: 'https://www.upwork.com/jobs/~1',
    status: 'Needs Review',
    dateScraped: '2026-12-09',
    scoreNotes: '',
    laneCategory: 'CORE_AI_UX',
    normalizedRole: 'AI Product Designer',
    suggestedProofStory: '',
    clientQualityScore: 100,
    clientHireRate: 67,
    clientFeedbackCount: 56,
    clientOpenJobsCount: 5,
    clientActiveContractsCount: 33,
    clientTotalHiresCount: 129,
  };

  it('renders coherent client solvency badge and explicit trust metrics (hires, hireRate, openJobs, activeContracts, stars and reviews)', () => {
    const badge = DispatchTerminalComponent.prototype.getClientBadge(baseJob);
    expect(badge.subtitle).toBe('100% Solvencia');
    expect(badge.scoreClass).toContain('34d399');
    expect(badge.desc).toContain('129 contrataciones');
    expect(badge.desc).toContain('33 activos');
    expect(badge.desc).toContain('5 abiertas');
    expect(badge.desc).toContain('67% contratación');
    expect(badge.desc).toContain('4.99★ (56 reseñas)');
  });

  it('renders caution badge for verified new client ($0 spend / 0 hires / 40% solvency)', () => {
    const badge = DispatchTerminalComponent.prototype.getClientBadge({
      ...baseJob,
      clientTotalSpent: 0,
      clientRating: 0,
      clientQualityScore: 40,
      clientHireRate: null,
      clientFeedbackCount: 0,
      clientOpenJobsCount: 1,
      clientActiveContractsCount: 0,
      clientTotalHiresCount: 0,
    });
    expect(badge.label).toBe('Pago Verificado · Nuevo');
    expect(badge.scoreClass).toContain('fbbf24');
    expect(badge.desc).toContain('sin contrataciones previas');
  });

  it('renders Login Required badge when paymentVerificationKnown is false', () => {
    const badge = DispatchTerminalComponent.prototype.getClientBadge({
      ...baseJob,
      verifiedPayment: 'No',
      paymentVerificationKnown: false,
      clientQualityScore: 50,
    });
    expect(badge.label).toBe('Login Required');
    expect(badge.desc).toContain('Login required');
  });
});
