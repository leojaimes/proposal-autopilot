import { Injectable, inject, signal, effect, computed } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Subject, switchMap, catchError, of, tap } from 'rxjs';
import { JobReportItem } from '../models/pipeline.model';
import { PipelineStateService } from './pipeline-state.service';

export interface ScrapingHistoryRun {
  id: string;
  platform: string | null;
  provider: string | null;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  jobsFound: number;
  highFitCount: number;
  mediumFitCount: number;
  costUsd: number | null;
  apifyRunId: string | null;
}

export interface ScrapingHistoryResponse {
  runs: ScrapingHistoryRun[];
  summary: { totalRuns: number; observedCostRuns: number; totalObservedCostUsd: number };
}

export interface ScrapingProgressEvent {
  batchId: string;
  tenantId?: string;
  step: 'STARTING' | 'APIFY_RUNNING' | 'SCORING' | 'PROPOSAL_GENERATION' | 'COMPLETED' | 'ERROR';
  message: string;
  percentage: number;
  currentJobIndex?: number;
  totalJobs?: number;
  currentJobTitle?: string;
  highFitCount?: number;
  mediumFitCount?: number;
  radarRebuildStatus?: 'QUEUED' | 'COMPLETED' | 'FAILED';
  radarSnapshotUpdated?: boolean;
  radarRevision?: number;
  error?: string;
  timestamp: string;
}

