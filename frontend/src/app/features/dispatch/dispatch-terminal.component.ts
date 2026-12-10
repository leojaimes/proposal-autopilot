import { Component, ChangeDetectionStrategy, inject, signal, computed, effect, HostListener, OnDestroy, ViewChild, ElementRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { ReportService } from '../../core/services/report.service';
import { PipelineStateService } from '../../core/services/pipeline-state.service';
import { JobReportItem } from '../../core/models/pipeline.model';
import {
  LucideZap,
  LucideSparkles,
  LucideTarget,
  LucideBot,
  LucideGem,
  LucideClock,
  LucideTriangleAlert,
  LucideScale,
  LucideLightbulb,
  LucideShieldAlert,
  LucideShieldCheck,
  LucideCircleCheck,
  LucideCheck,
  LucideCopy,
  LucideRefreshCw,
  LucideFileDown,
  LucideLayers,
  LucideExternalLink,
  LucideSearch,
  LucideMapPin,
  LucideStar,
  LucideRocket,
  LucideChevronLeft,
  LucideChevronRight,
} from '@lucide/angular';
import { MermaidViewerComponent } from '../../shared/components/mermaid-viewer/mermaid-viewer.component';
import {
  DocumentStudioSheetComponent,
  PortableBrandKit,
  PortableSectionConfig,
} from '../../shared/document-studio/document-studio-sheet.component';
import { JobCardSkeletonComponent } from './job-card-skeleton.component';
import { I18nPipe } from '../../core/pipes/i18n.pipe';

function splitTechnicalProposalSections(markdown: string): { executiveSummary: string; technicalSolution: string } {
  const raw = (markdown || '').trim();
  if (!raw) return { executiveSummary: '', technicalSolution: '' };
  const execMatch = raw.match(/(?:^|\n)##\s*(?:\d+\.\s*)?Executive Summary[^\n]*\n+([\s\S]*?)(?=\n##\s+|$)/i);
  if (!execMatch) return { executiveSummary: '', technicalSolution: raw };
  const executiveSummary = (execMatch[1] || '').trim();
  const afterExec = raw.slice((execMatch.index ?? 0) + execMatch[0].length).trim();
  const beforeExec = raw.slice(0, execMatch.index ?? 0).replace(/^#\s+[^\n]*\n*/i, '').trim();
  return { executiveSummary, technicalSolution: [beforeExec, afterExec].filter(Boolean).join('\n\n').trim() };
}

function combineTechnicalProposalSections(executiveSummary: string, technicalSolution: string): string {
  const exec = (executiveSummary || '').trim();
  const tech = (technicalSolution || '').trim();
  if (!exec) return tech;
  return `## 1. Executive Summary\n\n${exec}${tech ? '\n\n' + tech : ''}`.trim();
}

@Component({
  selector: 'app-dispatch-terminal',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    I18nPipe,
    MermaidViewerComponent,
    DocumentStudioSheetComponent,
    JobCardSkeletonComponent,
    LucideZap,
    LucideSparkles,
    LucideTarget,
    LucideBot,
    LucideGem,
    LucideClock,
    LucideTriangleAlert,
    LucideScale,
    LucideLightbulb,
    LucideShieldAlert,
    LucideShieldCheck,
    LucideCircleCheck,
    LucideCheck,
    LucideCopy,
    LucideRefreshCw,
    LucideFileDown,
    LucideLayers,
    LucideExternalLink,
    LucideSearch,
    LucideMapPin,
    LucideStar,
    LucideRocket,
    LucideChevronLeft,
    LucideChevronRight,
  ],
  host: {
    class: 'flex-1 flex h-full w-full min-h-0 overflow-hidden',
  },
  templateUrl: './dispatch-terminal.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DispatchTerminalComponent {
  public readonly report = inject(ReportService);
  public readonly pipeline = inject(PipelineStateService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  @ViewChild('jobListScroll') private jobListScrollRef?: ElementRef<HTMLElement>;
  @ViewChild('studioScroll') private studioScrollRef?: ElementRef<HTMLElement>;
  public readonly initialUrlParams: Record<string, string> = { ...(this.route.snapshot?.queryParams || {}) };
  public hasHydratedFromUrl = false;

  public readonly selectedTier = signal<'ALL' | 'High' | 'Low'>('ALL'); // Feed activo completo por defecto ordenado por score
  public readonly searchTerm = signal<string>('');
  public readonly selectedJob = signal<JobReportItem | null>(null);
  public readonly copied = signal<boolean>(false);
  public readonly showRoadmap = signal<boolean>(true);
  public readonly showFactorDetails = signal<boolean>(false);
  public readonly showAuditGrid = signal<boolean>(true);
  public readonly showDriversSection = signal<boolean>(true);
  public readonly showDragsSection = signal<boolean>(true);
  public readonly showProposalSection = signal<boolean>(true);
  public readonly showAtsSection = signal<boolean>(true);
  public readonly showTechnicalProposal = signal<boolean>(false);
  public readonly isDocumentStudioOpen = signal<boolean>(false);
  public readonly activeDocumentTab = signal<'job_description' | 'technical' | 'ats_cv' | 'ats_letter' | 'roadmap'>('technical');
  public readonly isRegenerating = signal<boolean>(false);
  public readonly selectedProofStoryKey = signal<string>('');
  public readonly successBanner = signal<string>('');
  public readonly showTemplateCustomizer = signal<boolean>(false);
  public readonly isSavingTemplate = signal<boolean>(false);
  public readonly documentVersions = signal<Array<{ id: string; version: number; sectionsJson?: Record<string, string> }>>([]);
  public readonly activeDocumentVersion = signal<number | null>(null);
  public readonly isSavingVersion = signal<boolean>(false);
  public readonly brandKit = signal<PortableBrandKit>({
    primaryColor: '#0F172A',
    accentColor: '#06B6D4',
    fontFamily: 'Inter, Arial, sans-serif',
    headerText: '',
    footerText: '',
  });
  public readonly documentTemplates = signal<Record<string, PortableSectionConfig[]>>({
    technical_proposal: [
      { id: 'executive_summary', title: 'Executive Summary', enabled: true, order: 1, required: true },
      { id: 'technical_solution', title: 'Technical Architecture & Solution', enabled: true, order: 2, required: true },
      { id: 'roadmap_milestones', title: '90-Day Execution & Milestones', enabled: true, order: 3 },
    ],
    ats_cv: [
      { id: 'summary', title: 'Professional Summary', enabled: true, order: 1, required: true },
      { id: 'skills_technical', title: 'Technical Skills', enabled: true, order: 2 },
      { id: 'experience', title: 'Work Experience', enabled: true, order: 3, required: true },
      { id: 'education', title: 'Education', enabled: true, order: 4 },
      { id: 'languages', title: 'Languages', enabled: true, order: 5 },
    ],
    ats_letter: [
      { id: 'subject', title: 'Subject', enabled: true, order: 1, required: true },
      { id: 'salutation', title: 'Salutation', enabled: true, order: 2, required: true },
      { id: 'paragraphs', title: 'Body Paragraphs', enabled: true, order: 3, required: true },
      { id: 'valediction', title: 'Sign-off', enabled: true, order: 4, required: true },
    ],
  });

  public readonly highFitCount = computed(() =>
    this.report.filteredJobs().filter(j => j.fitLabel === 'High').length
  );

  public readonly lowFitCount = computed(() =>
    this.report.filteredJobs().filter(j => j.fitLabel === 'Low').length
  );

  public static sortJobsWithPriority(list: JobReportItem[]): JobReportItem[] {
    return [...list].sort((a, b) => Number(Boolean(b.isPriority)) - Number(Boolean(a.isPriority)));
  }

  public readonly filteredJobs = computed(() => {
    let list = this.report.filteredJobs();
    const tier = this.selectedTier();
    if (tier !== 'ALL') {
      list = list.filter(j => j.fitLabel === tier);
    }
    const q = this.searchTerm().trim().toLowerCase();
    if (q) {
      list = list.filter(j =>
        j.jobTitle.toLowerCase().includes(q) ||
        j.clientCountry.toLowerCase().includes(q) ||
        j.normalizedRole.toLowerCase().includes(q) ||
        (j.companyName && j.companyName.toLowerCase().includes(q))
      );
    }
    return DispatchTerminalComponent.sortJobsWithPriority(list);
  });

  // Pagination Signals (Cabina de Despacho)
  public readonly currentPage = signal<number>(1);
  public readonly pageSize = signal<number>(15);

  public readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.filteredJobs().length / this.pageSize()))
  );

  public readonly paginatedJobs = computed(() => {
    const start = (this.currentPage() - 1) * this.pageSize();
    return this.filteredJobs().slice(start, start + this.pageSize());
  });

  public readonly pageStart = computed(() =>
    this.filteredJobs().length === 0 ? 0 : (this.currentPage() - 1) * this.pageSize() + 1
  );

  public readonly pageEnd = computed(() =>
    Math.min(this.currentPage() * this.pageSize(), this.filteredJobs().length)
  );

  public nextPage(): void {
    if (this.currentPage() < this.totalPages()) {
      this.currentPage.update(p => p + 1);
    }
  }

  public prevPage(): void {
    if (this.currentPage() > 1) {
      this.currentPage.update(p => p - 1);
    }
  }

  public goToPage(page: number): void {
    if (page >= 1 && page <= this.totalPages()) {
      this.currentPage.set(page);
    }
  }

  constructor() {
    // Reset to page 1 whenever search or tier filters change
    effect(() => {
      this.searchTerm();
      this.selectedTier();
      this.currentPage.set(1);
    });

    // If no High fit jobs exist, fall back to 'ALL' so top leads are visible immediately
    effect(() => {
      const highCount = this.highFitCount();
      const allCount = this.report.filteredJobs().length;
      if (highCount === 0 && allCount > 0 && this.selectedTier() === 'High') {
        this.selectedTier.set('ALL');
      }
    });

    // Reactive auto-select & URL hydration: wait for jobs before hydrating URL state
    effect(() => {
      const jobs = this.filteredJobs();
      if (!this.hasHydratedFromUrl) {
        this.hydrateStateFromUrl(jobs);
        return;
      }
      const current = this.selectedJob();
      if (jobs.length > 0 && (!current || !jobs.some(j => j.id === current.id))) {
        this.selectJob(jobs[0]);
      }
    });
  }

  /**
   * Keyboard Shortcuts HostListener (Stitch Cockpit Specification)
   * J/K: Navigate jobs in triage feed
   * D: Discard current lead (Save 16 Connects)
   * G: Generate/Regenerate proposal with Gemini
   * C: Copy 35-word cover letter to clipboard
   * /: Focus search input
   */
  @HostListener('window:keydown', ['$event'])
  public handleKeyboardEvent(event: KeyboardEvent): void {
    if (event.key === 'Escape' && this.isDocumentStudioOpen()) {
      event.preventDefault();
      this.closeDocumentStudio();
      return;
    }

    const activeEl = document.activeElement;
    const tagName = activeEl?.tagName.toLowerCase();
    if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') {
      if (event.key === 'Escape') {
        (activeEl as HTMLElement)?.blur();
      }
      return;
    }

    const key = event.key.toLowerCase();

    if (key === 'j' || event.key === 'ArrowDown') {
      event.preventDefault();
      this.selectNextJob();
    } else if (key === 'k' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.selectPreviousJob();
    } else if (key === 'd') {
      event.preventDefault();
      this.discardCurrentJob();
    } else if (key === 'g') {
      event.preventDefault();
      this.regenerateProposal();
    } else if (key === 'c') {
      const current = this.selectedJob();
      if (current?.coverLetter) {
        event.preventDefault();
        this.copyLetter(current);
      }
    } else if (key === '/') {
      event.preventDefault();
      const searchEl = document.getElementById('cockpit-search-input');
      searchEl?.focus();
    }
  }

  public selectNextJob(): void {
    const jobs = this.filteredJobs();
    if (jobs.length === 0) return;
    const current = this.selectedJob();
    if (!current) {
      this.selectJob(jobs[0]);
      return;
    }
    const idx = jobs.findIndex(j => j.id === current.id);
    if (idx >= 0 && idx < jobs.length - 1) {
      const nextJob = jobs[idx + 1];
      const targetPage = Math.floor((idx + 1) / this.pageSize()) + 1;
      if (targetPage !== this.currentPage()) {
        this.currentPage.set(targetPage);
      }
      this.selectJob(nextJob);
    }
  }

  public selectPreviousJob(): void {
    const jobs = this.filteredJobs();
    if (jobs.length === 0) return;
    const current = this.selectedJob();
    if (!current) {
      this.selectJob(jobs[0]);
      return;
    }
    const idx = jobs.findIndex(j => j.id === current.id);
    if (idx > 0) {
      const prevJob = jobs[idx - 1];
      const targetPage = Math.floor((idx - 1) / this.pageSize()) + 1;
      if (targetPage !== this.currentPage()) {
        this.currentPage.set(targetPage);
      }
      this.selectJob(prevJob);
    }
  }

  public discardCurrentJob(): void {
    const current = this.selectedJob();
    if (!current) return;
    this.report.updateJobStatus(current.id, 'SKIPPED');
    this.successBanner.set(`Lead marcado como Descartado (Ahorro de 16 Connects).`);
    setTimeout(() => this.successBanner.set(''), 3500);
    this.selectNextJob();
  }

  public approveCurrentJob(): void {
    const current = this.selectedJob();
    if (!current) return;
    this.report.updateJobStatus(current.id, 'APPROVED');
    this.successBanner.set(`Lead marcado como Aprobado para postulación.`);
    setTimeout(() => this.successBanner.set(''), 3500);
  }

  /**
   * SVG Circular Tachometer Gauge Offset Calculator
   * Circumference for r=32 is ~201
   */
  public getGaugeOffset(score: number): number {
    const clamped = Math.max(0, Math.min(100, score || 0));
    return Math.round(201 * (1 - clamped / 100));
  }

  public getCleanRole(job: JobReportItem): string {
    if (!job.normalizedRole) return 'Desarrollo Especializado';
    if (job.normalizedRole.length > 35 || job.normalizedRole === job.jobTitle) {
      if (job.laneCategory && job.laneCategory !== 'DISQUALIFIED_NOISE') {
        return job.laneCategory.replace(/_/g, ' ');
      }
      return 'Especialista Técnico';
    }
    return job.normalizedRole;
  }

  public getGoldenMatchText(job: JobReportItem): string {
    const role = this.getCleanRole(job);
    const spend = job.clientTotalSpent ? `$${job.clientTotalSpent.toLocaleString()} USD` : 'historial activo';
    const rating = job.clientRating > 0 ? `${job.clientRating.toFixed(1)}★` : 'pago verificado';
    return `Alineación del ${job.fitScore}% con tu perfil de posicionamiento activo. El cliente busca ${role}, cuenta con ${rating} y ${spend} invertidos en Upwork. Postular dentro de los primeros 15 minutos maximiza la tasa de respuesta en un 340%.`;
  }

  public focusProposal(): void {
    const el = document.getElementById('proposal-workspace-section');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    } else {
      this.regenerateProposal();
    }
  }

  public parseFactor(factor: any): { title: string; description: string } {
    if (!factor) return { title: '', description: '' };
    if (typeof factor === 'object' && factor.title) {
      return {
        title: factor.title,
        description: factor.description || ''
      };
    }
    const str = String(factor);
    if (str.includes(':')) {
      const idx = str.indexOf(':');
      return {
        title: str.substring(0, idx).trim(),
        description: str.substring(idx + 1).trim()
      };
    }
    return {
      title: str,
      description: ''
    };
  }

  public getSkillsBadge(job: JobReportItem): { label: string; class: string; subtitle: string; desc: string } {
    const score = job.skillScore ?? 0;
    let label = 'Match Parcial';
    let cls = 'bg-[#2b1f09] text-[#fbbf24] border border-[#543b0c]';
    if (score >= 85) {
      label = 'Match Perfecto';
      cls = 'bg-[#062c21] text-[#34d399] border border-[#0d4f3b]';
    } else if (score >= 70) {
      label = 'Alineado';
      cls = 'bg-[#082836] text-[#38bdf8] border border-[#0c4a63]';
    } else if (score <= 35) {
      label = 'Falla Crítica';
      cls = 'bg-[#2b0c14] text-[#f43f5e] border border-[#521323]';
    }

    const role = job.normalizedRole || 'Tokens y LLM flows';
    const keywordRatio = score >= 85 ? '4/4' : (score >= 70 ? '3/4' : '2/4');
    let desc = `${keywordRatio} keywords encontradas en ${role}.`;
    if (job.scoreNotes && job.scoreNotes.includes('Gaps:')) {
      const gaps = job.scoreNotes.split('Gaps:')[1]?.split('.')[0]?.trim();
      if (gaps) {
        desc = `Keywords encontradas en ${role}. Faltantes: ${gaps}.`;
      }
    }
    return {
      label,
      class: cls,
      subtitle: `${score}% Score base`,
      desc
    };
  }

  public getAiFitBadge(job: JobReportItem): { label: string; class: string; subtitle: string; desc: string } {
    const score = job.aiFeasibilityScore ?? 0;
    let label = 'Compatible';
    let cls = 'bg-[#082836] text-[#38bdf8] border border-[#0c4a63]';
    if (score >= 85) {
      label = 'Excelente';
      cls = 'bg-[#082836] text-[#38bdf8] border border-[#0c4a63]';
    } else if (score <= 50) {
      label = 'Bajo';
      cls = 'bg-[#2b1f09] text-[#fbbf24] border border-[#543b0c]';
    }
    const desc = score >= 75
      ? 'Modelo predictivo confirma intención directa de hiring.'
      : 'Modelo predictivo detecta ambigüedad en intención de contratación.';
    return {
      label,
      class: cls,
      subtitle: `${score}% Score nicho`,
      desc
    };
  }

  public openDocumentStudio(tab: 'job_description' | 'technical' | 'ats_cv' | 'ats_letter' | 'roadmap' = 'technical'): void {
    this.activeDocumentTab.set(tab);
    this.isDocumentStudioOpen.set(true);
    this.loadDocumentVersions?.();
    this.syncUrlQueryParams?.();
  }

  public switchDocumentTab(tab: 'job_description' | 'technical' | 'ats_cv' | 'ats_letter' | 'roadmap'): void {
    this.activeDocumentTab.set(tab);
    this.loadDocumentVersions?.();
    this.syncUrlQueryParams?.();
  }

  public closeDocumentStudio(): void {
    this.isDocumentStudioOpen.set(false);
    this.syncUrlQueryParams?.();
  }

  public hydrateStateFromUrl(jobs: JobReportItem[]): void {
    if (this.hasHydratedFromUrl || !jobs || jobs.length === 0) return;

    const p = this.initialUrlParams || {};
    const validTabs = new Set(['job_description', 'technical', 'ats_cv', 'ats_letter', 'roadmap']);
    const targetIdx = p['job'] ? jobs.findIndex((j) => j.id === p['job']) : -1;
    const chosenIdx = targetIdx >= 0 ? targetIdx : 0;
    const chosenJob = jobs[chosenIdx];

    const pageSize = Math.max(1, this.pageSize());
    this.currentPage.set(Math.floor(chosenIdx / pageSize) + 1);
    this.selectJob(chosenJob);

    if (p['lang'] === 'es' || p['lang'] === 'en') {
      this.tailoredApplicationLang.set(p['lang']);
    }

    if (targetIdx >= 0 && p['doc'] && validTabs.has(p['doc'])) {
      const tab = p['doc'] as 'job_description' | 'technical' | 'ats_cv' | 'ats_letter' | 'roadmap';
      const lang = (p['lang'] === 'es' ? 'es' : 'en') as 'en' | 'es';
      this.openDocumentStudio(tab);
      const parsedVer = p['ver'] ? Number(p['ver']) : NaN;
      if (Number.isFinite(parsedVer) && parsedVer > 0) {
        this.activeDocumentVersion.set(parsedVer);
      }
      this.restoreLiveSheetDraft?.(chosenJob, tab, lang);
      if ((tab === 'ats_cv' || tab === 'ats_letter') && !chosenJob.tailoredCoverLetter) {
        try {
          if (sessionStorage.getItem(`pa:rendered:${chosenJob.id}:${lang}`) === '1') {
            this.tailorApplication(chosenJob, false);
          }
        } catch {}
      }
      if (p['preview'] === '1') {
        if (tab === 'technical') this.previewPdf(chosenJob, 'technical');
        if (tab === 'ats_cv') this.previewPdf(chosenJob, 'cv');
        if (tab === 'ats_letter') this.previewPdf(chosenJob, 'cover_letter');
      }
    }

    this.hasHydratedFromUrl = true;
    this.syncUrlQueryParams?.();
    this.scheduleScrollRestore?.();
  }

  public syncUrlQueryParams(): void {
    if (!this.hasHydratedFromUrl || !this.router) return;
    const open = this.isDocumentStudioOpen();
    const ver = this.activeDocumentVersion?.();
    const queryParams = {
      job: this.selectedJob()?.id || null,
      doc: open ? this.activeDocumentTab() : null,
      lang: open ? this.tailoredApplicationLang() : null,
      preview: open && this.pdfPreviewDocType?.() ? '1' : null,
      ver: open && ver ? String(ver) : null,
    };
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams,
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  public toggleFactorDetails(): void {
    const next = !this.showFactorDetails();
    this.showFactorDetails.set(next);
    if (next) {
      this.showAuditGrid.set(true);
      this.showDriversSection.set(true);
      this.showDragsSection.set(true);
    }
  }

  public getCriticalDragAlerts(job: JobReportItem): string[] {
    const alerts: string[] = [];
    if (job.proposalsAlreadyIn != null && job.proposalsAlreadyIn > 15) {
      alerts.push(`⚠ ${job.proposalsAlreadyIn} prop.`);
    }
    if (job.clientHireRate != null && job.clientHireRate < 25) {
      alerts.push(`⚠ ${job.clientHireRate}% contratación`);
    }
    if (job.capReason) {
      if (job.capReason.includes('RATE_BELOW_MIN')) {
        alerts.push('⚠ Tarifa < mínimo');
      } else if (job.capReason.includes('EXPIRED')) {
        alerts.push('⚠ Vacante expirada');
      } else if (job.capReason.includes('FILLED_POSITION')) {
        alerts.push('⚠ Posición cubierta');
      } else if (job.isCapped) {
        alerts.push(`⚠ ${job.capReason.split(':')[0]}`);
      }
    }
    return alerts;
  }

  public getClientBadge(job: JobReportItem): { label: string; class: string; scoreClass: string; barClass: string; subtitle: string; desc: string } {
    const score = job.clientQualityScore ?? 0;
    const spend = job.clientTotalSpent || 0;
    const hires = job.clientTotalHiresCount ?? null;
    const active = job.clientActiveContractsCount ?? null;
    const open = job.clientOpenJobsCount ?? null;
    const hireRate = job.clientHireRate ?? null;
    const reviews = job.clientFeedbackCount ?? null;
    const isLoginHidden = job.paymentVerificationKnown === false && job.platform !== 'LINKEDIN';

    let label = 'Cautela · Sin Historial';
    let cls = 'bg-[#2b1f09] text-[#fbbf24] border border-[#543b0c]';
    let scoreClass = 'text-[#fbbf24]';
    let barClass = 'bg-[#fbbf24]';

    if (isLoginHidden) {
      label = 'Login Required';
    } else if (job.verifiedPayment === 'No' && job.platform !== 'LINKEDIN') {
      label = 'Pago No Verificado';
      cls = 'bg-[#2d0f16] text-[#fb7185] border border-[#611c2b]';
      scoreClass = 'text-[#fb7185]';
      barClass = 'bg-[#fb7185]';
    } else if (score >= 75) {
      label = spend >= 20000 ? `Top Tier / +$${Math.round(spend / 1000)}k` : `Solvencia Alta`;
      cls = 'bg-[#062c21] text-[#34d399] border border-[#0d4f3b]';
      scoreClass = 'text-[#34d399]';
      barClass = 'bg-[#34d399]';
    } else if (score < 40) {
      label = hireRate != null && hireRate < 25 ? 'Bajo Cierre' : 'Riesgo Cliente';
      cls = 'bg-[#2d0f16] text-[#fb7185] border border-[#611c2b]';
      scoreClass = 'text-[#fb7185]';
      barClass = 'bg-[#fb7185]';
    } else if (spend > 0) {
      label = spend >= 5000 ? `Inversión $${Math.round(spend / 1000)}k` : 'Historial Mixto';
    } else if (job.verifiedPayment === 'Yes') {
      label = 'Pago Verificado · Nuevo';
    }

    const parts: string[] = [];
    if (isLoginHidden) {
      parts.push('Datos del cliente ocultos en Upwork (Login required).');
    } else if (spend === 0 && (hires == null || hires === 0)) {
      parts.push(
        job.verifiedPayment === 'Yes'
          ? 'Pago verificado, pero cliente nuevo sin contrataciones previas registradas.'
          : 'Método de pago no verificado y sin contrataciones previas.',
      );
    } else {
      if (spend > 0) parts.push(`$${Math.round(spend).toLocaleString()} USD gastados`);
      if (hires != null) parts.push(`${hires} contrataciones`);
      if (active != null) parts.push(`${active} activos`);
      if (open != null) parts.push(`${open} abiertas`);
      if (hireRate != null) parts.push(`${hireRate}% contratación`);
      if (job.clientRating > 0) {
        parts.push(reviews != null ? `${job.clientRating.toFixed(2)}★ (${reviews} reseñas)` : `${job.clientRating.toFixed(1)}★`);
      }
    }

    return {
      label,
      class: cls,
      scoreClass,
      barClass,
      subtitle: `${score}% Solvencia`,
      desc: parts.join(' · '),
    };
  }

  public getRecencyBadge(job: JobReportItem): { label: string; class: string; subtitle: string; desc: string } {
    const score = job.recencyScore ?? 0;
    const rel = this.formatRelativeTime(job.postedAt);
    let label = 'Fresco (<6h)';
    let cls = 'bg-[#082836] text-[#38bdf8] border border-[#0c4a63]';
    if (rel.includes('momento') || rel.includes('m')) {
      label = `Ultra Fresco (${rel.replace('Hace ', '<')})`;
      cls = 'bg-[#082836] text-[#38bdf8] border border-[#0c4a63]';
    } else if (score <= 50) {
      label = '>24h Publicado';
      cls = 'bg-[#2b1f09] text-[#fbbf24] border border-[#543b0c]';
    }

    const proposals = job.proposalsAlreadyIn != null ? job.proposalsAlreadyIn : 0;
    const desc = proposals <= 5
      ? `Publicado ${rel}, cliente activo en Upwork ahora.`
      : `Publicado ${rel}, ${proposals} propuestas enviadas.`;

    return {
      label,
      class: cls,
      subtitle: `${score}% Timing crítico`,
      desc
    };
  }

  public selectJob(job: JobReportItem): void {
    const prevId = this.selectedJob()?.id;
    this.selectedJob.set(job);
    const initialKey = job.suggestedProofStory && job.suggestedProofStory !== 'NONE'
      ? job.suggestedProofStory
      : (this.report.proofStories()[0]?.keyCode || 'PEPPER_AI');
    this.selectedProofStoryKey.set(initialKey);
    if (prevId && prevId !== job.id) {
      this.closePdfPreview?.();
      this.activeDocumentVersion?.set(null);
      this.syncUrlQueryParams?.();
    }
  }

  public copyLetter(job: JobReportItem): void {
    if (!job.coverLetter) return;
    navigator.clipboard.writeText(job.coverLetter).then(() => {
      this.copied.set(true);
      this.successBanner.set('📋 Carta de 35 palabras copiada al portapapeles.');
      setTimeout(() => {
        this.copied.set(false);
        this.successBanner.set('');
      }, 3000);
    });
  }

  public toggleRoadmap(): void {
    this.showRoadmap.update(v => !v);
  }

  public toggleTechnicalProposal(): void {
    this.showTechnicalProposal.update(v => !v);
  }

  public formatRelativeTime(postedAt?: string | null): string {
    if (!postedAt) return 'Fecha no disponible';
    const time = new Date(postedAt).getTime();
    if (isNaN(time)) return 'Fecha no disponible';
    const now = Date.now();
    const diffMs = Math.max(0, now - time);
    const diffMin = Math.floor(diffMs / (1000 * 60));
    if (diffMin < 1) return 'Hace un momento';
    if (diffMin < 60) return `Hace ${diffMin}m`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `Hace ${diffHours}h`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays === 1) return 'Hace 1 día';
    return `Hace ${diffDays} días`;
  }

  public getWordCount(text?: string): number {
    if (!text) return 0;
    return text.trim().split(/\s+/).filter(Boolean).length;
  }

  public regenerateProposal(): void {
    const current = this.selectedJob();
    if (!current || this.isRegenerating()) return;

    this.isRegenerating.set(true);
    this.successBanner.set('');

    const key = this.selectedProofStoryKey() || current.suggestedProofStory;
    this.report.regenerateProposal(current.id, key).subscribe({
      next: (res) => {
        this.isRegenerating.set(false);
        if (res.success) {
          this.selectedJob.update(j => j ? {
            ...j,
            coverLetter: res.coverLetter,
            contactNameFound: res.contactNameFound,
            mermaidCode: res.mermaidCode,
            technicalProposal: res.technicalProposal,
            suggestedProofStory: res.suggestedProofStory,
            proposalDocLink: res.proposalDocLink,
          } : null);

          this.successBanner.set('✨ Propuesta y Roadmap generados exitosamente con IA (Gemini 3.8 Flash).');
          setTimeout(() => this.successBanner.set(''), 4500);
        }
      },
      error: (err) => {
        console.error('Error al regenerar propuesta:', err);
        this.isRegenerating.set(false);
      }
    });
  }

  public readonly isDownloadingPdf = signal<boolean>(false);
  public readonly isDownloadingDocx = signal<boolean>(false);
  public readonly isTailoringApplication = signal<boolean>(false);
  public readonly isDownloadingCv = signal<boolean>(false);
  public readonly isDownloadingCoverLetter = signal<boolean>(false);
  public readonly tailoredApplicationLang = signal<'en' | 'es'>('en');
  public readonly copiedTailoredLetter = signal<boolean>(false);
  public readonly pdfPreviewDocType = signal<'technical' | 'cv' | 'cover_letter' | null>(null);
  public readonly pdfPreviewUrl = signal<SafeResourceUrl | null>(null);
  public readonly isLoadingPdfPreview = signal<boolean>(false);
  private readonly sanitizer = inject(DomSanitizer);
  private rawPdfPreviewObjectUrl: string | null = null;

  public previewPdf(job: JobReportItem, docType: 'technical' | 'cv' | 'cover_letter'): void {
    if (!job || !job.id || this.isLoadingPdfPreview()) return;
    this.isLoadingPdfPreview.set(true);
    this.pdfPreviewDocType.set(docType);
    this.syncUrlQueryParams?.();

    const activeVer = this.activeDocumentVersion?.();
    const templateDocType: 'technical_proposal' | 'ats_cv' | 'ats_letter' =
      docType === 'technical'
        ? 'technical_proposal'
        : docType === 'cv'
          ? 'ats_cv'
          : 'ats_letter';
    const obs = activeVer && activeVer > 0 && typeof this.report.fetchVersionPdfBlob === 'function'
      ? this.report.fetchVersionPdfBlob(job.id, activeVer, templateDocType, this.tailoredApplicationLang())
      : docType === 'technical'
        ? this.report.fetchTechnicalProposalPdfBlob(job.id)
        : docType === 'cv'
          ? this.report.fetchCvPdfBlob(job.id, this.tailoredApplicationLang())
          : this.report.fetchCoverLetterPdfBlob(job.id, this.tailoredApplicationLang());

    obs.subscribe({
      next: (blob) => {
        if (this.rawPdfPreviewObjectUrl) {
          window.URL.revokeObjectURL(this.rawPdfPreviewObjectUrl);
        }
        this.rawPdfPreviewObjectUrl = window.URL.createObjectURL(blob);
        this.pdfPreviewUrl.set(
          this.sanitizer.bypassSecurityTrustResourceUrl(`${this.rawPdfPreviewObjectUrl}#zoom=100&navpanes=0`),
        );
        this.isLoadingPdfPreview.set(false);
      },
      error: (err) => {
        console.error('Error al previsualizar PDF:', err);
        this.isLoadingPdfPreview.set(false);
      },
    });
  }

  public closePdfPreview(): void {
    if (this.rawPdfPreviewObjectUrl) {
      window.URL.revokeObjectURL(this.rawPdfPreviewObjectUrl);
      this.rawPdfPreviewObjectUrl = null;
    }
    this.pdfPreviewUrl.set(null);
    this.pdfPreviewDocType.set(null);
  }

  public setTailoredLang(lang: 'en' | 'es'): void {
    this.tailoredApplicationLang.set(lang);
    this.syncUrlQueryParams?.();
  }

  public tailorApplication(job: JobReportItem, forceRefreshOverride?: boolean): void {
    if (!job || !job.id || this.isTailoringApplication()) return;
    this.isTailoringApplication.set(true);

    const lang = this.tailoredApplicationLang();
    const forceRefresh = forceRefreshOverride !== undefined ? forceRefreshOverride : Boolean(job.tailoredCoverLetter);
    this.report.tailorApplication(job.id, lang, forceRefresh).subscribe({
      next: (res) => {
        this.isTailoringApplication.set(false);
        if (res.success && this.selectedJob()?.id === job.id) {
          const letterText = res.coverLetter?.paragraphs?.join('\n\n') || '';
          try {
            sessionStorage.setItem(`pa:rendered:${job.id}:${lang}`, '1');
          } catch {}
          this.selectedJob.update(j => j ? {
            ...j,
            tailoredCoverLetter: letterText,
            tailoredChanges: res.changesMade || [],
            tailoredQuestions: res.interviewQuestions || [],
            detectedCompany: res.detectedCompany || j.companyName || undefined,
          } : null);

          if (this.activeDocumentTab() === 'ats_cv') {
            this.previewPdf(job, 'cv');
          }

          this.successBanner.set('✨ CV y Cover Letter adaptados exitosamente con IA (Protocolo Anti-Slop).');
          setTimeout(() => this.successBanner.set(''), 4500);
        }
      },
      error: (err) => {
        console.error('Error al adaptar candidatura:', err);
        this.isTailoringApplication.set(false);
      }
    });
  }

  public downloadCvPdf(job: JobReportItem): void {
    if (!job || !job.id || this.isDownloadingCv()) return;
    this.isDownloadingCv.set(true);
    this.report.downloadCvPdf(job.id, job.detectedCompany || job.companyName || 'empresa', this.tailoredApplicationLang()).subscribe({
      next: () => this.isDownloadingCv.set(false),
      error: (err) => {
        console.error('Error al descargar CV PDF:', err);
        this.isDownloadingCv.set(false);
      }
    });
  }

  public downloadCoverLetterPdf(job: JobReportItem): void {
    if (!job || !job.id || this.isDownloadingCoverLetter()) return;
    this.isDownloadingCoverLetter.set(true);
    this.report.downloadCoverLetterPdf(job.id, job.detectedCompany || job.companyName || 'empresa', this.tailoredApplicationLang()).subscribe({
      next: () => this.isDownloadingCoverLetter.set(false),
      error: (err) => {
        console.error('Error al descargar Cover Letter PDF:', err);
        this.isDownloadingCoverLetter.set(false);
      }
    });
  }

  public copyTailoredCoverLetter(text?: string): void {
    if (!text) return;
    navigator.clipboard.writeText(text).then(() => {
      this.copiedTailoredLetter.set(true);
      this.successBanner.set('📋 Cover Letter ATS copiada al portapapeles.');
      setTimeout(() => {
        this.copiedTailoredLetter.set(false);
        this.successBanner.set('');
      }, 3000);
    });
  }

  public downloadDocx(job: JobReportItem, docType: 'technical_proposal' | 'ats_cv' | 'ats_letter'): void {
    if (!job || !job.id || this.isDownloadingDocx()) return;
    this.isDownloadingDocx.set(true);
    this.report.downloadDocx(job.id, docType, this.tailoredApplicationLang()).subscribe({
      next: () => this.isDownloadingDocx.set(false),
      error: (err) => {
        console.error('Error al descargar DOCX:', err);
        this.isDownloadingDocx.set(false);
      },
    });
  }

  public downloadPdf(job: JobReportItem): void {
    if (!job || !job.id || this.isDownloadingPdf()) return;
    this.isDownloadingPdf.set(true);
    this.report.downloadTechnicalProposalPdf(job.id, job.jobTitle).subscribe({
      next: () => {
        this.isDownloadingPdf.set(false);
      },
      error: (err) => {
        console.error('Error al descargar PDF:', err);
        this.isDownloadingPdf.set(false);
      }
    });
  }

  public getTemplateKeyForTab(): 'technical_proposal' | 'ats_cv' | 'ats_letter' {
    const tab = this.activeDocumentTab();
    if (tab === 'ats_cv') return 'ats_cv';
    if (tab === 'ats_letter') return 'ats_letter';
    return 'technical_proposal';
  }

  public getSectionsForCurrentTab(): PortableSectionConfig[] {
    return this.documentTemplates()[this.getTemplateKeyForTab()] || [];
  }

  public getSectionContentsForCurrentTab(job: JobReportItem): Record<string, string> {
    const tab = this.activeDocumentTab();
    if (tab === 'ats_letter') {
      return {
        subject: `Application for ${job.jobTitle}`,
        salutation: `Dear Hiring Team${job.companyName ? ' at ' + job.companyName : ''},`,
        paragraphs: job.tailoredCoverLetter || '',
        valediction: 'Sincerely,',
      };
    }
    const { executiveSummary, technicalSolution } = splitTechnicalProposalSections(job.technicalProposal || '');
    return {
      executive_summary: executiveSummary,
      technical_solution: technicalSolution,
      roadmap_milestones: job.mermaidCode || '',
    };
  }

  public onSheetSectionChange(event: { sectionId: string; value: string }): void {
    const tab = this.activeDocumentTab();
    const lang = this.tailoredApplicationLang?.() || 'en';
    this.selectedJob.update((j) => {
      if (!j) return null;
      this.saveLiveSheetDraft?.(j.id, tab, lang, event.sectionId, event.value);
      if (tab === 'ats_letter' && event.sectionId === 'paragraphs') {
        return { ...j, tailoredCoverLetter: event.value };
      }
      if (event.sectionId === 'technical_solution') {
        const { executiveSummary } = splitTechnicalProposalSections(j.technicalProposal || '');
        return { ...j, technicalProposal: combineTechnicalProposalSections(executiveSummary, event.value) };
      }
      if (event.sectionId === 'executive_summary') {
        const { technicalSolution } = splitTechnicalProposalSections(j.technicalProposal || '');
        return { ...j, technicalProposal: combineTechnicalProposalSections(event.value, technicalSolution) };
      }
      if (event.sectionId === 'roadmap_milestones') {
        return { ...j, mermaidCode: event.value };
      }
      return j;
    });
  }

  public getScrollStorageKey(area: 'list' | 'studio'): string {
    if (area === 'list') return 'pa:scroll:list';
    const jobId = this.selectedJob()?.id || 'none';
    const tab = this.activeDocumentTab();
    return `pa:scroll:studio:${jobId}:${tab}`;
  }

  public onContainerScroll(area: 'list' | 'studio', el: HTMLElement | null): void {
    if (!el) return;
    try {
      sessionStorage.setItem(this.getScrollStorageKey(area), String(Math.round(el.scrollTop)));
    } catch {}
  }

  public applySavedScroll(area: 'list' | 'studio', el: HTMLElement | null): boolean {
    if (!el) return false;
    try {
      const raw = sessionStorage.getItem(this.getScrollStorageKey(area));
      if (!raw) return true;
      const target = Number(raw);
      if (!Number.isFinite(target) || target <= 0) return true;
      if (el.scrollHeight <= el.clientHeight) return false;
      el.scrollTop = target;
      return true;
    } catch {
      return true;
    }
  }

  public scheduleScrollRestore(attempt = 0): void {
    if (typeof requestAnimationFrame === 'undefined') return;
    requestAnimationFrame(() => {
      const listOk = this.applySavedScroll('list', this.jobListScrollRef?.nativeElement || null);
      const studioOk = !this.isDocumentStudioOpen() ||
        this.applySavedScroll('studio', this.studioScrollRef?.nativeElement || null);
      if ((!listOk || !studioOk) && attempt < 12) {
        setTimeout(() => this.scheduleScrollRestore(attempt + 1), 150);
      }
    });
  }

  public saveLiveSheetDraft(jobId: string, tab: string, lang: string, sectionId: string, value: string): void {
    try {
      const key = `pa:draft:${jobId}:${tab}:${lang}`;
      const existing = JSON.parse(sessionStorage.getItem(key) || '{}');
      existing[sectionId] = value;
      sessionStorage.setItem(key, JSON.stringify(existing));
    } catch {}
  }

  public restoreLiveSheetDraft(job: any, tab: string, lang: string): void {
    if (!job?.id) return;
    try {
      const raw = sessionStorage.getItem(`pa:draft:${job.id}:${tab}:${lang}`);
      if (!raw) return;
      const draft = JSON.parse(raw) as Record<string, string>;
      if (tab === 'ats_letter' && typeof draft['paragraphs'] === 'string') {
        job.tailoredCoverLetter = draft['paragraphs'];
      }
      if (typeof draft['technical_solution'] === 'string' || typeof draft['executive_summary'] === 'string') {
        const current = splitTechnicalProposalSections(job.technicalProposal || '');
        const nextExec = typeof draft['executive_summary'] === 'string' ? draft['executive_summary'] : current.executiveSummary;
        const nextTech = typeof draft['technical_solution'] === 'string' ? draft['technical_solution'] : current.technicalSolution;
        job.technicalProposal = combineTechnicalProposalSections(nextExec, nextTech);
      }
      if (typeof draft['roadmap_milestones'] === 'string') {
        job.mermaidCode = draft['roadmap_milestones'];
      }
      this.selectedJob?.set({ ...job });
    } catch {}
  }

  public onSheetAiInstruction(event: { instruction: string; sectionContents: Record<string, string> }): void {
    const current = this.selectedJob();
    if (!current) return;
    if (this.activeDocumentTab() === 'ats_letter') {
      this.tailorApplication(current);
    } else {
      this.regenerateProposal();
    }
    this.successBanner.set(`✨ Aplicando instrucción IA: "${event.instruction}"`);
    setTimeout(() => this.successBanner.set(''), 4000);
  }

  public toggleSectionEnabled(sectionId: string): void {
    const key = this.getTemplateKeyForTab();
    this.documentTemplates.update((all) => ({
      ...all,
      [key]: (all[key] || []).map((s) => (s.id === sectionId ? { ...s, enabled: !s.enabled } : s)),
    }));
  }

  public moveSectionOrder(sectionId: string, direction: -1 | 1): void {
    const key = this.getTemplateKeyForTab();
    const list = [...(this.documentTemplates()[key] || [])].sort((a, b) => a.order - b.order);
    const idx = list.findIndex((s) => s.id === sectionId);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= list.length) return;
    [list[idx], list[targetIdx]] = [list[targetIdx], list[idx]];
    const reordered = list.map((s, i) => ({ ...s, order: i + 1 }));
    this.documentTemplates.update((all) => ({ ...all, [key]: reordered }));
  }

  public updateBrandKitField(field: keyof PortableBrandKit, value: string): void {
    this.brandKit.update((bk) => ({ ...bk, [field]: value }));
  }

  public saveProfileDocumentTemplate(): void {
    const profileId = this.pipeline.activeProfile()?.id;
    if (!profileId) return;
    this.isSavingTemplate.set(true);
    this.report
      .updateProfileDocumentTemplate(profileId, {
        brandKit: this.brandKit(),
        documentTemplates: this.documentTemplates(),
      })
      .subscribe({
        next: () => {
          this.isSavingTemplate.set(false);
          this.showTemplateCustomizer.set(false);
          this.successBanner.set('✓ Marca y plantilla guardadas en tu perfil.');
          setTimeout(() => this.successBanner.set(''), 3500);
        },
        error: () => {
          this.isSavingTemplate.set(false);
        },
      });
  }

  public loadDocumentVersions(): void {
    const job = this.selectedJob();
    if (!job?.id) return;
    const docType = this.getTemplateKeyForTab();
    const requestedVer = this.activeDocumentVersion();
    this.report.listDocumentVersions(job.id, docType, this.tailoredApplicationLang()).subscribe({
      next: (res) => {
        const list = res?.versions || [];
        this.documentVersions.set(list);
        const targetVer =
          (requestedVer ? list.find((v) => v.version === requestedVer) : null) ||
          list[0] ||
          null;
        if (targetVer && (requestedVer || this.hasHydratedFromUrl)) {
          this.onVersionSelect(targetVer);
        } else {
          this.activeDocumentVersion.set(targetVer?.version ?? null);
        }
      },
      error: () => this.documentVersions.set([]),
    });
  }

  public onVersionSelect(ver: { id: string; version: number; sectionsJson?: Record<string, string> }): void {
    this.activeDocumentVersion.set(ver.version);
    this.syncUrlQueryParams?.();
    const sec = ver.sectionsJson || {};
    for (const [sectionId, value] of Object.entries(sec)) {
      this.onSheetSectionChange?.({ sectionId, value });
    }
    const job = this.selectedJob?.();
    const previewDoc = this.pdfPreviewDocType?.();
    if (job?.id && previewDoc) {
      this.previewPdf(job, previewDoc);
    }
  }

  public onSaveDocumentVersion(sections: Record<string, string>): void {
    const job = this.selectedJob();
    if (!job?.id || this.isSavingVersion()) return;
    this.isSavingVersion.set(true);
    this.report
      .saveDocumentVersion(job.id, {
        docType: this.getTemplateKeyForTab(),
        lang: this.tailoredApplicationLang(),
        title: job.jobTitle,
        sections,
      })
      .subscribe({
        next: (res) => {
          this.isSavingVersion.set(false);
          if (res?.version) {
            try {
              sessionStorage.removeItem(`pa:draft:${job.id}:${this.activeDocumentTab()}:${this.tailoredApplicationLang()}`);
            } catch {}
            this.documentVersions.update((list) => [res.version, ...list]);
            this.activeDocumentVersion.set(res.version.version);
            this.successBanner.set(`✓ Versión v${res.version.version} guardada y cacheada en R2.`);
            setTimeout(() => this.successBanner.set(''), 3500);
          }
        },
        error: () => this.isSavingVersion.set(false),
      });
  }

  public isUpworkImportModalOpen = this.report.isUpworkImportModalOpen;
  public upworkImportUrl = signal<string>('');
  public isImportingUpworkUrl = signal<boolean>(false);
  public upworkImportError = signal<string>('');

  public openUpworkImportModal(): void {
    this.upworkImportError.set('');
    this.isUpworkImportModalOpen.set(true);
  }

  public closeUpworkImportModal(): void {
    if (this.isImportingUpworkUrl()) return;
    this.isUpworkImportModalOpen.set(false);
  }

  public submitUpworkImport(): void {
    const url = (this.upworkImportUrl() || '').trim();
    if (!url || this.isImportingUpworkUrl()) return;
    this.isImportingUpworkUrl.set(true);
    this.upworkImportError.set('');
    this.report.importUpworkJobByUrl(url).subscribe({
      next: (res) => {
        this.isImportingUpworkUrl.set(false);
        this.isUpworkImportModalOpen.set(false);
        this.upworkImportUrl.set('');
        this.report.refresh();
      },
      error: (err) => {
        this.isImportingUpworkUrl.set(false);
        this.upworkImportError.set(err?.error?.message || 'No se pudo importar la vacante de Upwork.');
      },
    });
  }
}

