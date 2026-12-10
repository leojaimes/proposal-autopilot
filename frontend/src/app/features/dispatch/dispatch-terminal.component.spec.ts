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

  it('hydrates_job_page_studio_tab_and_lang_from_url_snapshot_without_overwriting_params_during_load', () => {
    const navCalls: any[] = [];
    const jobs = Array.from({ length: 20 }, (_, i) => ({
      id: `job-${i + 1}`,
      jobTitle: `Job ${i + 1}`,
      fitScore: 80,
      fitLabel: 'High',
    }));

    const mockCtx: any = {
      hasHydratedFromUrl: false,
      initialUrlParams: { job: 'job-17', doc: 'ats_letter', lang: 'es', preview: '1', ver: '2' },
      pageSize: () => 15,
      currentPage: { value: 1, set(v: number) { this.value = v; } },
      tailoredApplicationLang: { value: 'en', set(v: string) { this.value = v; } },
      activeDocumentTab: { value: 'technical', set(v: string) { this.value = v; } },
      isDocumentStudioOpen: { value: false, set(v: boolean) { this.value = v; } },
      activeDocumentVersion: { value: null as number | null, set(v: number | null) { this.value = v; } },
      selectedJob: { value: null, set(v: any) { this.value = v; } },
      selectJob(j: any) { this.selectedJob.set(j); },
      openDocumentStudio(tab: string) {
        this.activeDocumentTab.set(tab);
        this.isDocumentStudioOpen.set(true);
      },
      previewPdf: () => {},
      router: { navigate: (...args: any[]) => navCalls.push(args) },
    };

    // Before jobs arrive: must NOT hydrate or overwrite URL
    (DispatchTerminalComponent.prototype as any).hydrateStateFromUrl.call(mockCtx, []);
    expect(mockCtx.hasHydratedFromUrl).toBeFalse();
    expect(navCalls.length).toBe(0);

    // Once jobs arrive: restores job-17, page 2, lang es, tab ats_letter, ver 2
    (DispatchTerminalComponent.prototype as any).hydrateStateFromUrl.call(mockCtx, jobs);
    expect(mockCtx.hasHydratedFromUrl).toBeTrue();
    expect(mockCtx.selectedJob.value?.id).toBe('job-17');
    expect(mockCtx.currentPage.value).toBe(2);
    expect(mockCtx.tailoredApplicationLang.value).toBe('es');
    expect(mockCtx.isDocumentStudioOpen.value).toBeTrue();
    expect(mockCtx.activeDocumentTab.value).toBe('ats_letter');
    expect(mockCtx.activeDocumentVersion.value).toBe(2);
  });

  it('syncs_url_query_params_on_tab_lang_preview_and_close_studio', () => {
    const navCalls: any[] = [];
    const mockCtx: any = {
      hasHydratedFromUrl: true,
      route: {},
      router: { navigate: (_cmds: any[], opts: any) => navCalls.push(opts) },
      selectedJob: Object.assign(() => ({ id: 'job-42' }), { set: () => {} }),
      isDocumentStudioOpen: Object.assign(() => true, { value: true, set(v: boolean) { this.value = v; } }),
      activeDocumentTab: Object.assign(() => 'ats_cv', { value: 'ats_cv', set(v: string) { this.value = v; } }),
      tailoredApplicationLang: Object.assign(() => 'es', { value: 'es', set(v: string) { this.value = v; } }),
      pdfPreviewDocType: Object.assign(() => 'cv', { value: 'cv', set(v: any) { this.value = v; } }),
      activeDocumentVersion: Object.assign(() => 3, { value: 3, set(v: any) { this.value = v; } }),
      syncUrlQueryParams: (DispatchTerminalComponent.prototype as any).syncUrlQueryParams,
      closeDocumentStudio: (DispatchTerminalComponent.prototype as any).closeDocumentStudio,
    };
    // Make signals reflect mutated .value
    mockCtx.isDocumentStudioOpen = Object.assign(() => mockCtx.isDocumentStudioOpen.value, { value: true, set(v: boolean) { this.value = v; } });
    mockCtx.activeDocumentTab = Object.assign(() => mockCtx.activeDocumentTab.value, { value: 'ats_cv', set(v: string) { this.value = v; } });

    mockCtx.syncUrlQueryParams();
    expect(navCalls[0].queryParams).toEqual({
      job: 'job-42',
      doc: 'ats_cv',
      lang: 'es',
      preview: '1',
      ver: '3',
    });
    expect(navCalls[0].replaceUrl).toBeTrue();

    mockCtx.closeDocumentStudio();
    expect(navCalls[1].queryParams).toEqual({
      job: 'job-42',
      doc: null,
      lang: null,
      preview: null,
      ver: null,
    });
  });

  it('rehydrates_previously_rendered_ats_document_and_pdf_preview_after_reload', () => {
    const tailorCalls: any[] = [];
    const previewCalls: any[] = [];
    sessionStorage.setItem('pa:rendered:job-8:es', '1');

    const jobs = [{ id: 'job-8', jobTitle: 'UX Lead', fitScore: 88, fitLabel: 'High' }];
    const mockCtx: any = {
      hasHydratedFromUrl: false,
      initialUrlParams: { job: 'job-8', doc: 'ats_cv', lang: 'es', preview: '1' },
      pageSize: () => 15,
      currentPage: { set: () => {} },
      tailoredApplicationLang: Object.assign(() => 'es', { set: () => {} }),
      activeDocumentTab: Object.assign(() => 'ats_cv', { set: () => {} }),
      isDocumentStudioOpen: Object.assign(() => true, { set: () => {} }),
      activeDocumentVersion: Object.assign(() => null, { set: () => {} }),
      selectedJob: Object.assign(() => jobs[0], { set: () => {} }),
      selectJob: () => {},
      openDocumentStudio: () => {},
      tailorApplication: (job: any, forceRefresh?: boolean) => tailorCalls.push({ id: job.id, forceRefresh }),
      previewPdf: (job: any, docType: string) => previewCalls.push({ id: job.id, docType }),
      restoreLiveSheetDraft: () => {},
      router: { navigate: () => {} },
    };

    try {
      (DispatchTerminalComponent.prototype as any).hydrateStateFromUrl.call(mockCtx, jobs);
      expect(tailorCalls).toEqual([{ id: 'job-8', forceRefresh: false }]);
      expect(previewCalls).toEqual([{ id: 'job-8', docType: 'cv' }]);
    } finally {
      sessionStorage.removeItem('pa:rendered:job-8:es');
    }
  });

  it('persists_and_restores_unsaved_live_sheet_draft_across_reload', () => {
    sessionStorage.removeItem('pa:draft:job-9:technical:en');
    let currentJob: any = { id: 'job-9', jobTitle: 'Designer', technicalProposal: 'Original body' };
    const selectedJobSig = Object.assign(() => currentJob, {
      set: (v: any) => { currentJob = v; },
      update: (fn: (j: any) => any) => { currentJob = fn(currentJob); },
    });

    const mockCtx: any = {
      selectedJob: selectedJobSig,
      activeDocumentTab: () => 'technical',
      tailoredApplicationLang: () => 'en',
      saveLiveSheetDraft: (DispatchTerminalComponent.prototype as any).saveLiveSheetDraft,
      restoreLiveSheetDraft: (DispatchTerminalComponent.prototype as any).restoreLiveSheetDraft,
    };

    (DispatchTerminalComponent.prototype as any).onSheetSectionChange.call(mockCtx, {
      sectionId: 'technical_solution',
      value: 'Edited live draft before F5',
    });
    expect(sessionStorage.getItem('pa:draft:job-9:technical:en')).toContain('Edited live draft before F5');

    // Simulate reload: reset in-memory job back to original and restore draft
    currentJob = { id: 'job-9', jobTitle: 'Designer', technicalProposal: 'Original body' };
    mockCtx.restoreLiveSheetDraft(currentJob, 'technical', 'en');
    expect(currentJob.technicalProposal).toBe('Edited live draft before F5');

    sessionStorage.removeItem('pa:draft:job-9:technical:en');
  });

  it('saves_and_restores_scroll_position_for_document_studio_and_job_list', () => {
    const studioKey = 'pa:scroll:studio:job-10:technical';
    const listKey = 'pa:scroll:list';
    sessionStorage.removeItem(studioKey);
    sessionStorage.removeItem(listKey);

    const mockCtx: any = {
      selectedJob: () => ({ id: 'job-10' }),
      activeDocumentTab: () => 'technical',
      getScrollStorageKey: (DispatchTerminalComponent.prototype as any).getScrollStorageKey,
    };

    const studioEl: any = { scrollTop: 420, scrollHeight: 1600, clientHeight: 700 };
    const listEl: any = { scrollTop: 310, scrollHeight: 1400, clientHeight: 600 };

    (DispatchTerminalComponent.prototype as any).onContainerScroll.call(mockCtx, 'studio', studioEl);
    (DispatchTerminalComponent.prototype as any).onContainerScroll.call(mockCtx, 'list', listEl);

    expect(sessionStorage.getItem(studioKey)).toBe('420');
    expect(sessionStorage.getItem(listKey)).toBe('310');

    studioEl.scrollTop = 0;
    listEl.scrollTop = 0;
    (DispatchTerminalComponent.prototype as any).applySavedScroll.call(mockCtx, 'studio', studioEl);
    (DispatchTerminalComponent.prototype as any).applySavedScroll.call(mockCtx, 'list', listEl);

    expect(studioEl.scrollTop).toBe(420);
    expect(listEl.scrollTop).toBe(310);

    sessionStorage.removeItem(studioKey);
    sessionStorage.removeItem(listKey);
  });

  it('loadDocumentVersions_applies_url_version_content_and_previews_pdf_from_r2_on_reload', () => {
    const fetchedVersionCalls: any[] = [];
    let currentJob: any = { id: 'job-55', jobTitle: 'UX Architect', technicalProposal: 'Old text' };
    const selectedJobSig = Object.assign(() => currentJob, {
      set: (v: any) => { currentJob = v; },
      update: (fn: (j: any) => any) => { currentJob = fn(currentJob); },
    });

    const mockCtx: any = {
      selectedJob: selectedJobSig,
      activeDocumentTab: () => 'technical',
      tailoredApplicationLang: () => 'en',
      activeDocumentVersion: Object.assign(() => 2, { value: 2 as number | null, set(v: number | null) { this.value = v; } }),
      documentVersions: Object.assign(() => [], { value: [] as any[], set(v: any[]) { this.value = v; } }),
      pdfPreviewDocType: Object.assign(() => 'technical', { value: 'technical' as any, set(v: any) { this.value = v; } }),
      isLoadingPdfPreview: Object.assign(() => false, { set: () => {} }),
      pdfPreviewUrl: { set: () => {} },
      sanitizer: { bypassSecurityTrustResourceUrl: (u: string) => u },
      rawPdfPreviewObjectUrl: null,
      getTemplateKeyForTab: () => 'technical_proposal',
      syncUrlQueryParams: () => {},
      onSheetSectionChange: (DispatchTerminalComponent.prototype as any).onSheetSectionChange,
      saveLiveSheetDraft: () => {},
      onVersionSelect: (DispatchTerminalComponent.prototype as any).onVersionSelect,
      previewPdf: (DispatchTerminalComponent.prototype as any).previewPdf,
      report: {
        listDocumentVersions: () => ({
          subscribe: ({ next }: any) =>
            next({
              versions: [
                { id: 'v2', version: 2, sectionsJson: { technical_solution: 'Saved R2 v2 content' } },
                { id: 'v1', version: 1, sectionsJson: { technical_solution: 'Saved R2 v1 content' } },
              ],
            }),
        }),
        fetchVersionPdfBlob: (jobId: string, version: number, docType: string, lang: string) => {
          fetchedVersionCalls.push({ jobId, version, docType, lang });
          return { subscribe: ({ next }: any) => next(new Blob(['%PDF-R2'], { type: 'application/pdf' })) };
        },
      },
    };

    (DispatchTerminalComponent.prototype as any).loadDocumentVersions.call(mockCtx);
    expect(currentJob.technicalProposal).toBe('Saved R2 v2 content');
    expect(fetchedVersionCalls).toEqual([
      { jobId: 'job-55', version: 2, docType: 'technical_proposal', lang: 'en' },
    ]);
  });
});
