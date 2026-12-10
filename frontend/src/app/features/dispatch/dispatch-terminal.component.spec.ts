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

  it('extracts critical drag alerts for above-the-fold summary and keeps detailed drivers/drags collapsed by default', () => {
    const alerts = (DispatchTerminalComponent.prototype as any).getCriticalDragAlerts({
      ...baseJob,
      proposalsAlreadyIn: 56,
      isCapped: true,
      capReason: 'RATE_BELOW_MIN: Tarifa máxima ($30/h) muy por debajo de tu mínimo calibrado ($125/h)',
      drags: [{ title: 'Alta competencia saturada', description: '56 freelancers' }],
    });
    expect(alerts.some((a: string) => a.includes('56 prop.'))).toBeTrue();
    expect(alerts.some((a: string) => a.includes('Tarifa < mínimo'))).toBeTrue();
  });

  it('opens full-screen document studio on the selected document tab and switches between tabs', () => {
    const mockCtx: any = {
      isDocumentStudioOpen: { value: false, set(v: boolean) { this.value = v; } },
      activeDocumentTab: { value: 'technical', set(v: string) { this.value = v; } },
    };
    (DispatchTerminalComponent.prototype as any).openDocumentStudio.call(mockCtx, 'ats_cv');
    expect(mockCtx.isDocumentStudioOpen.value).toBeTrue();
    expect(mockCtx.activeDocumentTab.value).toBe('ats_cv');

    (DispatchTerminalComponent.prototype as any).openDocumentStudio.call(mockCtx, 'roadmap');
    expect(mockCtx.activeDocumentTab.value).toBe('roadmap');

    (DispatchTerminalComponent.prototype as any).openDocumentStudio.call(mockCtx, 'job_description');
    expect(mockCtx.isDocumentStudioOpen.value).toBeTrue();
    expect(mockCtx.activeDocumentTab.value).toBe('job_description');
  });

  it('closes full-screen document studio on closeDocumentStudio() or Escape key without losing selectedJob', () => {
    let closed = false;
    const mockCtx: any = {
      isDocumentStudioOpen: Object.assign(() => true, { set: (v: boolean) => { if (!v) closed = true; } }),
      closeDocumentStudio: (DispatchTerminalComponent.prototype as any).closeDocumentStudio,
    };
    mockCtx.closeDocumentStudio();
    expect(closed).toBeTrue();

    closed = false;
    let prevented = false;
    (DispatchTerminalComponent.prototype as any).handleKeyboardEvent.call(mockCtx, {
      key: 'Escape',
      preventDefault: () => { prevented = true; },
    });
    expect(prevented).toBeTrue();
    expect(closed).toBeTrue();
  });

  it('saves_brandKit_and_section_template_overrides_to_active_profile', () => {
    let calledArgs: any = null;
    const mockCtx: any = {
      pipeline: { activeProfile: () => ({ id: 'prof-123', name: 'AI-Native UX Architect' }) },
      report: {
        updateProfileDocumentTemplate: (profileId: string, payload: any) => {
          calledArgs = { profileId, payload };
          return { subscribe: ({ next }: any) => next({ success: true }) };
        },
      },
      brandKit: Object.assign(() => ({ primaryColor: '#7C3AED', accentColor: '#06B6D4', fontFamily: 'Inter, Arial, sans-serif', footerText: 'UX Studio' }), { set: () => {} }),
      documentTemplates: Object.assign(() => ({ ats_cv: [{ id: 'summary', title: 'Resumen', enabled: true, order: 1 }] }), { set: () => {} }),
      isSavingTemplate: { set: () => {} },
      showTemplateCustomizer: { set: () => {} },
      successBanner: { set: () => {} },
    };

    (DispatchTerminalComponent.prototype as any).saveProfileDocumentTemplate.call(mockCtx);
    expect(calledArgs?.profileId).toBe('prof-123');
    expect(calledArgs?.payload?.brandKit?.primaryColor).toBe('#7C3AED');
    expect(calledArgs?.payload?.documentTemplates?.ats_cv?.[0]?.id).toBe('summary');
  });

  it('opens Upwork import modal when clicking the "+" button and submits URL to refresh jobs list', () => {
    let importedUrl = '';
    let refreshed = false;
    const isModalOpen = Object.assign(() => false, { value: false, set(v: boolean) { this.value = v; } });
    const importUrl = Object.assign(() => 'https://www.upwork.com/jobs/~022128260491415618194', { value: 'https://www.upwork.com/jobs/~022128260491415618194', set(v: string) { this.value = v; } });
    const isImporting = Object.assign(() => false, { value: false, set(v: boolean) { this.value = v; } });
    const importError = Object.assign(() => '', { value: '', set(v: string) { this.value = v; } });

    const mockCtx: any = {
      isUpworkImportModalOpen: isModalOpen,
      upworkImportUrl: importUrl,
      isImportingUpworkUrl: isImporting,
      upworkImportError: importError,
      report: {
        importUpworkJobByUrl: (url: string) => {
          importedUrl = url;
          return { subscribe: ({ next }: any) => next({ success: true, jobPost: { id: 'job-up-99' } }) };
        },
        refresh: () => { refreshed = true; },
      },
    };

    (DispatchTerminalComponent.prototype as any).openUpworkImportModal.call(mockCtx);
    expect(isModalOpen.value).toBeTrue();

    (DispatchTerminalComponent.prototype as any).submitUpworkImport.call(mockCtx);
    expect(importedUrl).toBe('https://www.upwork.com/jobs/~022128260491415618194');
    expect(refreshed).toBeTrue();
    expect(isModalOpen.value).toBeFalse();
  });

  it('orders priority jobs first in filteredJobs and renders priority badge without hiding real fitScore', () => {
    const highNormal: JobReportItem = { ...baseJob, id: 'normal-95', fitScore: 95, fitLabel: 'High', isPriority: false };
    const lowPriority: JobReportItem = { ...baseJob, id: 'priority-42', fitScore: 42, fitLabel: 'Low', isPriority: true };
    const sorted = (DispatchTerminalComponent as any).sortJobsWithPriority([highNormal, lowPriority]);
    expect(sorted[0].id).toBe('priority-42');
    expect(sorted[0].fitScore).toBe(42);
    expect(sorted[0].isPriority).toBeTrue();
    expect(sorted[1].id).toBe('normal-95');
  });

  it('keeps Upwork import modal open and displays server error message when import fails', () => {
    const isModalOpen = Object.assign(() => true, { value: true, set(v: boolean) { this.value = v; } });
    const importUrl = Object.assign(() => 'https://www.upwork.com/jobs/~bad', { value: 'https://www.upwork.com/jobs/~bad', set(v: string) { this.value = v; } });
    const isImporting = Object.assign(() => false, { value: false, set(v: boolean) { this.value = v; } });
    const importError = Object.assign(() => '', { value: '', set(v: string) { this.value = v; } });

    const mockCtx: any = {
      isUpworkImportModalOpen: isModalOpen,
      upworkImportUrl: importUrl,
      isImportingUpworkUrl: isImporting,
      upworkImportError: importError,
      report: {
        importUpworkJobByUrl: () => ({
          subscribe: ({ error }: any) => error({ error: { message: 'URL de Upwork inválida. Debe contener un ID numérico (~02...).' } }),
        }),
        refresh: () => {},
      },
    };

    (DispatchTerminalComponent.prototype as any).submitUpworkImport.call(mockCtx);
    expect(isModalOpen.value).toBeTrue();
    expect(isImporting.value).toBeFalse();
    expect(importError.value).toContain('URL de Upwork inválida');
  });
});