@Injectable({ providedIn: 'root' })
export class ReportService {
  private readonly http = inject(HttpClient);
  private readonly pipeline = inject(PipelineStateService);
  private readonly baseUrl = (typeof window !== 'undefined' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1')
    ? '/api/scraping'
    : 'http://localhost:7000/api/scraping';

  // State Signals
  private readonly _jobs = signal<JobReportItem[]>([]);
  public readonly jobs = this._jobs.asReadonly();

  // Platform Filter Signals (UPWORK vs LINKEDIN)
  public readonly selectedPlatform = signal<'ALL' | 'UPWORK' | 'LINKEDIN'>('ALL');
  public readonly upworkJobsCount = computed(() => this._jobs().filter(j => j.platform === 'UPWORK').length);
  public readonly linkedInJobsCount = computed(() => this._jobs().filter(j => j.platform === 'LINKEDIN').length);

  public readonly filteredJobs = computed(() => {
    const filter = this.selectedPlatform();
    if (filter === 'ALL') return this._jobs();
    return this._jobs().filter(j => j.platform === filter);
  });

  public setPlatformFilter(platform: 'ALL' | 'UPWORK' | 'LINKEDIN'): void {
    this.selectedPlatform.set(platform);
  }

  private readonly _isLoading = signal<boolean>(false);
  public readonly isLoading = this._isLoading.asReadonly();

  private readonly _isScrapingInProgress = signal<boolean>(false);
  public readonly isScrapingInProgress = this._isScrapingInProgress.asReadonly();

  private readonly _lastRefreshed = signal<Date>(new Date());
  public readonly lastRefreshed = this._lastRefreshed.asReadonly();
  public readonly isUpworkImportModalOpen = signal<boolean>(false);

  // SSE Real-Time Progress Signals
  public readonly activeBatchId = signal<string | null>(null);
  public readonly progressPercentage = signal<number>(0);
  public readonly progressStep = signal<string>('');
  public readonly progressMessage = signal<string>('');
  public readonly progressCurrentJob = signal<string>('');
  public readonly progressHighFitCount = signal<number>(0);
  public readonly elapsedTimeSeconds = signal<number>(0);
  public readonly hasCompletedSuccessfully = signal<boolean>(false);

  // Incremented when a completed batch has rebuilt the persisted Market Radar snapshot.
  private readonly _marketRadarRefreshVersion = signal<number>(0);
  public readonly marketRadarRefreshVersion = this._marketRadarRefreshVersion.asReadonly();
  public readonly currentRadarRevision = signal<number | null>(null);

  // Tri-Factor Positioning State
  public readonly offerHeadline = signal<string>('');
  public readonly targetAudience = signal<string>('');
  public readonly proofStories = signal<{ id: string; keyCode: string; companyOrProduct: string; impactMetric: string; domainTags: string[] }[]>([]);

  // Event streams & timers
  private readonly refreshTrigger$ = new Subject<void>();
  private eventSource: EventSource | null = null;
  private timerInterval: any = null;

  constructor() {
    // Reactive Refresh Pipeline con perfil activo
    this.refreshTrigger$
      .pipe(
        tap(() => this._isLoading.set(true)),
        switchMap(() => {
          const personaName = this.pipeline.activeProfile()?.name || '';
          const url = personaName
            ? `${this.baseUrl}/report?personaName=${encodeURIComponent(personaName)}`
            : `${this.baseUrl}/report`;

          return this.http.get<JobReportItem[]>(url).pipe(
            catchError((err) => {
              console.error('Failed to fetch job report', err);
              return of([]);
            })
          );
        })
      )
      .subscribe((data) => {
        this._jobs.set(data);
        this._isLoading.set(false);
        this._lastRefreshed.set(new Date());
      });

    // Auto-refresh reactivo cuando el usuario cambia de perfil en el header
    effect(() => {
      const active = this.pipeline.activeProfile();
      if (active) {
        this.refresh();
        this.fetchProofStories(active.name);
      }
    });
  }

  public fetchProofStories(personaName?: string): void {
    const persona = personaName || this.pipeline.activeProfile()?.name || '';
    const url = persona
      ? `${this.baseUrl}/proof-stories?personaName=${encodeURIComponent(persona)}`
      : `${this.baseUrl}/proof-stories`;

    this.http.get<{ offerHeadline: string; targetAudience: string; proofStories: any[] }>(url)
      .pipe(
        catchError((err) => {
          console.error('Failed to fetch proof stories', err);
          return of({ offerHeadline: '', targetAudience: '', proofStories: [] });
        })
      )
      .subscribe((res) => {
        this.offerHeadline.set(res.offerHeadline);
        this.targetAudience.set(res.targetAudience);
        this.proofStories.set(res.proofStories || []);
      });
  }

  /**
   * Dispara la extracción asíncrona y abre el canal de streaming SSE en vivo
   */
  public triggerLiveScrape(limit = 30, keywords?: string[], platform: 'UPWORK' | 'LINKEDIN' = 'UPWORK'): void {
    if (this._isScrapingInProgress()) return;

    this._isScrapingInProgress.set(true);
    this.progressPercentage.set(5);
    this.progressStep.set('STARTING');
    this.progressMessage.set(`Iniciando extracción en ${platform} con palabras clave del calibrador...`);
    this.progressCurrentJob.set('');
    this.progressHighFitCount.set(0);
    this.elapsedTimeSeconds.set(0);
    this.hasCompletedSuccessfully.set(false);

    // Iniciar cronómetro de tiempo transcurrido
    if (this.timerInterval) clearInterval(this.timerInterval);
    this.timerInterval = setInterval(() => {
      this.elapsedTimeSeconds.update(s => s + 1);
    }, 1000);

    // POST asíncrono con las palabras clave prioritarias y ubicaciones del perfil
    const activeLocations = this.pipeline.targetCountries();
    const payload: { maxResults: number; keywords?: string[]; platform: 'UPWORK' | 'LINKEDIN'; targetLocations?: string[] } = {
      maxResults: limit,
      platform,
      targetLocations: activeLocations.length > 0 ? activeLocations : undefined,
    };
    if (keywords && keywords.length > 0) {
      payload.keywords = keywords;
    }

    this.http.post<{ success: boolean; batchId: string }>(`${this.baseUrl}/trigger`, payload)
      .pipe(
        catchError((err) => {
          console.error('Fallo iniciando batch:', err);
          const errorMsg =
            (typeof err.error?.message === 'string' && err.error.message) ||
            (Array.isArray(err.error?.message) && err.error.message.join(', ')) ||
            err.message ||
            'Error conectando con el servidor.';
          this.stopScrapingState(errorMsg);
          return of(null);
        })
      )
      .subscribe((res) => {
        if (!res || !res.batchId) {
          this.stopScrapingState('No se pudo inicializar el lote de extracción.');
          return;
        }

        this.activeBatchId.set(res.batchId);
        this.connectToSseStream(res.batchId);
      });
  }

  /**
   * Establece la conexión SSE con el backend para recibir eventos segundo a segundo
   */
  private connectToSseStream(batchId: string): void {
    if (this.eventSource) {
      this.eventSource.close();
    }

    const sseUrl = `${this.baseUrl}/progress/${batchId}`;
    this.eventSource = new EventSource(sseUrl);

    this.eventSource.onmessage = (event) => {
      try {
        const data: ScrapingProgressEvent = JSON.parse(event.data);
        this.handleProgressEvent(data);
      } catch (err) {
        console.error('Error parseando evento SSE:', err);
      }
    };

    this.eventSource.onerror = (err) => {
      console.warn('Conexión SSE reconectando o cerrada...', err);
      if (this.progressPercentage() >= 100) {
        this.closeEventSource();
      }
    };
  }

  private handleProgressEvent(data: ScrapingProgressEvent): void {
    this.progressPercentage.set(data.percentage);
    this.progressStep.set(data.step);
    this.progressMessage.set(data.message);
    if (data.currentJobTitle) {
      this.progressCurrentJob.set(data.currentJobTitle);
    }
    if (data.highFitCount !== undefined) {
      this.progressHighFitCount.set(data.highFitCount);
    }

    if (data.radarRevision != null) {
      this.currentRadarRevision.set(data.radarRevision);
    }

    if (data.radarSnapshotUpdated) {
      this._marketRadarRefreshVersion.update((version) => version + 1);
    }

    if (data.step === 'COMPLETED') {
      this.hasCompletedSuccessfully.set(true);
      this._marketRadarRefreshVersion.update((version) => version + 1);
      this.refresh(); // Refresco reactivo automático de la lista de vacantes
      this.closeEventSource();
      if (this.timerInterval) clearInterval(this.timerInterval);

      // Mantener feedback visual de éxito 4.5 segundos antes de ocultar el banner
      setTimeout(() => {
        this._isScrapingInProgress.set(false);
      }, 4500);
    } else if (data.step === 'ERROR') {
      this.stopScrapingState(data.message || 'Error en el proceso de extracción.');
    }
  }

  private stopScrapingState(errorMsg?: string): void {
    this.closeEventSource();
    if (this.timerInterval) clearInterval(this.timerInterval);
    if (errorMsg) {
      this.progressMessage.set(errorMsg);
      this.progressStep.set('ERROR');
    }
    setTimeout(() => {
      this._isScrapingInProgress.set(false);
    }, 4000);
  }

  private closeEventSource(): void {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
  }

  public regenerateProposal(jobId: string, proofStoryKey?: string) {
    const personaName = this.pipeline.activeProfile()?.name || '';
    return this.http.post<any>(`${this.baseUrl}/jobs/${jobId}/regenerate-proposal`, {
      proofStoryKey,
      personaName,
    }).pipe(
      tap((res) => {
        if (res.success) {
          this._jobs.update((list) =>
            list.map((j) => {
              if (j.id === jobId) {
                return {
                  ...j,
                  coverLetter: res.coverLetter,
                  contactNameFound: res.contactNameFound,
                  mermaidCode: res.mermaidCode,
                  technicalProposal: res.technicalProposal,
                  suggestedProofStory: res.suggestedProofStory,
                  proposalDocLink: res.proposalDocLink,
                };
              }
              return j;
            })
          );
        }
      })
    );
  }

  public refresh(): void {
    this.refreshTrigger$.next();
  }

  public updateJobStatus(jobId: string, status: string): void {
    const personaName = this.pipeline.activeProfile()?.name || '';
    const url = personaName
      ? `${this.baseUrl}/jobs/${jobId}/status?personaName=${encodeURIComponent(personaName)}`
      : `${this.baseUrl}/jobs/${jobId}/status`;

    this.http.patch(url, { status })
      .pipe(catchError(() => of(null)))
      .subscribe(() => {
        this._jobs.update(list =>
          list.map(j => j.id === jobId ? { ...j, status: status as any } : j)
        );
      });
  }

  public downloadCsv(): void {
    const personaName = this.pipeline.activeProfile()?.name || '';
    const platform = this.selectedPlatform();
    const params = new URLSearchParams();
    if (personaName) params.set('personaName', personaName);
    if (platform !== 'ALL') params.set('platform', platform);

    const queryStr = params.toString();
    const url = queryStr ? `${this.baseUrl}/report/csv?${queryStr}` : `${this.baseUrl}/report/csv`;
    window.open(url, '_blank');
  }

  public isReprocessing = signal<boolean>(false);
  public reprocessMessage = signal<string | null>(null);

  public reprocessLeads(platform?: 'UPWORK' | 'LINKEDIN') {
    this.isReprocessing.set(true);
    const targetPlatform = platform || (this.selectedPlatform() !== 'ALL' ? this.selectedPlatform() : undefined);
    this.reprocessMessage.set(
      targetPlatform
        ? `Re-evaluando vacantes de ${targetPlatform === 'LINKEDIN' ? 'LinkedIn' : 'Upwork'} con tu perfil actual...`
        : 'Re-evaluando todas las vacantes con tu perfil actual...'
    );
    const personaName = this.pipeline.activeProfile()?.name || '';
    const params = new URLSearchParams();
    if (personaName) params.set('personaName', personaName);
    if (targetPlatform) params.set('platform', targetPlatform);

    const queryStr = params.toString();
    const url = queryStr ? `${this.baseUrl}/reprocess?${queryStr}` : `${this.baseUrl}/reprocess`;

    return this.http.post<{ success: boolean; reprocessedCount: number; top3GoldGenerated: number; message: string }>(url, {}).pipe(
      tap((res) => {
        this.isReprocessing.set(false);
        this.reprocessMessage.set(res.message);
        this.refresh();
        setTimeout(() => this.reprocessMessage.set(null), 5000);
      }),
      catchError((err) => {
        this.isReprocessing.set(false);
        this.reprocessMessage.set('Error re-procesando vacantes.');
        setTimeout(() => this.reprocessMessage.set(null), 5000);
        return of({ success: false, reprocessedCount: 0, top3GoldGenerated: 0, message: err.message });
      })
    );
  }

  public fetchTechnicalProposalPdfBlob(jobId: string) {
    const personaName = this.pipeline.activeProfile()?.name || '';
    const url = personaName
      ? `${this.baseUrl}/jobs/${jobId}/technical-proposal-pdf?personaName=${encodeURIComponent(personaName)}`
      : `${this.baseUrl}/jobs/${jobId}/technical-proposal-pdf`;
    return this.http.get(url, { responseType: 'blob' });
  }

  public downloadTechnicalProposalPdf(jobId: string, jobTitle?: string) {
    return this.fetchTechnicalProposalPdfBlob(jobId).pipe(
      tap((blob) => {
        const blobUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        const cleanTitle = (jobTitle || 'Technical_Proposal')
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .substring(0, 45);
        a.download = `Strategic_Proposal_${cleanTitle}.pdf`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(blobUrl);
      })
    );
  }

  public tailorApplication(jobId: string, lang: 'en' | 'es' = 'en', forceRefresh = false) {
    const personaName = this.pipeline.activeProfile()?.name || '';
    const url = personaName
      ? `${this.baseUrl}/jobs/${jobId}/tailor-application?personaName=${encodeURIComponent(personaName)}`
      : `${this.baseUrl}/jobs/${jobId}/tailor-application`;

    return this.http.post<{
      success: boolean;
      jobId: string;
      detectedCompany: string;
      changesMade: string[];
      interviewQuestions: string[];
      coverLetter: {
        recipient: string;
        subject: string;
        salutation: string;
        valediction: string;
        paragraphs: string[];
        dateFormatted?: string;
      };
      adaptedCv: any;
    }>(url, { lang, forceRefresh });
  }

  public getProfileDocumentTemplate(profileId: string) {
    const configBase = this.baseUrl.replace(/\/scraping$/, '/config');
    return this.http.get<{
      profileId: string;
      brandKit: any;
      documentTemplates: any;
    }>(`${configBase}/profiles/${profileId}/document-template`);
  }

  public updateProfileDocumentTemplate(
    profileId: string,
    payload: { brandKit?: any; documentTemplates?: any },
  ) {
    const configBase = this.baseUrl.replace(/\/scraping$/, '/config');
    return this.http.patch<{
      success: boolean;
      profileId: string;
      brandKit: any;
      documentTemplates: any;
    }>(`${configBase}/profiles/${profileId}/document-template`, payload);
  }

  private buildPdfDownloadName(
    docType: 'cv' | 'cover_letter',
    companyName?: string,
    lang: 'en' | 'es' = 'en',
  ): string {
    const rawPersona = this.pipeline.activeProfile()?.name || 'candidate';
    const cleanCandidate = rawPersona.split(':')[0].toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'candidate';
    const cleanCompany = (companyName || 'empresa').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'empresa';
    const dateFormatted = new Date().toISOString().split('T')[0];
    return `${cleanCandidate}_${docType}_${cleanCompany}_${dateFormatted}_${lang}.pdf`;
  }

  public fetchCvPdfBlob(jobId: string, lang: 'en' | 'es' = 'en') {
    const personaName = this.pipeline.activeProfile()?.name || '';
    const url = personaName
      ? `${this.baseUrl}/jobs/${jobId}/cv-pdf?lang=${lang}&inline=true&personaName=${encodeURIComponent(personaName)}`
      : `${this.baseUrl}/jobs/${jobId}/cv-pdf?lang=${lang}&inline=true`;
    return this.http.get(url, { responseType: 'blob' });
  }

  public fetchCoverLetterPdfBlob(jobId: string, lang: 'en' | 'es' = 'en') {
    const personaName = this.pipeline.activeProfile()?.name || '';
    const url = personaName
      ? `${this.baseUrl}/jobs/${jobId}/cover-letter-pdf?lang=${lang}&inline=true&personaName=${encodeURIComponent(personaName)}`
      : `${this.baseUrl}/jobs/${jobId}/cover-letter-pdf?lang=${lang}&inline=true`;
    return this.http.get(url, { responseType: 'blob' });
  }

  public downloadCvPdf(jobId: string, companyName?: string, lang: 'en' | 'es' = 'en') {
    return this.fetchCvPdfBlob(jobId, lang).pipe(
      tap((blob) => {
        const blobUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = this.buildPdfDownloadName('cv', companyName, lang);
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(blobUrl);
      })
    );
  }

  public downloadCoverLetterPdf(jobId: string, companyName?: string, lang: 'en' | 'es' = 'en') {
    return this.fetchCoverLetterPdfBlob(jobId, lang).pipe(
      tap((blob) => {
        const blobUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = this.buildPdfDownloadName('cover_letter', companyName, lang);
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(blobUrl);
      })
    );
  }

  public downloadDocx(
    jobId: string,
    docType: 'technical_proposal' | 'ats_cv' | 'ats_letter',
    lang: 'en' | 'es' = 'en',
  ) {
    const personaName = this.pipeline.activeProfile()?.name || '';
    const url = personaName
      ? `${this.baseUrl}/jobs/${jobId}/docx?docType=${docType}&lang=${lang}&personaName=${encodeURIComponent(personaName)}`
      : `${this.baseUrl}/jobs/${jobId}/docx?docType=${docType}&lang=${lang}`;
    return this.http.get(url, { responseType: 'blob' }).pipe(
      tap((blob) => {
        const blobUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = `${docType}_${lang}.docx`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(blobUrl);
      }),
    );
  }

  public listDocumentVersions(
    jobId: string,
    docType: 'technical_proposal' | 'ats_cv' | 'ats_letter',
    lang: 'en' | 'es' = 'en',
  ) {
    const personaName = this.pipeline.activeProfile()?.name || '';
    const url = personaName
      ? `${this.baseUrl}/jobs/${jobId}/versions?docType=${docType}&lang=${lang}&personaName=${encodeURIComponent(personaName)}`
      : `${this.baseUrl}/jobs/${jobId}/versions?docType=${docType}&lang=${lang}`;
    return this.http.get<{ versions: Array<{ id: string; version: number; sectionsJson: Record<string, string>; r2PdfKey?: string }> }>(url);
  }

  public fetchVersionPdfBlob(
    jobId: string,
    version: number,
    docType: 'technical_proposal' | 'ats_cv' | 'ats_letter',
    lang: 'en' | 'es' = 'en',
  ) {
    const personaName = this.pipeline.activeProfile()?.name || '';
    const url = personaName
      ? `${this.baseUrl}/jobs/${jobId}/versions/${version}/pdf?docType=${docType}&lang=${lang}&personaName=${encodeURIComponent(personaName)}`
      : `${this.baseUrl}/jobs/${jobId}/versions/${version}/pdf?docType=${docType}&lang=${lang}`;
    return this.http.get(url, { responseType: 'blob' });
  }

  public saveDocumentVersion(
    jobId: string,
    payload: {
      docType: 'technical_proposal' | 'ats_cv' | 'ats_letter';
      lang: 'en' | 'es';
      title: string;
      sections: Record<string, string>;
    },
  ) {
    const personaName = this.pipeline.activeProfile()?.name || '';
    return this.http.post<{ success: boolean; version: any }>(`${this.baseUrl}/jobs/${jobId}/versions`, {
      ...payload,
      personaName,
    });
  }

  public fetchScrapingHistory() {
    return this.http.get<ScrapingHistoryResponse>(`${this.baseUrl}/history`).pipe(
      catchError(() => of({ runs: [], summary: { totalRuns: 0, observedCostRuns: 0, totalObservedCostUsd: 0 } })),
    );
  }

  public downloadExcelReport(personaName?: string): void {
    const active = personaName || this.pipeline.activeProfile()?.name || '';
    const url = active
      ? `${this.baseUrl}/export/excel?personaName=${encodeURIComponent(active)}`
      : `${this.baseUrl}/export/excel`;

    this.http.get(url, { responseType: 'blob' }).pipe(
      tap((blob) => {
        const blobUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        const cleanPersona = (active || 'Reporte').toLowerCase().replace(/[^a-z0-9]/g, '_');
        const dateFormatted = new Date().toISOString().split('T')[0];
        a.download = `Proposal_Autopilot_Report_${cleanPersona}_${dateFormatted}.xlsx`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(blobUrl);
      })
    ).subscribe({
      error: (err) => console.error('Error al descargar reporte Excel:', err),
    });
  }

  public importUpworkJobByUrl(url: string) {
    const personaName = this.pipeline.activeProfile()?.name || undefined;
    return this.http.post<{ success: boolean; jobPost?: { id: string } }>(
      `${this.baseUrl}/upwork-job/import`,
      { url, personaName },
    );
  }
}
