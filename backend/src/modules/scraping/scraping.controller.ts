import { BadRequestException, Controller, Post, Get, Patch, Body, Param, Query, Logger, NotFoundException, Res, Sse, MessageEvent, Optional } from '@nestjs/common';
import { Observable } from 'rxjs';
import { randomUUID } from 'node:crypto';
import { Response } from 'express';
import { ApifyService } from './apify.service';
import { ScrapingProgressService } from './scraping-progress.service';
import { ApifyJobAdapter } from './adapters/apify-job.adapter';
import { LinkedInJobAdapter } from './adapters/linkedin-job.adapter';
import { ExternalJobExtractorService } from './services/external-job-extractor.service';
import { CompanyEnricherService } from './services/company-enricher.service';
import { LambdaUpworkScraperService } from './services/lambda-upwork-scraper.service';
import { LambdaLinkedInScraperService } from './services/lambda-linkedin-scraper.service';
import { FitCalculationInput, FitCalculatorService } from '../scoring/services/fit-calculator.service';
import { ClaudeProposalService } from '../proposals/claude-proposal.service';
import { TechnicalProposalPdfService } from '../proposals/technical-proposal-pdf.service';
import { CvTailorService, BaseCvData, CoverLetterData } from '../proposals/cv-tailor.service';
import { resolveDocumentTemplate, PortableDocType } from '../proposals/document-studio/document-template';
import { renderDocx } from '../proposals/document-studio/docx-renderer';
import { DocumentVersionService } from '../proposals/document-version.service';
import { MarketTaxonomyAssignmentService } from './services/market-taxonomy-assignment.service';
import { MarketRadarOperationsService } from './services/market-radar-operations.service';
import { MarketRadarDecisionService } from './services/market-radar-decision.service';
import { MarketTrendCalculator } from './services/market-trend-calculator.service';
import { SharedMarketEvidenceService } from './services/shared-market-evidence.service';
import { MarketHistoricalEstimateService } from './services/market-historical-estimate.service';
import { TaxonomyClassificationEventsService } from './services/taxonomy-classification-events.service';
import { TaxonomyClassificationWorkService } from './services/taxonomy-classification-work.service';
import { MarketRadarMatrixService } from './services/market-radar-matrix.service';
import { ExcelExportService } from './services/excel-export.service';
import { buildRefreshMergeOutcome, extractUpworkNumericJobIdFromUrl, matchRefreshItemsToCandidates, selectUpworkRefreshCandidates } from './services/upwork-selective-refresh';
import { PrismaService } from '../../core/database/prisma.service';
import { TenantContextService } from '../../core/context/tenant-context.service';
import { BudgetType, JobStatus, MarketRadarDecisionStatus, StrategicLane, FitTier } from '@prisma/client';

export interface TriggerScrapeDto {
  keywords?: string[];
  maxResults?: number;
  limit?: number;
  platform?: 'UPWORK' | 'LINKEDIN';
  source?: 'UPWORK' | 'LINKEDIN';
}

export interface UpdateStatusDto {
  status: 'APPROVED' | 'SKIPPED' | 'APPLIED' | 'NEEDS_REVIEW';
}

export interface DecisionFactor {
  title: string;
  description: string;
}

export interface CreateMarketRadarDecisionDto {
  snapshotId: string;
  status: MarketRadarDecisionStatus;
  rationale: string;
  operator: string;
}

export interface UpdateMarketRadarDecisionOutcomeDto {
  jobPostId?: string;
  proposalId?: string;
  submittedAt?: string;
  qualifiedRepliedAt?: string;
  interviewedAt?: string;
  wonAt?: string;
  realizedValue?: number;
}

const TAXONOMY_CLASSIFIER_VERSION = 'taxonomy-rules-v1';

export function needsTaxonomyReprocessing(
  primaryAssignment: { classifierVersion: string } | undefined,
): boolean {
  return primaryAssignment?.classifierVersion !== TAXONOMY_CLASSIFIER_VERSION;
}

export function resolveJobPlatform(job: { externalUpworkId: string; rawApifyPayload?: any }): 'UPWORK' | 'LINKEDIN' {
  if (job?.rawApifyPayload?._platform === 'LINKEDIN') return 'LINKEDIN';
  if (job?.rawApifyPayload?._platform === 'CUSTOM') return 'LINKEDIN';
  if (job?.externalUpworkId?.startsWith('li:')) return 'LINKEDIN';
  if (job?.externalUpworkId?.startsWith('ext:')) return 'LINKEDIN';
  return 'UPWORK';
}

export function buildFitCalculationInput(params: {
  job: any;
  normalized?: any;
  activeProfile?: any;
  scrapeConfig?: any;
  keywords?: string[];
  isUnavailableListing?: boolean;
}): FitCalculationInput {
  const { job, normalized, activeProfile, scrapeConfig, keywords } = params;
  const raw = (job?.rawApifyPayload as any) || {};
  const activeQueries =
    keywords && keywords.length > 0
      ? keywords
      : (scrapeConfig?.searchKeywords?.length ? scrapeConfig.searchKeywords : undefined)
        ?? activeProfile?.searchKeywords
        ?? [];

  const totalHiredRaw = raw.client_activity?.totalHired ?? raw.hires;
  const positionsRaw = raw.client_activity?.numberOfPositionsToHire ?? raw.client_positions_to_hire;
  const invitedRaw = raw.client_activity?.totalInvitedToInterview ?? raw.client_total_invited;

  return {
    title: job.title,
    description: job.description || '',
    skills: normalized?.skills || [],
    activeQueries,
    taxonomy: activeProfile ? {
      coreRoles: activeProfile.coreRoles,
      hybridRoles: activeProfile.hybridRoles,
      tangentialRoles: activeProfile.tangentialRoles,
      excludedRoles: activeProfile.excludedRoles,
    } : undefined,
    weights: activeProfile?.weightSkill != null ? {
      skill: activeProfile.weightSkill,
      ai: activeProfile.weightAi,
      client: activeProfile.weightClient,
      recency: activeProfile.weightRecency,
    } : undefined,
    clientTotalSpend: Number(job.clientTotalSpend || 0),
    clientRating: Number(job.clientRating || 0),
    clientCountry: job.clientCountry || undefined,
    clientHireRate: normalized?.clientHireRate,
    clientFeedbackCount: normalized?.clientFeedbackCount,
    clientOpenJobsCount: normalized?.clientOpenJobsCount,
    clientActiveContractsCount: normalized?.clientActiveContractsCount,
    clientTotalHiresCount: normalized?.clientTotalHiresCount,
    proposalsCount: job.proposalsCountKnown ? job.proposalsCount : undefined,
    totalHired: totalHiredRaw != null ? Number(totalHiredRaw) : undefined,
    positionsToHire: positionsRaw != null ? Number(positionsRaw) : undefined,
    totalInvitedToInterview: invitedRaw != null ? Number(invitedRaw) : undefined,
    isPaymentVerified: job.isPaymentVerified,
    paymentVerificationKnown: job.paymentVerificationKnown ?? normalized?.paymentVerificationKnown,
    source: resolveJobPlatform(job),
    isUnavailableListing: params.isUnavailableListing ?? Boolean(raw._listingUnavailable),
    budgetType: job.budgetType || normalized?.budgetType,
    hourlyMin: job.hourlyMin != null ? Number(job.hourlyMin) : (normalized?.hourlyMin ?? null),
    hourlyMax: job.hourlyMax != null ? Number(job.hourlyMax) : (normalized?.hourlyMax ?? null),
    budgetFixed: job.budgetFixed != null ? Number(job.budgetFixed) : (normalized?.budgetFixed ?? null),
    minHourlyRate: activeProfile?.minHourlyRate != null
      ? Number(activeProfile.minHourlyRate)
      : (scrapeConfig?.minHourlyRate != null ? Number(scrapeConfig.minHourlyRate) : null),
    minBudgetFixed: activeProfile?.minBudgetFixed != null
      ? Number(activeProfile.minBudgetFixed)
      : (scrapeConfig?.minBudgetFixed != null ? Number(scrapeConfig.minBudgetFixed) : null),
    postedDate: job.postedAtKnown ? job.postedAt : undefined,
    targetCountries: scrapeConfig?.targetCountries || [],
    excludedCountries: scrapeConfig?.excludedCountries || [],
    geoFilterMode: (activeProfile?.geoFilterMode as any) || 'WEIGHTED_PREFERENCE',
  };
}

export function buildMonotonicJobUpdateData(
  existing: {
    proposalsCount: number;
    proposalsCountKnown: boolean;
    postedAt: Date;
    postedAtKnown: boolean;
    isPaymentVerified: boolean;
    paymentVerificationKnown: boolean;
  } | null,
  normalized: any,
  payloadWithMeta: Record<string, any>,
  batchRunId?: string,
) {
  const keepProposals = !normalized.proposalsCountKnown && existing?.proposalsCountKnown;
  const keepPostedAt = !normalized.postedAtKnown && existing?.postedAtKnown;
  const keepPayment = !normalized.paymentVerificationKnown && existing?.paymentVerificationKnown;

  return {
    ...(batchRunId ? { batchRun: { connect: { id: batchRunId } } } : {}),
    title: normalized.title,
    description: normalized.description,
    budgetType: normalized.budgetType,
    budgetFixed: normalized.budgetFixed,
    hourlyMin: normalized.hourlyMin,
    hourlyMax: normalized.hourlyMax,
    clientCountry: normalized.clientCountry,
    clientRating: normalized.clientRating,
    clientTotalSpend: normalized.clientTotalSpend,
    proposalsCount: keepProposals
      ? existing!.proposalsCount
      : (normalized.proposalsCount != null ? normalized.proposalsCount : 0),
    proposalsCountKnown: keepProposals ? true : normalized.proposalsCountKnown,
    isPaymentVerified: keepPayment ? existing!.isPaymentVerified : normalized.isPaymentVerified,
    paymentVerificationKnown: keepPayment ? true : normalized.paymentVerificationKnown,
    jobUrl: normalized.jobUrl,
    postedAt: keepPostedAt ? existing!.postedAt : (normalized.postedAt || new Date()),
    postedAtKnown: keepPostedAt ? true : normalized.postedAtKnown,
    rawApifyPayload: {
      ...payloadWithMeta,
      _lastObservedAt: new Date().toISOString(),
    },
  };
}

@Controller('api/scraping')
export class ScrapingController {
  private readonly logger = new Logger(ScrapingController.name);
  private readonly marketTrendCalculator = new MarketTrendCalculator();

  constructor(
    private readonly apifyService: ApifyService,
    private readonly progressService: ScrapingProgressService,
    private readonly apifyAdapter: ApifyJobAdapter,
    private readonly linkedInAdapter: LinkedInJobAdapter,
    private readonly fitCalculator: FitCalculatorService,
    private readonly claudeProposal: ClaudeProposalService,
    private readonly pdfService: TechnicalProposalPdfService,
    private readonly cvTailor: CvTailorService,
    private readonly marketTaxonomyAssignments: MarketTaxonomyAssignmentService,
    private readonly marketRadarOperations: MarketRadarOperationsService,
    private readonly marketRadarDecisions: MarketRadarDecisionService,
    private readonly taxonomyClassificationEvents: TaxonomyClassificationEventsService,
    private readonly taxonomyClassificationWork: TaxonomyClassificationWorkService,
    private readonly marketRadarMatrix: MarketRadarMatrixService,
    private readonly excelExportService: ExcelExportService,
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    @Optional() private readonly externalJobExtractor?: ExternalJobExtractorService,
    @Optional() private readonly companyEnricher?: CompanyEnricherService,
    @Optional() private readonly lambdaUpworkScraper?: LambdaUpworkScraperService,
    @Optional() private readonly lambdaLinkedInScraper?: LambdaLinkedInScraperService,
    @Optional() private readonly documentVersions?: DocumentVersionService,
  ) {}

  /**
   * Resuelve el PositioningProfile activo (por query parameter o por flag isActive)
   */
  private async resolveActiveProfile(personaNameQuery?: string) {
    const tenantId = this.tenantContext.getTenantId();
    if (personaNameQuery) {
      const clean = personaNameQuery.split(':')[0].trim();
      const profile = await this.prisma.positioningProfile.findFirst({
        where: {
          tenantId,
isActive: true,
          personaName: { contains: clean, mode: 'insensitive' },
        },
        include: { proofStories: true },
      });
      if (profile) return profile;
    }

    let active = await this.prisma.positioningProfile.findFirst({
      where: { tenantId, isActive: true },
      include: { proofStories: true },
    });

    if (!active) {
      active = await this.prisma.positioningProfile.findFirst({
        where: { tenantId },
        include: { proofStories: true },
      });
    }

    return active;
  }

  /**
   * SSE Endpoint: Stream de progreso en tiempo real para un batch específico
   */
  @Sse('progress/:batchId')
  streamBatchProgress(@Param('batchId') batchId: string): Observable<MessageEvent> {
    return this.progressService.getProgressStream(batchId);
  }

  /**
   * SSE Endpoint: Stream de progreso para el tenant activo
   */
  @Sse('progress')
  streamActiveProgress(): Observable<MessageEvent> {
    const tenantId = this.tenantContext.getTenantId();
    return this.progressService.getTenantProgressStream(tenantId);
  }

  /**
   * Dispara el scraping de Upwork en segundo plano y retorna de inmediato (<100ms).
   * El cliente se conecta al endpoint SSE /api/scraping/progress/:batchId para recibir el progreso en vivo.
   */
  @Post('trigger')
  async triggerBatch(@Body() body: TriggerScrapeDto) {
    const tenantId = this.tenantContext.getTenantId();
    const scrapeConfig = await this.prisma.scrapeConfig.findFirst({ where: { tenantId } });

    // 1. Resolver keywords dinámicas (Body > ScrapeConfig > Síntesis IA)
    let keywords = (body.keywords && body.keywords.length > 0) ? body.keywords : scrapeConfig?.searchKeywords;
    if (body.keywords && body.keywords.length > 0 && scrapeConfig) {
      await this.prisma.scrapeConfig.update({
        where: { id: scrapeConfig.id },
        data: { searchKeywords: body.keywords },
      });
      keywords = body.keywords;
    } else if (!keywords || keywords.length === 0) {
      const profile = await this.prisma.positioningProfile.findFirst({
        where: { tenantId, isActive: true },
        include: { proofStories: true },
      });
      if (profile && profile.proofStories.length > 0) {
        const synthesis = await this.claudeProposal.synthesizeQueries({
          offerHeadline: profile.offerHeadline,
          targetAudience: profile.targetAudience,
          proofStories: profile.proofStories.map(ps => ({
            companyOrProduct: ps.companyOrProduct,
            impactMetric: ps.impactMetric,
            domainTags: ps.domainTags,
          })),
        });
        keywords = synthesis.searchQueries;
        if (scrapeConfig) {
          await this.prisma.scrapeConfig.update({
            where: { id: scrapeConfig.id },
            data: { searchKeywords: keywords },
          });
        }
      } else if (profile && (profile.coreRoles?.length || profile.roleTitle || profile.offerHeadline)) {
        // Derivar dinámicamente de los roles y headline del perfil activo
        const candidateQueries = [
          ...(profile.coreRoles || []),
          profile.roleTitle,
          profile.offerHeadline,
        ].filter(Boolean) as string[];
        keywords = Array.from(new Set(candidateQueries)).slice(0, 5);
      } else {
        // Auto-provisioning defensivo para Tenants en Zero-State / Fresh Workspaces:
        // Clonar perfil de referencia o inyectar roles estándar para desbloquear la extracción
        const defaultProfile = await this.prisma.positioningProfile.findFirst({
          where: { isActive: true },
          include: { proofStories: true },
        });

        const fallbackKeywords = [
          'Full Stack Developer',
          'Backend Engineer',
          'Node.js Developer',
          'NestJS Developer',
          'React Developer',
        ];

        keywords = defaultProfile?.coreRoles?.length
          ? defaultProfile.coreRoles.slice(0, 5)
          : fallbackKeywords;

        try {
          const seededProfile = await this.prisma.positioningProfile.create({
            data: {
              tenantId,
              personaName: defaultProfile?.personaName || 'Lead Full Stack & AI Architect',
              roleTitle: defaultProfile?.roleTitle || 'Senior Full Stack & AI Architect',
              offerHeadline: defaultProfile?.offerHeadline || 'Building robust, scalable SaaS architectures and AI-driven platforms',
              targetAudience: defaultProfile?.targetAudience || 'B2B SaaS Founders and Engineering Leaders',
              coreRoles: keywords,
              isActive: true,
            },
          });

          if (defaultProfile?.proofStories?.length) {
            for (const ps of defaultProfile.proofStories) {
              await this.prisma.proofStory.create({
                data: {
                  positioningProfileId: seededProfile.id,
                  keyCode: ps.keyCode,
                  companyOrProduct: ps.companyOrProduct,
                  description: ps.description || '',
                  impactMetric: ps.impactMetric,
                  domainTags: ps.domainTags,
                },
              }).catch(() => {});
            }
          }

          if (scrapeConfig) {
            await this.prisma.scrapeConfig.update({
              where: { id: scrapeConfig.id },
              data: { searchKeywords: keywords },
            });
          } else {
            await this.prisma.scrapeConfig.create({
              data: {
                tenantId,
                searchKeywords: keywords,
              },
            }).catch(() => {});
          }

          this.logger.log(`[Auto-Provisioning] Tenant ${tenantId} auto-provisionado con perfil base y keywords: ${keywords.join(', ')}`);
        } catch (seedErr: any) {
          this.logger.warn(`[Auto-Provisioning] No se pudo persistir el seed para tenant ${tenantId}: ${seedErr.message}`);
        }
      }
    }

    const maxResults = body.maxResults || body.limit || 30;
    const platform: 'UPWORK' | 'LINKEDIN' = body.platform || body.source || 'UPWORK';

    const enabledProviders = (process.env.ENABLED_SCRAPING_PROVIDERS || 'UPWORK')
      .split(',')
      .map(p => p.trim().toUpperCase())
      .filter(Boolean);

    if (!enabledProviders.includes(platform)) {
      throw new BadRequestException(`El proveedor de scraping ${platform} no está habilitado en este entorno.`);
    }

    // 2. Asegurar que exista un Tenant por defecto para pruebas
    let tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) {
      tenant = await this.prisma.tenant.create({
        data: {
          id: tenantId,
          name: 'Default Workspace',
          slug: 'default-workspace',
        },
      });
    }

    // 3. Registrar el inicio del BatchRun en PostgreSQL
    const batchRun = await this.prisma.batchRun.create({
      data: {
        tenantId,
        platform,
        status: 'RUNNING',
      },
    });

    this.logger.log(`Iniciando batch asíncrono ${batchRun.id} para Tenant ${tenantId} con ${keywords.length} queries (${platform})`);

    // 4. Emitir evento inicial en el canal SSE
    this.progressService.emitProgress({
      batchId: batchRun.id,
      tenantId,
      step: 'STARTING',
      message: `Conectando con el motor y preparando queries (${platform})...`,
      percentage: 5,
    });

    // 5. Lanzar el pipeline en segundo plano (Desacoplado, no bloqueante)
    setImmediate(() => {
      this.executeBatchPipeline(batchRun.id, tenantId, keywords, maxResults, platform).catch(async (err) => {
        this.logger.error(`Error no controlado en background batch ${batchRun.id}:`, err);
        await this.prisma.batchRun.update({
          where: { id: batchRun.id },
          data: {
            finishedAt: new Date(),
            platform,
            status: 'FAILED',
          },
        }).catch(() => {});

        this.progressService.emitProgress({
          batchId: batchRun.id,
          tenantId,
          step: 'ERROR',
          message: `Error en la extracción: ${err.message || 'Fallo de conexión'}`,
          percentage: 100,
          error: err.message,
        });
      });
    });

    // 6. Respuesta INMEDIATA al navegador (<100ms)
    return {
      success: true,
      batchRunId: batchRun.id,
      batchId: batchRun.id,
      status: 'RUNNING',
      platform,
      message: `Extracción iniciada en segundo plano (${platform}) con streaming SSE activo`,
      totalQueries: keywords.length,
      maxResults,
    };
  }

  /**
   * Ejecuta el pipeline completo de extracción, scoring y síntesis de propuestas en background,
   * emitiendo eventos de progreso continuos mediante SSE.
   */
  private async executeBatchPipeline(
    batchRunId: string,
    tenantId: string,
    keywords: string[],
    maxResults: number,
    platform: 'UPWORK' | 'LINKEDIN' = 'UPWORK',
  ): Promise<void> {
    const isLinkedIn = platform === 'LINKEDIN';
    const linkedinProvider = (
      process.env.LINKEDIN_SCRAPING_PROVIDER ||
      process.env.SCRAPING_PROVIDER_LINKEDIN ||
      'LAMBDA'
    ).toUpperCase();
    const upworkProvider = (
      process.env.UPWORK_SCRAPING_PROVIDER ||
      process.env.SCRAPING_PROVIDER_UPWORK ||
      'LAMBDA'
    ).toUpperCase();

    const providerLabel = isLinkedIn
      ? (linkedinProvider === 'LAMBDA' && this.lambdaLinkedInScraper ? 'AWS Lambda' : 'Apify')
      : (upworkProvider === 'LAMBDA' && this.lambdaUpworkScraper ? 'AWS Lambda' : 'Apify');

    // FASE 1: Scraper
    this.progressService.emitProgress({
      batchId: batchRunId,
      tenantId,
      step: 'APIFY_RUNNING',
      message: `⚡ ${providerLabel} buscando hasta ${maxResults} vacantes frescas en ${platform}...`,
      percentage: 15,
    });

    // Obtener países objetivo dinámicamente del perfil activo o configuración de scrape
    const activeProfileForScrape = await this.prisma.positioningProfile.findFirst({
      where: { tenantId, isActive: true },
    });
    const scrapeConfigForScrape = await this.prisma.scrapeConfig.findFirst({
      where: { tenantId },
    });
    const targetLocations = (
      activeProfileForScrape?.targetCountries?.length ? activeProfileForScrape.targetCountries :
      scrapeConfigForScrape?.targetCountries?.length ? scrapeConfigForScrape.targetCountries :
      []
    );

    let rawJobs: any[] = [];
    let effectiveProvider: 'LAMBDA' | 'APIFY' = 'APIFY';
    let costUsd: number | null = null;
    let apifyRunId: string | null = null;

    if (isLinkedIn) {
      if (linkedinProvider === 'LAMBDA' && this.lambdaLinkedInScraper) {
        try {
          this.logger.log(`[Batch ${batchRunId}] Ejecutando LinkedIn Scraper vía AWS Lambda nativa (0 cost)...`);
          rawJobs = await this.lambdaLinkedInScraper.scrapeJobs({
            keywords,
            limit: maxResults,
            location: targetLocations?.[0] || 'United States',
          });

          if (!rawJobs || rawJobs.length === 0) {
            this.logger.warn(`[Batch ${batchRunId}] Lambda LinkedIn devolvió 0 empleos. Activando fallback a Apify...`);
            const apifyRes = await this.apifyService.runLinkedInScraperWithMeta(keywords, maxResults, targetLocations);
            rawJobs = apifyRes.items;
            effectiveProvider = 'APIFY';
            costUsd = apifyRes.usageTotalUsd;
            apifyRunId = apifyRes.runId;
          } else {
            effectiveProvider = 'LAMBDA';
            costUsd = 0;
          }
        } catch (lambdaErr: any) {
          this.logger.warn(`[Batch ${batchRunId}] Falló Lambda LinkedIn Scraper (${lambdaErr.message}). Activando fallback a Apify...`);
          const apifyRes = await this.apifyService.runLinkedInScraperWithMeta(keywords, maxResults, targetLocations);
          rawJobs = apifyRes.items;
          effectiveProvider = 'APIFY';
          costUsd = apifyRes.usageTotalUsd;
          apifyRunId = apifyRes.runId;
        }
      } else {
        const apifyRes = await this.apifyService.runLinkedInScraperWithMeta(keywords, maxResults, targetLocations);
        rawJobs = apifyRes.items;
        effectiveProvider = 'APIFY';
        costUsd = apifyRes.usageTotalUsd;
        apifyRunId = apifyRes.runId;
      }
    } else if (upworkProvider === 'LAMBDA' && this.lambdaUpworkScraper) {
      try {
        this.logger.log(`[Batch ${batchRunId}] Ejecutando Upwork Scraper vía AWS Lambda nativa (0 cost)...`);
        rawJobs = await this.lambdaUpworkScraper.scrapeJobs({
          keywords,
          limit: maxResults,
          sort: 'recency',
        });

        if (!rawJobs || rawJobs.length === 0) {
          this.logger.warn(`[Batch ${batchRunId}] Lambda Upwork devolvió 0 empleos (posible Cloudflare challenge en IP datacenter AWS). Activando fallback automático a Apify...`);
          const apifyRes = await this.apifyService.runUpworkScraperWithMeta(keywords, maxResults);
          rawJobs = apifyRes.items;
          effectiveProvider = 'APIFY';
          costUsd = apifyRes.usageTotalUsd;
          apifyRunId = apifyRes.runId;
        } else {
          effectiveProvider = 'LAMBDA';
          costUsd = 0;
        }
      } catch (lambdaErr: any) {
        this.logger.warn(`[Batch ${batchRunId}] Falló Lambda Upwork Scraper (${lambdaErr.message}). Activando fallback automático a Apify...`);
        const apifyRes = await this.apifyService.runUpworkScraperWithMeta(keywords, maxResults);
        rawJobs = apifyRes.items;
        effectiveProvider = 'APIFY';
        costUsd = apifyRes.usageTotalUsd;
        apifyRunId = apifyRes.runId;
      }
    } else {
      const apifyRes = await this.apifyService.runUpworkScraperWithMeta(keywords, maxResults);
      rawJobs = apifyRes.items;
      effectiveProvider = 'APIFY';
      costUsd = apifyRes.usageTotalUsd;
      apifyRunId = apifyRes.runId;
    }

    this.logger.log(`[Batch ${batchRunId}] Se recibieron ${rawJobs.length} empleos para ${platform}`);

    if (!rawJobs || rawJobs.length === 0) {
      await this.prisma.batchRun.update({
        where: { id: batchRunId },
        data: {
          finishedAt: new Date(),
          platform,
          provider: effectiveProvider,
          costUsd,
          apifyRunId,
          jobsFound: 0,
          highFitCount: 0,
          mediumFitCount: 0,
          status: 'COMPLETED',
        },
      });

      this.progressService.emitProgress({
        batchId: batchRunId,
        tenantId,
        step: 'COMPLETED',
        message: 'No se encontraron vacantes nuevas con los filtros especificados.',
        percentage: 100,
        totalJobs: 0,
        highFitCount: 0,
      });
      return;
    }

    // FASE 2: Normalización & Scoring 0-100
    this.progressService.emitProgress({
      batchId: batchRunId,
      tenantId,
      step: 'SCORING',
      message: `🧠 ${rawJobs.length} vacantes descargadas. Calculando FitScore 0-100...`,
      percentage: 40,
      totalJobs: rawJobs.length,
    });

    let highFitCount = 0;
    let mediumFitCount = 0;
    const scrapeConfig = await this.prisma.scrapeConfig.findFirst({ where: { tenantId } });
    const activeProfile = await this.prisma.positioningProfile.findFirst({
      where: { tenantId, isActive: true },
      include: { proofStories: true },
    });
    const scoredCandidates: Array<{ jobPost: any; evaluation: any }> = [];
    const taxonomyRules = await this.marketTaxonomyAssignments.loadActiveRules();
    const taxonomyVersion = Math.max(1, ...taxonomyRules.map((rule) => rule.taxonomyVersion || 1));

    // FASE 2: Normalización & Scoring 0-100 para todas las vacantes
    for (let idx = 0; idx < rawJobs.length; idx++) {
      const raw = rawJobs[idx];
      const normalized = isLinkedIn
        ? this.linkedInAdapter.normalizeRaw(raw)
        : this.apifyAdapter.normalizeRaw(raw);
      if (!normalized.externalId) continue;

      const externalUpworkId = isLinkedIn
        ? (normalized.externalId.startsWith('li:') ? normalized.externalId : `li:${normalized.externalId}`)
        : normalized.externalId;

      const payloadWithMeta = {
        ...(normalized.rawPayload as any),
        _platform: platform,
        companyName: normalized.companyName,
        applyUrl: normalized.jobUrl,
      };

      // Upsert JobPost (monótono: nunca sobrescribe datos conocidos con null/0/now)
      const jobPost = await this.prisma.$transaction(async (tx) => {
        const existingJob = await tx.jobPost.findUnique({
          where: { uq_tenant_external_job: { tenantId, externalUpworkId } },
          select: {
            proposalsCount: true,
            proposalsCountKnown: true,
            postedAt: true,
            postedAtKnown: true,
            isPaymentVerified: true,
            paymentVerificationKnown: true,
          },
        });
        const persistedJob = await tx.jobPost.upsert({
        where: {
          uq_tenant_external_job: {
            tenantId,
            externalUpworkId,
          },
        },
        create: {
          tenant: { connect: { id: tenantId } },
          batchRun: batchRunId ? { connect: { id: batchRunId } } : undefined,
          externalUpworkId,
          title: normalized.title,
          description: normalized.description,
          budgetType: normalized.budgetType,
          budgetFixed: normalized.budgetFixed,
          hourlyMin: normalized.hourlyMin,
          hourlyMax: normalized.hourlyMax,
          clientCountry: normalized.clientCountry,
          clientRating: normalized.clientRating,
          clientTotalSpend: normalized.clientTotalSpend,
          proposalsCount: normalized.proposalsCount != null ? normalized.proposalsCount : 0,
          proposalsCountKnown: normalized.proposalsCountKnown,
          isPaymentVerified: normalized.isPaymentVerified,
          paymentVerificationKnown: normalized.paymentVerificationKnown,
          jobUrl: normalized.jobUrl,
          postedAt: normalized.postedAt || new Date(),
          postedAtKnown: normalized.postedAtKnown,
          status: JobStatus.NEEDS_REVIEW,
          rawApifyPayload: { ...payloadWithMeta, _lastObservedAt: new Date().toISOString() },
        },
        update: buildMonotonicJobUpdateData(existingJob, normalized, payloadWithMeta, batchRunId),
        });
        await this.taxonomyClassificationWork.queue(tx, {
          tenantId,
          jobPostId: persistedJob.id,
          taxonomyVersion,
          batchId: batchRunId,
          input: {
            title: persistedJob.title,
            description: persistedJob.description,
            skills: normalized.skills || [],
          },
        });
        return persistedJob;
      });

      this.taxonomyClassificationEvents.enqueue({
        batchId: batchRunId,
        tenantId,
        jobPostId: jobPost.id,
        totalJobs: rawJobs.length,
      });

      // Cálculo Matemático del FitScore Deductivo
      const evaluation = this.fitCalculator.calculate(
        buildFitCalculationInput({
          job: jobPost,
          normalized,
          activeProfile,
          scrapeConfig,
          keywords,
        }),
      );

      if (evaluation.fitTier === 'HIGH') highFitCount++;
      if (evaluation.fitTier === 'MEDIUM') mediumFitCount++;

      // Guardar FitEvaluation vinculado al activeProfile
      if (activeProfile) {
        await this.prisma.fitEvaluation.upsert({
          where: {
            uq_job_post_profile: {
              jobPostId: jobPost.id,
              positioningProfileId: activeProfile.id,
            },
          },
          create: {
            jobPostId: jobPost.id,
            positioningProfileId: activeProfile.id,
            overallScore: evaluation.overallScore,
            fitTier: evaluation.fitTier as FitTier,
            strategicLane: evaluation.strategicLane as StrategicLane,
            normalizedRole: evaluation.normalizedRole,
            skillScore: evaluation.skillScore,
            aiFeasibilityScore: evaluation.aiFeasibilityScore,
            clientQualityScore: evaluation.clientQualityScore,
            recencyScore: evaluation.recencyScore,
            isCapped: evaluation.isCapped,
            capReason: evaluation.capReason,
            summaryRationale: evaluation.summaryRationale,
            detectedGaps: evaluation.detectedGaps,
            suggestedProofStory: evaluation.suggestedProofStory,
          },
          update: {
            overallScore: evaluation.overallScore,
            fitTier: evaluation.fitTier as FitTier,
            strategicLane: evaluation.strategicLane as StrategicLane,
            normalizedRole: evaluation.normalizedRole,
            skillScore: evaluation.skillScore,
            aiFeasibilityScore: evaluation.aiFeasibilityScore,
            clientQualityScore: evaluation.clientQualityScore,
            recencyScore: evaluation.recencyScore,
            isCapped: evaluation.isCapped,
            capReason: evaluation.capReason,
            summaryRationale: evaluation.summaryRationale,
            detectedGaps: evaluation.detectedGaps,
            suggestedProofStory: evaluation.suggestedProofStory,
          },
        });
      }

      scoredCandidates.push({ jobPost, evaluation });

      // Emisión de progreso durante el scoring
      if ((idx + 1) % 10 === 0 || idx === rawJobs.length - 1) {
        const dynamicPct = 40 + Math.round(((idx + 1) / rawJobs.length) * 25);
        this.progressService.emitProgress({
          batchId: batchRunId,
          tenantId,
          step: 'SCORING',
          message: `🧠 Calculando FitScore (${idx + 1}/${rawJobs.length}) · ${highFitCount} High Fit detectados...`,
          percentage: dynamicPct,
          totalJobs: rawJobs.length,
          highFitCount,
          mediumFitCount,
        });
      }
    }

    // FASE 3: Síntesis Automática del "Top 3 Gold" con Gemini (~3-4s total, sin pisar propuestas existentes ni descartadas)
    const top3Gold = scoredCandidates
      .filter(c => c.evaluation.fitTier !== 'LOW' && c.jobPost.status !== JobStatus.SKIPPED && c.jobPost.status !== JobStatus.APPLIED)
      .sort((a, b) => b.evaluation.overallScore - a.evaluation.overallScore)
      .slice(0, 3);

    for (let i = 0; i < top3Gold.length; i++) {
      const { jobPost, evaluation } = top3Gold[i];
      if (activeProfile) {
        const existingProposal = await this.prisma.proposal.findUnique({
          where: { uq_proposal_job_profile: { jobPostId: jobPost.id, positioningProfileId: activeProfile.id } },
          select: { id: true },
        });
        if (existingProposal) continue;
      }
      const dynamicPct = 65 + Math.round(((i + 1) / (top3Gold.length || 1)) * 30);

      this.progressService.emitProgress({
        batchId: batchRunId,
        tenantId,
        step: 'PROPOSAL_GENERATION',
        message: `✨ Redactando Top 3 Gold (#${i + 1}/${top3Gold.length}) con Gemini: "${jobPost.title.substring(0, 32)}..."`,
        percentage: dynamicPct,
        currentJobIndex: i + 1,
        totalJobs: top3Gold.length,
        currentJobTitle: jobPost.title,
        highFitCount,
        mediumFitCount,
      });

      try {
        const matchingStory = activeProfile?.proofStories?.find(s => s.keyCode === evaluation.suggestedProofStory) || activeProfile?.proofStories?.[0];
        const proposalResult = await this.claudeProposal.generate({
          jobTitle: jobPost.title,
          jobDescription: jobPost.description,
          clientCountry: jobPost.clientCountry || undefined,
          proofStoryKey: matchingStory?.keyCode || evaluation.suggestedProofStory || 'SPOTLIGHT_AI',
          proofStoryCompany: matchingStory?.companyOrProduct,
          proofStoryMetric: matchingStory?.impactMetric,
          offerHeadline: activeProfile?.offerHeadline,
          targetAudience: activeProfile?.targetAudience,
          voiceRules: (activeProfile?.voiceRules as string[]) || undefined,
          normalizedRole: evaluation.normalizedRole,
          platform: resolveJobPlatform(jobPost),
          companyName: (jobPost.rawApifyPayload as any)?.companyName || undefined,
        });

        if (activeProfile) {
          await this.prisma.proposal.upsert({
            where: {
              uq_proposal_job_profile: {
                jobPostId: jobPost.id,
                positioningProfileId: activeProfile.id,
              },
            },
            create: {
              jobPostId: jobPost.id,
              positioningProfileId: activeProfile.id,
              contactName: proposalResult.contactName,
              coverLetter35Words: proposalResult.coverLetter35Words,
              technicalProposalBody: proposalResult.technicalProposalBody,
              mermaidDiagramCode: proposalResult.mermaidDiagramCode,
              publicWalkthroughSlug: `p-${jobPost.id.substring(0, 8)}-${(activeProfile.personaName || 'lead').toLowerCase().replace(/[^a-z0-9]/g, '').substring(0, 4)}`,
            },
            update: {
              contactName: proposalResult.contactName,
              coverLetter35Words: proposalResult.coverLetter35Words,
              technicalProposalBody: proposalResult.technicalProposalBody,
              mermaidDiagramCode: proposalResult.mermaidDiagramCode,
            },
          });
        }
      } catch (err: any) {
        this.logger.warn(`Error sintetizando propuesta Top 3 Gold para ${jobPost.id}: ${err.message}`);
      }
    }

    // Refresco selectivo H9 en Upwork (máx 10 activas <=48h, presupuesto $0.02) + Decaimiento temporal ($0)
    if (activeProfile) {
      const processedIds = scoredCandidates.map((c) => c.jobPost.id);
      if (!isLinkedIn && effectiveProvider === 'APIFY') {
        const refreshSummary = await this.refreshRecentTopCandidates({
          tenantId,
          activeProfile,
          scrapeConfig,
          excludeIds: processedIds,
          excludeExternalIds: new Set(scoredCandidates.map((c) => c.jobPost.externalUpworkId)),
          baseCostUsd: costUsd,
          batchRunId,
        });
        costUsd = refreshSummary.costUsd;
        processedIds.push(...refreshSummary.refreshedJobIds);
      }
      const staleCandidates = await this.prisma.jobPost.findMany({
        where: {
          tenantId,
          id: { notIn: processedIds },
          status: { in: [JobStatus.NEEDS_REVIEW, JobStatus.APPROVED] },
          fitEvaluations: { some: { positioningProfileId: activeProfile.id } },
        },
        take: 100,
      });

      for (const stale of staleCandidates) {
        const raw = (stale.rawApifyPayload as any) || {};
        const normalized = stale.rawApifyPayload
          ? (resolveJobPlatform(stale) === 'LINKEDIN'
            ? this.linkedInAdapter.normalizeRaw(raw)
            : this.apifyAdapter.normalizeRaw(raw))
          : null;
        const decayed = this.fitCalculator.calculate(
          buildFitCalculationInput({
            job: stale,
            normalized,
            activeProfile,
            scrapeConfig,
          }),
        );

        await this.prisma.fitEvaluation.updateMany({
          where: { jobPostId: stale.id, positioningProfileId: activeProfile.id },
          data: {
            overallScore: decayed.overallScore,
            fitTier: decayed.fitTier as FitTier,
            recencyScore: decayed.recencyScore,
            isCapped: decayed.isCapped,
            capReason: decayed.capReason,
            summaryRationale: decayed.summaryRationale,
          },
        });
      }
    }

    // The Radar snapshot must only include jobs whose taxonomy assignment has settled.
    await this.taxonomyClassificationEvents.drain(batchRunId);
    const snapshotResult = await this.marketRadarOperations.rebuildAfterSuccessfulBatch(tenantId);

    // Actualizar BatchRun como COMPLETED únicamente cuando el radar persistió su snapshot.
    await this.prisma.batchRun.update({
      where: { id: batchRunId },
      data: {
        finishedAt: new Date(),
        platform,
        provider: effectiveProvider,
        costUsd,
        apifyRunId,
        jobsFound: rawJobs.length,
        highFitCount,
        mediumFitCount,
        status: 'COMPLETED',
      },
    });

    // FASE 4: Finalización exitosa
    this.progressService.emitProgress({
      batchId: batchRunId,
      tenantId,
      step: 'COMPLETED',
      message: `✅ ¡Lote completado! ${rawJobs.length} vacantes analizadas (${highFitCount} High Fit). Top 3 Gold listas para despacho.`,
      percentage: 100,
      totalJobs: rawJobs.length,
      highFitCount,
    });

    this.logger.log(`[Batch ${batchRunId}] Pipeline finalizado exitosamente: ${highFitCount} High Fit, ${mediumFitCount} Medium Fit. Radar: ${snapshotResult.categories} categorías, ${snapshotResult.deletedSnapshots} snapshots vencidos purgados.`);
  }

  async refreshRecentTopCandidates(params: {
    tenantId: string;
    activeProfile: any;
    scrapeConfig: any;
    excludeIds: string[];
    excludeExternalIds: Set<string>;
    baseCostUsd: number | null;
    batchRunId: string;
  }): Promise<{ costUsd: number | null; refreshedJobIds: string[]; refreshedCount: number }> {
    const cutoff48h = new Date(Date.now() - 48 * 3600_000);
    const pool = await this.prisma.jobPost.findMany({
      where: {
        tenantId: params.tenantId,
        id: { notIn: params.excludeIds },
        status: { in: [JobStatus.NEEDS_REVIEW, JobStatus.APPROVED] },
        postedAtKnown: true,
        postedAt: { gte: cutoff48h },
        fitEvaluations: { some: { positioningProfileId: params.activeProfile.id, fitTier: { in: [FitTier.HIGH, FitTier.MEDIUM] } } },
      },
      include: { fitEvaluations: { where: { positioningProfileId: params.activeProfile.id }, take: 1 } },
    });
    const selected = selectUpworkRefreshCandidates(
      pool.map((j: any) => ({ ...j, fitTier: j.fitEvaluations?.[0]?.fitTier || 'LOW', overallScore: j.fitEvaluations?.[0]?.overallScore ?? 0 })),
      { excludeExternalIds: params.excludeExternalIds, maxCandidates: 10 },
    );
    if (selected.length === 0) return { costUsd: params.baseCostUsd, refreshedJobIds: [], refreshedCount: 0 };

    try {
      const res = await this.apifyService.runUpworkUpdateByIdsWithMeta(selected.map(s => s.externalUpworkId), { maxTotalChargeUsd: 0.02 });
      const nextCostUsd = res.usageTotalUsd != null ? Number(((params.baseCostUsd ?? 0) + res.usageTotalUsd).toFixed(6)) : params.baseCostUsd;
      const matched = matchRefreshItemsToCandidates(selected, res.items || []);
      const refreshedJobIds: string[] = [];

      for (const { candidate, rawItem } of matched) {
        const typeLower = String(rawItem?.type || '').trim().toLowerCase();
        const hasBody = Boolean(String(rawItem?.title || rawItem?.job_title || rawItem?.job_detail || rawItem?.description || '').trim());
        const normalized = typeLower !== 'not found' && hasBody ? this.apifyAdapter.normalizeRaw(rawItem) : undefined;
        const outcome = buildRefreshMergeOutcome(candidate, rawItem, { normalized });
        const updated = await this.prisma.jobPost.update({ where: { id: candidate.id }, data: outcome.jobUpdateData });
        const evaluation = this.fitCalculator.calculate(
          buildFitCalculationInput({
            job: updated,
            normalized,
            activeProfile: params.activeProfile,
            scrapeConfig: params.scrapeConfig,
            isUnavailableListing: outcome.isUnavailableListing,
          }),
        );
        await this.prisma.fitEvaluation.updateMany({
          where: { jobPostId: candidate.id, positioningProfileId: params.activeProfile.id },
          data: { overallScore: evaluation.overallScore, fitTier: evaluation.fitTier as FitTier, recencyScore: evaluation.recencyScore, isCapped: evaluation.isCapped, capReason: evaluation.capReason, summaryRationale: evaluation.summaryRationale },
        });
        refreshedJobIds.push(candidate.id);
      }
      return { costUsd: nextCostUsd, refreshedJobIds, refreshedCount: matched.length };
    } catch (err: any) {
      this.logger.warn(`[Batch ${params.batchRunId}] Refresco selectivo omitido: ${err.message}`);
      return { costUsd: params.baseCostUsd, refreshedJobIds: [], refreshedCount: 0 };
    }
  }

  @Get('market-radar/health')
  async getMarketRadarHealth() {
    const health = await this.marketRadarOperations.getHealth(this.tenantContext.getTenantId());
    return {
      success: true,
      data: {
        ...health,
        latestSnapshotAsOf: health.latestSnapshotAsOf?.toISOString().slice(0, 10) ?? null,
        latestCompletedScrapeAt: health.latestCompletedScrapeAt?.toISOString() ?? null,
      },
    };
  }

  @Post('market-radar/decisions')
  async createMarketRadarDecision(
    @Body() body: CreateMarketRadarDecisionDto,
    @Query('personaName') personaNameQuery?: string,
  ) {
    const profile = await this.resolveActiveProfile(personaNameQuery);
    const decision = await this.marketRadarDecisions.createDecision({
      tenantId: this.tenantContext.getTenantId(),
      profile,
      snapshotId: body.snapshotId,
      status: body.status,
      rationale: body.rationale,
      operator: body.operator,
    });
    return { success: true, data: decision };
  }

  @Patch('market-radar/decisions/:id/outcome')
  async updateMarketRadarDecisionOutcome(
    @Param('id') id: string,
    @Body() body: UpdateMarketRadarDecisionOutcomeDto,
  ) {
    const parseDate = (value: string | undefined) => value == null ? undefined : new Date(value);
    const dates = [body.submittedAt, body.qualifiedRepliedAt, body.interviewedAt, body.wonAt];
    if (dates.some((value) => value != null && Number.isNaN(new Date(value).getTime()))) {
      throw new BadRequestException('Las fechas de resultado deben usar un formato ISO válido.');
    }
    const outcome = await this.marketRadarDecisions.updateOutcome({
      tenantId: this.tenantContext.getTenantId(),
      decisionId: id,
      jobPostId: body.jobPostId,
      proposalId: body.proposalId,
      submittedAt: parseDate(body.submittedAt),
      qualifiedRepliedAt: parseDate(body.qualifiedRepliedAt),
      interviewedAt: parseDate(body.interviewedAt),
      wonAt: parseDate(body.wonAt),
      realizedValue: body.realizedValue,
    });
    return { success: true, data: outcome };
  }

  /**
   * GET /api/scraping/market-radar
   * Reads the latest persisted calculation for each taxonomy category. The
   * endpoint never reclassifies jobs or substitutes missing source data.
   */
  @Get('market-radar')
  async getPersistedMarketRadar(@Query('personaName') personaNameQuery?: string) {
    const tenantId = this.tenantContext.getTenantId();
    const profile = await this.resolveActiveProfile(personaNameQuery);
    const [snapshots, operationalHealth, decisions, sharedMarketEvidence, historicalEstimates, matrix] = await Promise.all([
      this.prisma.marketCategorySnapshot.findMany({
      where: { tenantId, isCurrent: true },
      orderBy: { asOf: 'desc' },
      include: {
        taxonomyNode: { select: { name: true, slug: true } },
        evidenceJobs: {
          select: {
            jobPost: {
              select: {
                id: true,
                title: true,
                jobUrl: true,
                postedAt: true,
                postedAtKnown: true,
                proposalsCount: true,
                proposalsCountKnown: true,
                budgetFixed: true,
                isPaymentVerified: true,
                paymentVerificationKnown: true,
              },
            },
          },
        },
        profileOpportunities: {
          where: { profileId: profile?.id ?? '00000000-0000-0000-0000-000000000000' },
          select: {
            lane: true,
            profileFit: true,
            overallOpportunity: true,
            fitSampleJobs: true,
            profileEligibility: true,
            aiLeverageState: true,
            aiLeverageCapability: true,
            aiLeverageTask: true,
            aiLeverageExplanation: true,
          },
        },
      },
      }),
      this.marketRadarOperations.getHealth(tenantId),
      this.prisma.marketRadarDecision.findMany({
        where: { tenantId, positioningProfileId: profile?.id ?? '00000000-0000-0000-0000-000000000000' },
        orderBy: { createdAt: 'desc' },
        include: { outcome: true },
      }),
      new SharedMarketEvidenceService(this.prisma).list(),
      new MarketHistoricalEstimateService(this.prisma).list(),
      this.marketRadarMatrix.calculateMatrix(tenantId),
    ]);
    const trendByTaxonomyNode = this.marketTrendCalculator.calculate(snapshots.map((snapshot) => ({
      taxonomyNodeId: snapshot.taxonomyNodeId,
      asOf: snapshot.asOf,
      demand30d: snapshot.demand30d,
      medianProposals: snapshot.medianProposals == null ? null : Number(snapshot.medianProposals),
      overallOpportunity: snapshot.profileOpportunities[0]?.overallOpportunity == null
        ? null
        : Number(snapshot.profileOpportunities[0].overallOpportunity),
    })));
    const newestByCategory = new Map<string, typeof snapshots[number]>();
    for (const snapshot of snapshots) {
      if (!newestByCategory.has(snapshot.taxonomyNodeId)) newestByCategory.set(snapshot.taxonomyNodeId, snapshot);
    }
    const latestDecisionBySnapshot = new Map<string, typeof decisions[number]>();
    for (const decision of decisions) {
      if (!latestDecisionBySnapshot.has(decision.marketCategorySnapshotId)) {
        latestDecisionBySnapshot.set(decision.marketCategorySnapshotId, decision);
      }
    }
    const categories = [...newestByCategory.values()]
      .map((snapshot) => {
        const opportunity = snapshot.profileOpportunities[0] ?? null;
        const decision = latestDecisionBySnapshot.get(snapshot.id) ?? null;
        return {
          snapshotId: snapshot.id,
          category: snapshot.taxonomyNode.name,
          slug: snapshot.taxonomyNode.slug,
          lane: opportunity?.lane ?? 'ADJACENT',
          demand7d: snapshot.demand7d,
          demand30d: snapshot.demand30d,
          medianProposals: snapshot.medianProposals == null ? null : Number(snapshot.medianProposals),
          medianBudget: snapshot.medianBudget == null ? null : Number(snapshot.medianBudget),
          verifiedClientsPct: snapshot.verifiedClientsPct == null ? null : Number(snapshot.verifiedClientsPct),
          sampleJobs: snapshot.sampleJobs,
          sampleConfidence: snapshot.sampleConfidence == null ? null : Number(snapshot.sampleConfidence),
          metricCoverage: snapshot.metricCoverage,
          sourceBatchCount: snapshot.sourceBatchCount,
          evidenceJobs: snapshot.evidenceJobs.map(({ jobPost }) => ({
            id: jobPost.id,
            title: jobPost.title,
            jobUrl: jobPost.jobUrl,
            postedAt: jobPost.postedAtKnown ? jobPost.postedAt.toISOString() : null,
            proposalsCount: jobPost.proposalsCountKnown ? jobPost.proposalsCount : null,
            fixedBudget: jobPost.budgetFixed == null ? null : Number(jobPost.budgetFixed),
            paymentVerified: jobPost.paymentVerificationKnown ? jobPost.isPaymentVerified : null,
          })),
          trend: (() => {
            const trend = trendByTaxonomyNode.get(snapshot.taxonomyNodeId) ?? null;
            return trend == null ? null : {
              ...trend,
              comparedTo: trend.comparedTo.toISOString().slice(0, 10),
            };
          })(),
          profileFit: opportunity?.profileFit == null ? null : Number(opportunity.profileFit),
          fitSampleJobs: opportunity?.fitSampleJobs ?? 0,
          overallOpportunity: opportunity?.overallOpportunity == null ? null : Number(opportunity.overallOpportunity),
          profileEligibility: opportunity?.profileEligibility ?? 'PENDING',
          aiLeverage: {
            state: opportunity?.aiLeverageState ?? 'NOT_APPLICABLE',
            capability: opportunity?.aiLeverageCapability ?? null,
            task: opportunity?.aiLeverageTask ?? null,
            explanation: opportunity?.aiLeverageExplanation ?? null,
          },
          asOf: snapshot.asOf.toISOString().slice(0, 10),
          calculationVersion: snapshot.calculationVersion,
          decision: decision == null ? null : {
            id: decision.id,
            status: decision.status,
            rationale: decision.rationale,
            operator: decision.operatorLabel,
            createdAt: decision.createdAt.toISOString(),
            outcome: decision.outcome == null ? null : {
              jobPostId: decision.outcome.jobPostId,
              proposalId: decision.outcome.proposalId,
              submittedAt: decision.outcome.submittedAt?.toISOString() ?? null,
              qualifiedRepliedAt: decision.outcome.qualifiedRepliedAt?.toISOString() ?? null,
              interviewedAt: decision.outcome.interviewedAt?.toISOString() ?? null,
              wonAt: decision.outcome.wonAt?.toISOString() ?? null,
              realizedValue: decision.outcome.realizedValue == null ? null : Number(decision.outcome.realizedValue),
            },
          },
        };
      })
      .sort((left, right) => (right.overallOpportunity ?? -1) - (left.overallOpportunity ?? -1) || right.demand30d - left.demand30d)
      .map((category, index) => ({ rank: index + 1, ...category }));
    const observedProposalMedians = categories.flatMap((category) => category.medianProposals == null ? [] : [category.medianProposals]);
    const sortedMedians = [...observedProposalMedians].sort((left, right) => left - right);
    const midpoint = Math.floor(sortedMedians.length / 2);
    const medianProposalsAcrossAll = sortedMedians.length === 0 ? null : sortedMedians.length % 2 === 0
      ? (sortedMedians[midpoint - 1] + sortedMedians[midpoint]) / 2
      : sortedMedians[midpoint];

    return {
      success: true,
      data: {
        matrix,
        kpis: {
          totalJobsSampled: categories.reduce((total, category) => total + category.sampleJobs, 0),
          topCategory: categories[0]?.category ?? null,
          opportunityCount: categories.filter((category) => category.overallOpportunity != null).length,
          medianProposalsAcrossAll,
          activeProfileName: profile?.personaName ?? null,
        },
        operationalHealth: {
          ...operationalHealth,
          latestSnapshotAsOf: operationalHealth.latestSnapshotAsOf?.toISOString().slice(0, 10) ?? null,
          latestCompletedScrapeAt: operationalHealth.latestCompletedScrapeAt?.toISOString() ?? null,
        },
        sharedMarketEvidence,
        historicalEstimates,
        categories,
        methodology: {
          demand: 'Unique classified jobs with an observed posting date in the trailing 7 and 30 days.',
          competition: 'Median observed applicant count. Missing counts are excluded, never converted to zero.',
          budget: 'Median fixed-price budget only. Hourly and fixed-price units are not mixed.',
          confidence: 'Sample size plus coverage of applicant counts, fixed budgets, and payment-verification fields.',
          opportunity: 'Relative 30-day demand, inverse observed competition, profile fit, and verified-client share when observed.',
        },
      },
    };
  }

  /**
   * GET /api/scraping/history
   * Retorna el historial cronológico de corridas de scraping con duración y coste en USD
   */
  @Get('history')
  async getScrapingHistory() {
    const tenantId = this.tenantContext.getTenantId();
    const rows = await this.prisma.batchRun.findMany({
      where: { tenantId },
      orderBy: { startedAt: 'desc' },
      take: 50,
    });

    let totalObservedCostUsd = 0;
    let observedCostRuns = 0;

    const runs = rows.map((row: any) => {
      const durationMs = row.finishedAt
        ? Math.max(0, new Date(row.finishedAt).getTime() - new Date(row.startedAt).getTime())
        : null;
      const costUsd = row.costUsd != null ? Number(row.costUsd) : null;
      if (costUsd != null && Number.isFinite(costUsd)) {
        totalObservedCostUsd += costUsd;
        observedCostRuns++;
      }

      return {
        id: row.id,
        platform: row.platform ?? null,
        provider: row.provider ?? null,
        status: row.status,
        startedAt: new Date(row.startedAt).toISOString(),
        finishedAt: row.finishedAt ? new Date(row.finishedAt).toISOString() : null,
        durationMs,
        jobsFound: row.jobsFound,
        highFitCount: row.highFitCount,
        mediumFitCount: row.mediumFitCount,
        costUsd,
        apifyRunId: row.apifyRunId ?? null,
      };
    });

    return {
      runs,
      summary: {
        totalRuns: runs.length,
        observedCostRuns,
        totalObservedCostUsd: Number(totalObservedCostUsd.toFixed(6)),
      },
    };
  }

  /**
   * Obtiene todos los empleos calificados del tenant ordenados por score para el perfil activo
   */
  @Get('jobs')
  async getJobs(@Query('personaName') personaNameQuery?: string) {
    const tenantId = this.tenantContext.getTenantId();
    const activeProfile = await this.resolveActiveProfile(personaNameQuery);

    const jobs = await this.prisma.jobPost.findMany({
      where: {
        tenantId,
        ...(activeProfile ? {
          fitEvaluations: {
            some: { positioningProfileId: activeProfile.id },
          },
        } : {}),
      },
      include: {
        fitEvaluations: {
          where: activeProfile ? { positioningProfileId: activeProfile.id } : undefined,
          take: 1,
        },
        proposals: {
          where: activeProfile ? { positioningProfileId: activeProfile.id } : undefined,
          take: 1,
        },
      },
      orderBy: [
        { postedAt: 'desc' },
      ],
      take: 50,
    });

    const mapped = jobs.map((job) => {
      const fitEval = job.fitEvaluations[0] || null;
      const prop = job.proposals[0] || null;
      return {
        ...job,
        status: fitEval?.status || job.status,
        fitEvaluation: fitEval,
        proposal: prop,
      };
    });

    return mapped.sort((a, b) => (b.fitEvaluation?.overallScore || 0) - (a.fitEvaluation?.overallScore || 0));
  }

  /**
   * Re-evalúa el score de todos los empleos almacenados usando el nuevo motor de scoring para el perfil activo
   */
  @Post('rescore-all')
  async rescoreAllJobs(@Query('personaName') personaNameQuery?: string) {
    const tenantId = this.tenantContext.getTenantId();
    const activeProfile = await this.resolveActiveProfile(personaNameQuery);

    const jobs = await this.prisma.jobPost.findMany({
      where: { tenantId },
    });

    const scrapeConfig = await this.prisma.scrapeConfig.findFirst({ where: { tenantId } });
    let updated = 0;
    for (const job of jobs) {
      const raw = (job.rawApifyPayload as any) || {};
      const normalized = job.rawApifyPayload
        ? (resolveJobPlatform(job) === 'LINKEDIN'
          ? this.linkedInAdapter.normalizeRaw(raw)
          : this.apifyAdapter.normalizeRaw(raw))
        : null;

      const evaluation = this.fitCalculator.calculate(
        buildFitCalculationInput({
          job,
          normalized,
          activeProfile,
          scrapeConfig,
        }),
      );

      if (activeProfile) {
        await this.prisma.fitEvaluation.upsert({
          where: {
            uq_job_post_profile: {
              jobPostId: job.id,
              positioningProfileId: activeProfile.id,
            },
          },
          create: {
            jobPostId: job.id,
            positioningProfileId: activeProfile.id,
            overallScore: evaluation.overallScore,
            fitTier: evaluation.fitTier as FitTier,
            strategicLane: evaluation.strategicLane as StrategicLane,
            normalizedRole: evaluation.normalizedRole,
            skillScore: evaluation.skillScore,
            aiFeasibilityScore: evaluation.aiFeasibilityScore,
            clientQualityScore: evaluation.clientQualityScore,
            recencyScore: evaluation.recencyScore,
            isCapped: evaluation.isCapped,
            capReason: evaluation.capReason,
            summaryRationale: evaluation.summaryRationale,
            detectedGaps: evaluation.detectedGaps,
            suggestedProofStory: evaluation.suggestedProofStory,
          },
          update: {
            overallScore: evaluation.overallScore,
            fitTier: evaluation.fitTier as FitTier,
            strategicLane: evaluation.strategicLane as StrategicLane,
            normalizedRole: evaluation.normalizedRole,
            skillScore: evaluation.skillScore,
            aiFeasibilityScore: evaluation.aiFeasibilityScore,
            clientQualityScore: evaluation.clientQualityScore,
            recencyScore: evaluation.recencyScore,
            isCapped: evaluation.isCapped,
            capReason: evaluation.capReason,
            summaryRationale: evaluation.summaryRationale,
            detectedGaps: evaluation.detectedGaps,
            suggestedProofStory: evaluation.suggestedProofStory,
          },
        });
      }
      updated++;
    }

    return { message: `Re-evaluadas ${updated} vacantes exitosamente para ${activeProfile?.personaName || 'perfil activo'}`, updatedCount: updated };
  }

  /**
   * Actualiza el estado de un empleo (APPROVED, SKIPPED, APPLIED) para el perfil activo
   */
  @Patch('jobs/:id/status')
  async updateStatus(
    @Param('id') id: string,
    @Body() body: UpdateStatusDto,
    @Query('personaName') personaNameQuery?: string,
  ) {
    const tenantId = this.tenantContext.getTenantId();
    const activeProfile = await this.resolveActiveProfile(personaNameQuery);

    if (activeProfile) {
      await this.prisma.fitEvaluation.updateMany({
        where: {
          jobPostId: id,
          positioningProfileId: activeProfile.id,
        },
        data: { status: body.status as JobStatus },
      });
    }

    return this.prisma.jobPost.updateMany({
      where: { id, tenantId },
      data: { status: body.status as JobStatus },
    });
  }

  /**
   * GET /api/scraping/proof-stories
   * Retorna las Historias de Autoridad disponibles y la Oferta Específica (Headline) del Perfil Activo
   */
  @Get('proof-stories')
  async getAvailableProofStories(@Query('personaName') personaNameQuery?: string) {
    const activeProfile = await this.resolveActiveProfile(personaNameQuery);

    return {
      offerHeadline: activeProfile?.offerHeadline || 'AI-native UX & High-Scale Product Architecture',
      targetAudience: activeProfile?.targetAudience || 'Seed-to-Series B SaaS founders and product leads',
      proofStories: activeProfile?.proofStories.map(ps => ({
        id: ps.id,
        keyCode: ps.keyCode,
        companyOrProduct: ps.companyOrProduct,
        impactMetric: ps.impactMetric,
        domainTags: ps.domainTags,
      })) || [],
    };
  }

  /**
   * POST /api/scraping/jobs/:id/regenerate-proposal
   * Cruce Tri-Factor: Vacante (Job) + Historia de Autoridad (ProofStory) + Oferta Específica (Transformación)
   * Genera en tiempo real con IA (Google Gemini 3.8 Flash) aplicando Humanizer (0 guiones largos, 30-35 palabras).
   */
  @Post('jobs/:id/regenerate-proposal')
  async regenerateProposal(
    @Param('id') jobId: string,
    @Body() body: { proofStoryKey?: string; personaName?: string },
    @Query('personaName') personaNameQuery?: string,
  ) {
    const tenantId = this.tenantContext.getTenantId();
    const activeProfile = await this.resolveActiveProfile(body?.personaName || personaNameQuery);

    const job = await this.prisma.jobPost.findFirst({
      where: { id: jobId, tenantId },
      include: {
        fitEvaluations: {
          where: activeProfile ? { positioningProfileId: activeProfile.id } : undefined,
          take: 1,
        },
        proposals: {
          where: activeProfile ? { positioningProfileId: activeProfile.id } : undefined,
          take: 1,
        },
      },
    });

    if (!job) {
      throw new NotFoundException(`Job con ID ${jobId} no encontrado`);
    }

    const fitEval = job.fitEvaluations[0] || null;

    // 1. Seleccionar la historia de autoridad solicitada o la sugerida
    const requestedKey = body?.proofStoryKey || fitEval?.suggestedProofStory;
    let selectedStory = activeProfile?.proofStories?.find(
      s => s.keyCode === requestedKey || s.id === requestedKey,
    );
    if (!selectedStory && activeProfile?.proofStories && activeProfile.proofStories.length > 0) {
      selectedStory = activeProfile.proofStories[0];
    }

    this.logger.log(`🤖 Regenerando propuesta Tri-Factor con IA para Job ${job.id} (Perfil: ${activeProfile?.personaName}) usando ProofStory ${selectedStory?.keyCode}`);

    // 2. Invocar ClaudeProposalService (Gemini 3.8 Flash)
    const proposalResult = await this.claudeProposal.generate({
      jobTitle: job.title,
      jobDescription: job.description,
      clientCountry: job.clientCountry || undefined,
      proofStoryKey: selectedStory?.keyCode || 'PEPPER_AI',
      proofStoryCompany: selectedStory?.companyOrProduct || 'Pepper AI',
      proofStoryMetric: selectedStory?.impactMetric || '17,000+ users and seed funding',
      offerHeadline: activeProfile?.offerHeadline || 'AI-native UX & High-Scale Product Architecture',
      targetAudience: activeProfile?.targetAudience || 'Seed-to-Series B SaaS founders and product leads',
      voiceRules: (activeProfile?.voiceRules as string[]) || [],
      normalizedRole: fitEval?.normalizedRole || 'Senior Product Specialist',
      platform: resolveJobPlatform(job),
      companyName: (job.rawApifyPayload as any)?.companyName || undefined,
    });

    if (!activeProfile) {
      throw new NotFoundException('Perfil de posicionamiento no encontrado');
    }

    // 3. Upsert en base de datos con uq_proposal_job_profile
    const proposal = await this.prisma.proposal.upsert({
      where: {
        uq_proposal_job_profile: {
          jobPostId: job.id,
          positioningProfileId: activeProfile.id,
        },
      },
      create: {
        jobPostId: job.id,
        positioningProfileId: activeProfile.id,
        contactName: proposalResult.contactName,
        coverLetter35Words: proposalResult.coverLetter35Words,
        technicalProposalBody: proposalResult.technicalProposalBody,
        mermaidDiagramCode: proposalResult.mermaidDiagramCode,
        publicWalkthroughSlug: `p-${job.id.substring(0, 8)}-${(activeProfile.personaName || 'lead').toLowerCase().replace(/[^a-z0-9]/g, '').substring(0, 4)}`,
      },
      update: {
        contactName: proposalResult.contactName,
        coverLetter35Words: proposalResult.coverLetter35Words,
        technicalProposalBody: proposalResult.technicalProposalBody,
        mermaidDiagramCode: proposalResult.mermaidDiagramCode,
      },
    });

    // 4. Actualizar suggestedProofStory si fue alterada
    if (selectedStory && fitEval) {
      await this.prisma.fitEvaluation.update({
        where: {
          uq_job_post_profile: {
            jobPostId: job.id,
            positioningProfileId: activeProfile.id,
          },
        },
        data: { suggestedProofStory: selectedStory.keyCode },
      });
    }

    return {
      success: true,
      jobId: job.id,
      contactNameFound: proposal.contactName,
      coverLetter: proposal.coverLetter35Words,
      technicalProposal: proposal.technicalProposalBody,
      mermaidCode: proposal.mermaidDiagramCode,
      suggestedProofStory: selectedStory?.keyCode,
      proposalDocLink: `http://localhost:7001/walkthrough/${proposal.publicWalkthroughSlug}`,
    };
  }

  private async resolveBaseCvForProfile(
    tenantId: string,
    activeProfile: any,
    lang: 'en' | 'es',
  ): Promise<BaseCvData> {
    const storedCv = activeProfile?.baseCv as any;
    if (storedCv?.translations?.[lang]) {
      return storedCv.translations[lang];
    }
    if (!activeProfile) {
      throw new BadRequestException('No existe un perfil activo o CV base configurado para este tenant.');
    }
    const tenantUser = await this.prisma.tenantUser.findFirst({
      where: { tenantId },
      select: { email: true },
    });
    return this.cvTailor.buildBaseCvFromProfile({
      personaName: activeProfile.personaName,
      roleTitle: activeProfile.roleTitle,
      offerHeadline: activeProfile.offerHeadline,
      targetAudience: activeProfile.targetAudience,
      coreRoles: activeProfile.coreRoles,
      hybridRoles: activeProfile.hybridRoles,
      searchKeywords: activeProfile.searchKeywords,
      ownerEmail: tenantUser?.email,
      proofStories: activeProfile.proofStories || [],
      lang,
    });
  }

  private async resolveTailoredApplication(
    tenantId: string,
    jobId: string,
    lang: 'en' | 'es',
    personaName?: string,
    customCvData?: BaseCvData,
    forceRefresh = false,
  ) {
    const activeProfile = await this.resolveActiveProfile(personaName);
    const job = await this.prisma.jobPost.findFirst({
      where: { id: jobId, tenantId },
    });
    if (!job) {
      throw new NotFoundException(`Job con ID ${jobId} no encontrado`);
    }

    const companyName = (job.rawApifyPayload as any)?.companyName || undefined;
    const baseCvData = customCvData || (await this.resolveBaseCvForProfile(tenantId, activeProfile, lang));
    const version = activeProfile?.updatedAt ? new Date(activeProfile.updatedAt).toISOString() : '0';
    const cacheKey = `${tenantId}:${job.id}:${activeProfile?.id || 'none'}:${lang}:${version}`;

    const result = await this.cvTailor.getOrAdaptApplication(
      cacheKey,
      {
        jobDescription: job.description,
        companyName,
        lang,
        baseCv: baseCvData,
      },
      forceRefresh || Boolean(customCvData),
    );

    return { job, result, cacheKey, activeProfile };
  }

  /**
   * POST /api/scraping/jobs/:id/tailor-application
   * Adapta el CV ATS y genera la Cover Letter gemela empalmada con la vacante (Paridad con Publications).
   */
  @Post('jobs/:id/tailor-application')
  async tailorApplication(
    @Param('id') jobId: string,
    @Body() body: { lang?: 'en' | 'es'; personaName?: string; customCvData?: BaseCvData; forceRefresh?: boolean },
    @Query('personaName') personaNameQuery?: string,
  ) {
    const tenantId = this.tenantContext.getTenantId();
    const lang = (body?.lang === 'es' ? 'es' : 'en') as 'en' | 'es';
    const { job, result } = await this.resolveTailoredApplication(
      tenantId,
      jobId,
      lang,
      body?.personaName || personaNameQuery,
      body?.customCvData,
      Boolean(body?.forceRefresh),
    );

    return {
      success: true,
      jobId: job.id,
      detectedCompany: result.detectedCompany,
      changesMade: result.changesMade,
      interviewQuestions: result.interviewQuestions,
      coverLetter: result.coverLetter,
      adaptedCv: result.adaptedCv,
    };
  }

  /**
   * GET /api/scraping/jobs/:id/cv-pdf
   * Renderiza y descarga el PDF vectorial del CV ATS adaptado vía Gotenberg Chromium.
   */
  @Get('jobs/:id/cv-pdf')
  async downloadCvPdf(
    @Param('id') jobId: string,
    @Query('lang') langQuery: string,
    @Query('personaName') personaNameQuery: string,
    @Query('inline') inlineQuery: string,
    @Res() res: Response,
  ) {
    const tenantId = this.tenantContext.getTenantId();
    const lang = (langQuery === 'es' ? 'es' : 'en') as 'en' | 'es';
    const { result, cacheKey, activeProfile } = await this.resolveTailoredApplication(
      tenantId,
      jobId,
      lang,
      personaNameQuery,
    );

    const resolvedTemplate = resolveDocumentTemplate(
      (activeProfile as any)?.brandKit,
      (activeProfile as any)?.documentTemplates,
      'ats_cv',
    );
    const pdfBuffer = await this.cvTailor.getOrGeneratePdf(`${cacheKey}:cv`, () =>
      this.cvTailor.generateCvPdf(result.adaptedCv, resolvedTemplate),
    );
    const filename = this.cvTailor.buildPdfFilename(
      result.adaptedCv.profile.name,
      'cv',
      result.detectedCompany,
      lang,
    );
    const disposition = inlineQuery === 'true' ? 'inline' : 'attachment';

    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${disposition}; filename="${filename}"`,
      'Content-Length': String(pdfBuffer.length),
    });
    res.end(pdfBuffer);
  }

  /**
   * GET /api/scraping/jobs/:id/cover-letter-pdf
   * Renderiza y descarga el PDF vectorial de la Cover Letter ATS gemela vía Gotenberg Chromium.
   */
  @Get('jobs/:id/cover-letter-pdf')
  async downloadCoverLetterPdf(
    @Param('id') jobId: string,
    @Query('lang') langQuery: string,
    @Query('personaName') personaNameQuery: string,
    @Query('inline') inlineQuery: string,
    @Res() res: Response,
  ) {
    const tenantId = this.tenantContext.getTenantId();
    const lang = (langQuery === 'es' ? 'es' : 'en') as 'en' | 'es';
    const { result, cacheKey, activeProfile } = await this.resolveTailoredApplication(
      tenantId,
      jobId,
      lang,
      personaNameQuery,
    );

    const resolvedTemplate = resolveDocumentTemplate(
      (activeProfile as any)?.brandKit,
      (activeProfile as any)?.documentTemplates,
      'ats_letter',
    );
    const pdfBuffer = await this.cvTailor.getOrGeneratePdf(`${cacheKey}:cl`, () =>
      this.cvTailor.generateCoverLetterPdf(
        result.adaptedCv.profile,
        result.coverLetter,
        result.detectedCompany,
        resolvedTemplate,
      ),
    );
    const filename = this.cvTailor.buildPdfFilename(
      result.adaptedCv.profile.name,
      'cover_letter',
      result.detectedCompany,
      lang,
    );
    const disposition = inlineQuery === 'true' ? 'inline' : 'attachment';

    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${disposition}; filename="${filename}"`,
      'Content-Length': String(pdfBuffer.length),
    });
    res.end(pdfBuffer);
  }

  /**
   * GET /api/scraping/jobs/:id/docx
   * Exporta cualquier documento del Document Studio a Word (.docx) respetando BrandKit y secciones.
   */
  @Get('jobs/:id/docx')
  async downloadDocx(
    @Param('id') jobId: string,
    @Query('docType') docTypeQuery: string,
    @Query('lang') langQuery: string,
    @Query('personaName') personaNameQuery: string,
    @Res() res: Response,
  ) {
    const tenantId = this.tenantContext.getTenantId();
    const lang = (langQuery === 'es' ? 'es' : 'en') as 'en' | 'es';
    const docType: PortableDocType =
      docTypeQuery === 'ats_cv' || docTypeQuery === 'ats_letter' ? docTypeQuery : 'technical_proposal';

    const activeProfile = await this.resolveActiveProfile(personaNameQuery);
    const resolvedTemplate = resolveDocumentTemplate(
      (activeProfile as any)?.brandKit,
      (activeProfile as any)?.documentTemplates,
      docType,
    );

    let title = 'Document';
    let subtitle = '';
    let sections: Record<string, string | string[]> = {};

    if (docType === 'technical_proposal') {
      const job = await this.prisma.jobPost.findFirst({
        where: { id: jobId, tenantId },
        include: {
          proposals: {
            where: activeProfile ? { positioningProfileId: activeProfile.id } : undefined,
            take: 1,
          },
        },
      });
      if (!job) throw new NotFoundException(`Job con ID ${jobId} no encontrado`);
      const prop = job.proposals[0];
      title = job.title;
      subtitle = prop?.contactName ? `Prepared for ${prop.contactName}` : '';
      sections = {
        executive_summary: prop?.coverLetter35Words || '',
        technical_solution: prop?.technicalProposalBody || '',
        roadmap_milestones: prop?.mermaidDiagramCode || '',
      };
    } else {
      const { result } = await this.resolveTailoredApplication(tenantId, jobId, lang, personaNameQuery);
      if (docType === 'ats_cv') {
        title = result.adaptedCv.profile.name;
        subtitle = `${result.adaptedCv.profile.role} · ${result.adaptedCv.profile.email}`;
        sections = {
          summary: result.adaptedCv.summary.text,
          skills_technical: result.adaptedCv.skills_technical.map((c) => `${c.category}: ${c.items.join(', ')}`),
          experience: result.adaptedCv.experience.map(
            (e) => `${e.title} — ${e.company} ${e.period}\n${e.description || ''}`,
          ),
          education: (result.adaptedCv.education || []).map((ed) => `${ed.degree} — ${ed.institution} (${ed.year})`),
          languages: (result.adaptedCv.languages || []).map((l) => `${l.name}: ${l.level}`),
        };
      } else {
        title = result.adaptedCv.profile.name;
        subtitle = `${result.adaptedCv.profile.role} · ${result.detectedCompany}`;
        sections = {
          subject: result.coverLetter.subject,
          salutation: result.coverLetter.salutation,
          paragraphs: result.coverLetter.paragraphs,
          valediction: `${result.coverLetter.valediction}\n${result.adaptedCv.profile.name}`,
        };
      }
    }

    const docxBuffer = await renderDocx({ title, subtitle, sections }, resolvedTemplate);
    const cleanTitle = title.replace(/[^a-zA-Z0-9_-]/g, '_').substring(0, 40) || 'document';
    const filename = `${cleanTitle}_${docType}_${lang}.docx`;

    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(docxBuffer.length),
    });
    res.end(docxBuffer);
  }

  @Get('jobs/:id/versions')
  async listDocumentVersions(
    @Param('id') jobId: string,
    @Query('docType') docTypeQuery: string,
    @Query('lang') langQuery: string,
    @Query('personaName') personaNameQuery: string,
  ) {
    if (!this.documentVersions) return { versions: [] };
    const tenantId = this.tenantContext.getTenantId();
    const activeProfile = await this.resolveActiveProfile(personaNameQuery);
    if (!activeProfile) return { versions: [] };
    const docType: PortableDocType =
      docTypeQuery === 'ats_cv' || docTypeQuery === 'ats_letter' ? docTypeQuery : 'technical_proposal';
    const lang = (langQuery === 'es' ? 'es' : 'en') as 'en' | 'es';
    const versions = await this.documentVersions.listVersions(
      tenantId,
      jobId,
      activeProfile.id,
      docType,
      lang,
    );
    return { versions };
  }

  private async renderVersionPdfBuffer(
    tenantId: string,
    jobId: string,
    docType: PortableDocType,
    lang: 'en' | 'es',
    personaName: string | undefined,
    activeProfile: any,
    title?: string,
    sections?: Record<string, string>,
  ): Promise<Buffer> {
    const resolvedTemplate = resolveDocumentTemplate(
      activeProfile?.brandKit,
      activeProfile?.documentTemplates,
      docType,
    );

    if (docType === 'technical_proposal') {
      return this.pdfService.generateTechnicalProposalPdf({
        jobTitle: title || 'Technical Proposal',
        contactName: 'Hiring Team',
        coverLetter35Words: sections?.['executive_summary'] || '',
        technicalProposalBody: sections?.['technical_solution'] || '',
        mermaidDiagramCode: sections?.['roadmap_milestones'] || '',
        resolvedTemplate,
      });
    }

    const { result } = await this.resolveTailoredApplication(tenantId, jobId, lang, personaName);
    if (docType === 'ats_cv') {
      return this.cvTailor.generateCvPdf(result.adaptedCv, resolvedTemplate);
    }
    const coverLetter = sections?.['paragraphs']
      ? {
          ...result.coverLetter,
          paragraphs: String(sections['paragraphs']).split(/\n{2,}/).filter(Boolean),
        }
      : result.coverLetter;
    return this.cvTailor.generateCoverLetterPdf(
      result.adaptedCv.profile,
      coverLetter,
      result.detectedCompany,
      resolvedTemplate,
    );
  }

  @Get('jobs/:id/versions/:version/pdf')
  async getDocumentVersionPdf(
    @Param('id') jobId: string,
    @Param('version') versionParam: string,
    @Query('docType') docTypeQuery: string,
    @Query('lang') langQuery: string,
    @Query('personaName') personaNameQuery: string,
    @Res() res: Response,
  ) {
    if (!this.documentVersions) {
      throw new BadRequestException('DocumentVersionService no disponible');
    }
    const version = Number(versionParam);
    if (!Number.isFinite(version) || version < 1) {
      throw new BadRequestException('Versión inválida');
    }
    const tenantId = this.tenantContext.getTenantId();
    const activeProfile = await this.resolveActiveProfile(personaNameQuery);
    if (!activeProfile) throw new NotFoundException('Perfil activo no encontrado');

    const docType: PortableDocType =
      docTypeQuery === 'ats_cv' || docTypeQuery === 'ats_letter' ? docTypeQuery : 'technical_proposal';
    const lang = (langQuery === 'es' ? 'es' : 'en') as 'en' | 'es';

    const hit = await this.documentVersions.getOrBackfillVersionPdf({
      tenantId,
      jobPostId: jobId,
      positioningProfileId: activeProfile.id,
      docType,
      lang,
      version,
      renderFallback: async () => {
        const list = await this.documentVersions!.listVersions(
          tenantId,
          jobId,
          activeProfile.id,
          docType,
          lang,
        );
        const rec = list.find((v: any) => v.version === version);
        return this.renderVersionPdfBuffer(
          tenantId,
          jobId,
          docType,
          lang,
          personaNameQuery,
          activeProfile,
          rec?.title,
          (rec?.sectionsJson || {}) as Record<string, string>,
        );
      },
    });

    if (!hit) {
      throw new NotFoundException(`Versión v${version} no encontrada`);
    }

    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${docType}_v${version}_${lang}.pdf"`,
      'Content-Length': String(hit.buffer.length),
      'Cache-Control': 'private, max-age=300',
      'X-Cache': hit.cacheStatus,
    });
    res.end(hit.buffer);
  }

  @Post('jobs/:id/versions')
  async saveDocumentVersion(
    @Param('id') jobId: string,
    @Body()
    body: {
      docType?: PortableDocType;
      lang?: 'en' | 'es';
      personaName?: string;
      title?: string;
      sections?: Record<string, string>;
    },
  ) {
    if (!this.documentVersions) {
      throw new BadRequestException('DocumentVersionService no disponible');
    }
    const tenantId = this.tenantContext.getTenantId();
    const activeProfile = await this.resolveActiveProfile(body?.personaName);
    if (!activeProfile) throw new NotFoundException('Perfil activo no encontrado');

    const docType: PortableDocType =
      body?.docType === 'ats_cv' || body?.docType === 'ats_letter'
        ? body.docType
        : 'technical_proposal';
    const lang = (body?.lang === 'es' ? 'es' : 'en') as 'en' | 'es';

    const pdfBuffer = await this.renderVersionPdfBuffer(
      tenantId,
      jobId,
      docType,
      lang,
      body?.personaName,
      activeProfile,
      body?.title,
      body?.sections,
    );

    const saved = await this.documentVersions.saveVersion({
      tenantId,
      jobPostId: jobId,
      positioningProfileId: activeProfile.id,
      docType,
      lang,
      title: body?.title || docType,
      sections: body?.sections || {},
      pdfBuffer,
    });
    return { success: true, version: saved };
  }

  /**
   * POST /api/scraping/synthesize-batch
   * Genera propuestas en lote para los empleos de alto fitScore (Highest Fit Score First).
   */
  /**
   * POST /api/scraping/upwork-job/import
   * Extrae una vacante puntual de Upwork vía Apify por URL (~02...), la califica y la persiste como UPWORK.
   */
  @Post('upwork-job/import')
  async importUpworkJobByUrl(@Body() body: { url?: string; personaName?: string }) {
    const tenantId = this.tenantContext.getTenantId();
    const jobId = extractUpworkNumericJobIdFromUrl(body?.url || '');
    if (!jobId) {
      throw new BadRequestException('URL de Upwork inválida. Debe contener un ID numérico (~02...).');
    }

    const res = await this.apifyService.runUpworkUpdateByIdsWithMeta([jobId], { maxTotalChargeUsd: 0.02 });
    const rawItem = (res.items || []).find((it: any) => String(it?.upwork_job_id || it?.id || '').trim() === jobId && it?.type !== 'not found');
    if (!rawItem) {
      throw new NotFoundException('No se pudo obtener la vacante desde Upwork (no encontrada o acceso restringido).');
    }

    const normalized = this.apifyAdapter.normalizeRaw(rawItem);
    const activeProfile = await this.resolveActiveProfile(body?.personaName);
    const scrapeConfig = await this.prisma.scrapeConfig.findFirst({ where: { tenantId } });
    const payloadWithMeta = { ...(normalized.rawPayload as any), _platform: 'UPWORK', _isPriority: true, companyName: normalized.companyName, applyUrl: normalized.jobUrl || body?.url, _lastObservedAt: new Date().toISOString() };

    const jobPost = await this.prisma.jobPost.upsert({
      where: { uq_tenant_external_job: { tenantId, externalUpworkId: jobId } },
      create: {
        tenant: { connect: { id: tenantId } }, externalUpworkId: jobId, title: normalized.title, description: normalized.description,
        budgetType: normalized.budgetType, budgetFixed: normalized.budgetFixed, hourlyMin: normalized.hourlyMin, hourlyMax: normalized.hourlyMax,
        clientCountry: normalized.clientCountry, clientRating: normalized.clientRating, clientTotalSpend: normalized.clientTotalSpend,
        proposalsCount: normalized.proposalsCount ?? 0, proposalsCountKnown: normalized.proposalsCountKnown,
        isPaymentVerified: normalized.isPaymentVerified, paymentVerificationKnown: normalized.paymentVerificationKnown,
        jobUrl: normalized.jobUrl || body?.url, postedAt: normalized.postedAt || new Date(), postedAtKnown: normalized.postedAtKnown,
        status: JobStatus.NEEDS_REVIEW, rawApifyPayload: payloadWithMeta,
      },
      update: { title: normalized.title, description: normalized.description, jobUrl: normalized.jobUrl || body?.url, rawApifyPayload: payloadWithMeta },
    });

    const evaluation = this.fitCalculator.calculate(buildFitCalculationInput({ job: jobPost, normalized, activeProfile, scrapeConfig }));
    if (activeProfile) {
      await this.prisma.fitEvaluation.upsert({
        where: { uq_job_post_profile: { jobPostId: jobPost.id, positioningProfileId: activeProfile.id } },
        create: {
          jobPostId: jobPost.id, positioningProfileId: activeProfile.id, overallScore: evaluation.overallScore, fitTier: evaluation.fitTier as FitTier,
          strategicLane: evaluation.strategicLane as StrategicLane, normalizedRole: evaluation.normalizedRole, skillScore: evaluation.skillScore,
          aiFeasibilityScore: evaluation.aiFeasibilityScore, clientQualityScore: evaluation.clientQualityScore, recencyScore: evaluation.recencyScore,
          isCapped: evaluation.isCapped, capReason: evaluation.capReason, summaryRationale: evaluation.summaryRationale,
          detectedGaps: evaluation.detectedGaps, suggestedProofStory: evaluation.suggestedProofStory,
        },
        update: { overallScore: evaluation.overallScore, fitTier: evaluation.fitTier as FitTier, strategicLane: evaluation.strategicLane as StrategicLane, normalizedRole: evaluation.normalizedRole },
      });
      await this.prisma.proposal.upsert({
        where: { uq_proposal_job_profile: { jobPostId: jobPost.id, positioningProfileId: activeProfile.id } },
        create: { jobPostId: jobPost.id, positioningProfileId: activeProfile.id, contactName: normalized.companyName || 'Client', coverLetter35Words: '', technicalProposalBody: '', mermaidDiagramCode: '' },
        update: {},
      });
    }

    return { success: true, jobPost, evaluation, usageTotalUsd: res.usageTotalUsd };
  }

  /**
   * POST /api/scraping/custom-job/analyze
   * Ingesta una vacante por URL o texto, calcula Fit/Gaps y genera el kit de postulación (CV ATS, Carta, Propuesta).
   */
  @Post('custom-job/analyze')
  async analyzeCustomJob(
    @Body() body: { url?: string; rawText?: string; personaName?: string; lang?: 'en' | 'es'; companyName?: string },
  ) {
    const tenantId = this.tenantContext.getTenantId();
    if (!body?.url && !body?.rawText) {
      throw new BadRequestException('Debes proporcionar una URL o el texto de la vacante.');
    }

    if (!this.externalJobExtractor) {
      throw new BadRequestException('Servicio de extracción de vacantes externas no disponible.');
    }

    // 1. Extraer datos estructurados de la vacante
    const extracted = body.url
      ? await this.externalJobExtractor.extractFromUrl(body.url)
      : await this.externalJobExtractor.extractFromRawText(body.rawText!);

    // Si el usuario especificó o corrigió explícitamente el nombre de la empresa, tiene máxima prioridad
    const safeCompanyName = (body.companyName && body.companyName.trim())
      ? body.companyName.trim()
      : (typeof extracted.companyName === 'string' && extracted.companyName.trim()
          ? extracted.companyName.trim()
          : 'Hiring Team');
    extracted.companyName = safeCompanyName;

    // 1.1 Enriquecer inteligencia de la empresa vía Orion Search (SearXNG + Trafilatura) y Gemini
    let companyProfile: any = undefined;
    if (this.companyEnricher && safeCompanyName !== 'Hiring Team') {
      try {
        companyProfile = await this.companyEnricher.enrichCompany(
          safeCompanyName,
          extracted.location,
          extracted.jobUrl,
        );
      } catch (err: any) {
        this.logger.warn(`Failed to enrich company "${safeCompanyName}": ${err.message}`);
      }
    }

    // 2. Perfil activo para calibración
    const activeProfile = await this.resolveActiveProfile(body.personaName);

    // 3. Evaluar Fit, Drivers y Skill Gaps
    const evaluation = this.fitCalculator.calculate({
      title: extracted.title,
      description: extracted.description,
      skills: extracted.requiredSkills,
      taxonomy: activeProfile
        ? {
            coreRoles: activeProfile.coreRoles,
            hybridRoles: activeProfile.hybridRoles,
            tangentialRoles: activeProfile.tangentialRoles,
            excludedRoles: activeProfile.excludedRoles,
          }
        : undefined,
      weights: activeProfile
        ? {
            skill: activeProfile.weightSkill,
            ai: activeProfile.weightAi,
            client: activeProfile.weightClient,
            recency: activeProfile.weightRecency,
          }
        : undefined,
      clientCountry: extracted.location,
      postedDate: extracted.postedAt,
    });

    // 4. Adaptar CV ATS y redactar Carta de Presentación en idioma objetivo (EN / ES)
    const lang = (body.lang === 'es' ? 'es' : 'en') as 'en' | 'es';
    const baseCvData = await this.resolveBaseCvForProfile(tenantId, activeProfile, lang);

    const adaptedResult = await this.cvTailor.adaptCvAndCoverLetter({
      jobDescription: extracted.description,
      companyName: safeCompanyName,
      companyProfile,
      lang,
      baseCv: baseCvData,
    });

    const isEn = lang === 'en';
    const industryInfo = companyProfile?.industry ? ` (${companyProfile.industry})` : '';
    const productMission = companyProfile?.coreProduct
      ? (isEn ? `\n\nTarget architecture and operational alignment for ${companyProfile.coreProduct}.` : `\n\nAlineado a la arquitectura y objetivos de ${companyProfile.coreProduct}.`)
      : '';
    const techProposal = isEn
      ? `## Technical Execution Proposal for ${safeCompanyName}${industryInfo}\n\nSolution architecture, modular design, and CI/CD strategy for the ${extracted.title} role.${productMission}`
      : `## Propuesta de Ejecución Técnica para ${safeCompanyName}${industryInfo}\n\nDiseño de solución e integración continua para el rol de ${extracted.title}.${productMission}`;

    const mermaidCode = isEn
      ? 'flowchart TD\n  A[Requirements & Spec Review] --> B[Architecture & Prototype]\n  B --> C[Modular Implementation]\n  C --> D[Deploy & Production Monitoring]'
      : 'flowchart TD\n  A[Análisis de Requerimientos] --> B[Arquitectura & Prototipo]\n  B --> C[Implementación Modular]\n  C --> D[Despliegue & Monitoreo]';

    // 5. Persistir en Base de Datos bajo aislamiento estricto de tenant
    const customExternalId = `ext:${Date.now()}:${Math.random().toString(36).substring(7)}`;
    const jobPost = await this.prisma.jobPost.create({
      data: {
        tenantId,
        externalUpworkId: customExternalId,
        title: extracted.title,
        description: extracted.description,
        clientCountry: extracted.location,
        jobUrl: extracted.jobUrl || 'https://custom-vacancy.internal',
        postedAt: (extracted.postedAt && !isNaN(extracted.postedAt.getTime())) ? extracted.postedAt : new Date(),
        status: 'NEEDS_REVIEW',
        rawApifyPayload: {
          _platform: 'CUSTOM',
          companyName: safeCompanyName,
          companyProfile,
          skills: extracted.requiredSkills,
          rawPayload: extracted.rawPayload,
        },
        fitEvaluations: {
          create: {
            positioningProfileId: activeProfile?.id,
            overallScore: evaluation.overallScore,
            fitTier: evaluation.fitTier,
            strategicLane: evaluation.strategicLane as any,
            normalizedRole: evaluation.normalizedRole || extracted.title,
            skillScore: evaluation.skillScore,
            aiFeasibilityScore: evaluation.aiFeasibilityScore,
            clientQualityScore: evaluation.clientQualityScore,
            recencyScore: evaluation.recencyScore,
            isCapped: evaluation.isCapped,
            capReason: evaluation.capReason,
            summaryRationale: evaluation.summaryRationale,
            detectedGaps: evaluation.detectedGaps,
            suggestedProofStory: evaluation.suggestedProofStory,
          },
        },
        proposals: {
          create: {
            positioningProfileId: activeProfile?.id,
            contactName: 'Hiring Team',
            coverLetter35Words: adaptedResult.coverLetter?.paragraphs?.join('\n\n') || '',
            technicalProposalBody: techProposal,
            mermaidDiagramCode: mermaidCode,
          },
        },
      },
    });

    return {
      success: true,
      jobId: jobPost.id,
      lang,
      title: extracted.title,
      companyName: safeCompanyName,
      companyProfile,
      location: extracted.location,
      description: extracted.description,
      requiredSkills: extracted.requiredSkills,
      fitScore: evaluation.overallScore,
      fitLabel: evaluation.overallScore >= 70 ? 'High' : (evaluation.overallScore >= 45 ? 'Medium' : 'Low'),
      strategicLane: evaluation.strategicLane,
      drivers: evaluation.drivers,
      drags: evaluation.drags,
      scoreNotes: evaluation.summaryRationale,
      adaptedCv: adaptedResult.adaptedCv,
      coverLetter: adaptedResult.coverLetter,
      technicalProposal: techProposal,
      mermaidCode,
    };
  }

  /**
   * POST /api/scraping/custom-job/compile-pdf
   * Compila los cambios humanos editados en vivo en un PDF ATS final vía Gotenberg.
   */
  @Post('custom-job/compile-pdf')
  async compileCustomCvPdf(
    @Body() body: { cvData: any; filename?: string },
    @Res() res: Response,
  ) {
    if (!body?.cvData) {
      throw new BadRequestException('cvData es requerido para compilar el PDF');
    }
    const pdfBuffer = await this.cvTailor.generateCvPdf(body.cvData);
    const filename = body.filename || `cv_tailored_${new Date().toISOString().slice(0, 10)}.pdf`;
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(pdfBuffer.length),
    });
    res.end(pdfBuffer);
  }

  @Post('synthesize-batch')
  async synthesizeBatch(
    @Body() body: { minScore?: number; overwrite?: boolean; limit?: number; personaName?: string },
    @Query('personaName') personaNameQuery?: string,
  ) {
    const tenantId = this.tenantContext.getTenantId();
    const minScore = body?.minScore ?? 75;
    const overwrite = body?.overwrite ?? false;
    const limit = body?.limit ?? 10;
    const activeProfile = await this.resolveActiveProfile(body?.personaName || personaNameQuery);

    const candidates = await this.prisma.jobPost.findMany({
      where: {
        tenantId,
        fitEvaluations: {
          some: {
            positioningProfileId: activeProfile?.id,
            overallScore: { gte: minScore },
          },
        },
        ...(overwrite || !activeProfile ? {} : {
          proposals: {
            none: { positioningProfileId: activeProfile.id },
          },
        }),
      },
      include: {
        fitEvaluations: {
          where: activeProfile ? { positioningProfileId: activeProfile.id } : undefined,
          take: 1,
        },
        proposals: {
          where: activeProfile ? { positioningProfileId: activeProfile.id } : undefined,
          take: 1,
        },
      },
      take: limit,
    });

    // Ordenar en memoria por fitScore desc
    candidates.sort((a, b) => ((b.fitEvaluations[0]?.overallScore || 0) - (a.fitEvaluations[0]?.overallScore || 0)));

    this.logger.log(`⚡ Iniciando síntesis en lote para ${candidates.length} empleos (minScore: ${minScore}, Perfil: ${activeProfile?.personaName})`);

    const results = [];
    for (const job of candidates) {
      const fitEval = job.fitEvaluations[0];
      const selectedStory = activeProfile?.proofStories?.find(
        s => s.keyCode === fitEval?.suggestedProofStory,
      ) || activeProfile?.proofStories?.[0];

      try {
        const proposalResult = await this.claudeProposal.generate({
          jobTitle: job.title,
          jobDescription: job.description,
          clientCountry: job.clientCountry || undefined,
          proofStoryKey: selectedStory?.keyCode || 'PEPPER_AI',
          proofStoryCompany: selectedStory?.companyOrProduct || 'Pepper AI',
          proofStoryMetric: selectedStory?.impactMetric || '17,000+ active users',
          offerHeadline: activeProfile?.offerHeadline || 'AI-native UX & High-Scale Product Architecture',
          targetAudience: activeProfile?.targetAudience || 'Seed-to-Series B SaaS founders and product leads',
          voiceRules: (activeProfile?.voiceRules as string[]) || [],
          normalizedRole: fitEval?.normalizedRole || 'Senior Product Specialist',
          platform: resolveJobPlatform(job),
          companyName: (job.rawApifyPayload as any)?.companyName || undefined,
        });

        if (activeProfile) {
          const proposal = await this.prisma.proposal.upsert({
            where: {
              uq_proposal_job_profile: {
                jobPostId: job.id,
                positioningProfileId: activeProfile.id,
              },
            },
            create: {
              jobPostId: job.id,
              positioningProfileId: activeProfile.id,
              contactName: proposalResult.contactName,
              coverLetter35Words: proposalResult.coverLetter35Words,
              technicalProposalBody: proposalResult.technicalProposalBody,
              mermaidDiagramCode: proposalResult.mermaidDiagramCode,
              publicWalkthroughSlug: `p-${job.id.substring(0, 8)}-${(activeProfile.personaName || 'lead').toLowerCase().replace(/[^a-z0-9]/g, '').substring(0, 4)}`,
            },
            update: {
              contactName: proposalResult.contactName,
              coverLetter35Words: proposalResult.coverLetter35Words,
              technicalProposalBody: proposalResult.technicalProposalBody,
              mermaidDiagramCode: proposalResult.mermaidDiagramCode,
            },
          });

          results.push({
            jobId: job.id,
            title: job.title,
            overallScore: fitEval?.overallScore,
            contactName: proposal.contactName,
            wordCount: proposal.coverLetter35Words.split(/\s+/).filter(Boolean).length,
            slug: proposal.publicWalkthroughSlug,
          });
        }
      } catch (err) {
        this.logger.error(`Error sintetizando propuesta para job ${job.id}:`, err);
      }
    }

    return {
      success: true,
      processed: results.length,
      candidatesFound: candidates.length,
      results,
    };
  }

  /**
   * GET /api/scraping/jobs/:id/technical-proposal-pdf
   * Genera y descarga la propuesta técnica ejecutiva completa en PDF vía Gotenberg con diagramas Mermaid vectoriales.
   */
  @Get('jobs/:id/technical-proposal-pdf')
  async downloadTechnicalProposalPdf(
    @Param('id') id: string,
    @Res() res: Response,
    @Query('personaName') personaNameQuery?: string,
  ) {
    const tenantId = this.tenantContext.getTenantId();
    const activeProfile = await this.resolveActiveProfile(personaNameQuery);

    const job = await this.prisma.jobPost.findFirst({
      where: { id, tenantId },
      include: {
        proposals: {
          where: activeProfile ? { positioningProfileId: activeProfile.id } : undefined,
          take: 1,
        },
        fitEvaluations: {
          where: activeProfile ? { positioningProfileId: activeProfile.id } : undefined,
          take: 1,
        },
      },
    });

    if (!job) {
      throw new NotFoundException(`No se encontró el empleo con ID ${id}`);
    }

    const proposal = job.proposals[0];
    const fitEvaluation = job.fitEvaluations[0];

    if (!proposal?.technicalProposalBody) {
      throw new NotFoundException(`El empleo no cuenta con propuesta técnica generada`);
    }

    let proofStoryCompany = 'Pepper AI';
    let proofStoryMetric = '17,000+ users and seed funding';

    if (fitEvaluation?.suggestedProofStory) {
      const story = await this.prisma.proofStory.findFirst({
        where: { keyCode: fitEvaluation.suggestedProofStory },
      });
      if (story) {
        proofStoryCompany = story.companyOrProduct;
        proofStoryMetric = story.impactMetric;
      }
    }

    let budgetStr = 'Not Specified';
    if (job.budgetType === BudgetType.HOURLY) {
      budgetStr = `Hourly $${job.hourlyMin || 0} - $${job.hourlyMax || 0}/hr`;
    } else if (job.budgetType === BudgetType.FIXED) {
      budgetStr = `Fixed Price: $${job.budgetFixed || 0}`;
    }

    const pdfBuffer = await this.pdfService.generateTechnicalProposalPdf({
      jobTitle: job.title,
      clientCountry: job.clientCountry || undefined,
      budget: budgetStr,
      clientRating: Number(job.clientRating || 0),
      clientTotalSpend: Number(job.clientTotalSpend || 0),
      contactName: proposal.contactName || 'Hiring Team',
      coverLetter35Words: proposal.coverLetter35Words || '',
      technicalProposalBody: proposal.technicalProposalBody,
      mermaidDiagramCode: proposal.mermaidDiagramCode || '',
      proofStoryCompany,
      proofStoryMetric,
      profileHeadline: activeProfile?.offerHeadline,
      resolvedTemplate: resolveDocumentTemplate(
        (activeProfile as any)?.brandKit,
        (activeProfile as any)?.documentTemplates,
        'technical_proposal',
      ),
    });

    const sanitizedFilename = (job.title || 'Technical_Proposal')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .substring(0, 45);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Strategic_Proposal_${sanitizedFilename}.pdf"`,
    );
    res.setHeader('Content-Length', pdfBuffer.length);
    res.end(pdfBuffer);
  }

  /**
   * GET /api/scraping/report
   * Genera el informe plano exacto con las 17 columnas de la tabla diaria de Upwork
   */
  @Get('report')
  async getDailyReport(
    @Query('personaName') personaNameQuery?: string,
    @Query('platform') platformQuery?: string,
  ) {
    const tenantId = this.tenantContext.getTenantId();
    const activeProfile = await this.resolveActiveProfile(personaNameQuery);
    const [jobs, scrapeConfig] = await Promise.all([
      this.prisma.jobPost.findMany({
        where: {
          tenantId,
          ...(activeProfile ? {
            fitEvaluations: {
              some: { positioningProfileId: activeProfile.id },
            },
          } : {}),
        },
        include: {
          fitEvaluations: {
            where: activeProfile ? { positioningProfileId: activeProfile.id } : undefined,
            take: 1,
          },
          proposals: {
            where: activeProfile ? { positioningProfileId: activeProfile.id } : undefined,
            take: 1,
          },
        },
        orderBy: [
          { postedAt: 'desc' },
        ],
      }),
      this.prisma.scrapeConfig.findFirst({ where: { tenantId } }),
    ]);

    const targetCountries = (scrapeConfig?.targetCountries || []).map((c: string) => c.trim().toLowerCase());
    const excludedCountries = (scrapeConfig?.excludedCountries || []).map((c: string) => c.trim().toLowerCase());

    const mapped = jobs.map((rawJob) => {
      const fitEvaluation = rawJob.fitEvaluations[0] || null;
      const proposal = rawJob.proposals[0] || null;
      const job = {
        ...rawJob,
        status: fitEvaluation?.status || rawJob.status,
        fitEvaluation,
        proposal,
      };
      // 1. Formateo de Presupuesto
      let budgetStr = 'NOT_SHOWN';
      if (job.budgetType === BudgetType.HOURLY) {
        budgetStr = (job.hourlyMin || job.hourlyMax)
          ? `HOURLY ${job.hourlyMin || 0}-${job.hourlyMax || 0}`
          : 'HOURLY (No especificado)';
      } else if (job.budgetType === BudgetType.FIXED) {
        budgetStr = job.budgetFixed
          ? `FIXED ${job.budgetFixed}`
          : 'FIXED (No especificado)';
      }

      // 2. Formateo de Fit Label
      const fitLabel = job.fitEvaluation?.fitTier === 'HIGH' ? 'High' 
                     : job.fitEvaluation?.fitTier === 'MEDIUM' ? 'Medium' 
                     : 'Low';

      // 3. Formateo de Status
      const statusMap: Record<string, string> = {
        NEEDS_REVIEW: 'Needs Review',
        APPROVED: 'Approved',
        SKIPPED: 'Skipped',
        APPLIED: 'Applied',
      };
      const statusStr = statusMap[job.status] || 'Needs Review';

      // 4. Notas del Score (Métricas + Gaps + Capped)
      const ev = job.fitEvaluation;
      let scoreNotes = ev ? `skill ${ev.skillScore} / AI ${ev.aiFeasibilityScore} / client ${ev.clientQualityScore} / recency ${ev.recencyScore}.` : '';
      if (ev?.isCapped) {
        scoreNotes += ` ${ev.capReason}.`;
      }
      if (ev?.detectedGaps) {
        scoreNotes += ` Gaps: ${ev.detectedGaps}.`;
      }

      // 5. Drivers & Drags Decisionales Estructurados (Stitch Cockpit Specification)
      const clientTrust = job.rawApifyPayload && resolveJobPlatform(job) === 'UPWORK'
        ? this.apifyAdapter?.normalizeRaw?.(job.rawApifyPayload as Record<string, any>) ?? null
        : null;
      const drivers: DecisionFactor[] = [];
      const drags: DecisionFactor[] = [];
      const cCountry = (job.clientCountry || '').trim().toLowerCase();
      const isTargetCountry = cCountry && targetCountries.some((t: string) => cCountry.includes(t) || t.includes(cCountry));
      const isExcludedCountry = cCountry && excludedCountries.some((e: string) => cCountry.includes(e) || e.includes(cCountry));
      const clientSpendNum = Number(job.clientTotalSpend || 0);
      const clientRatingNum = Number(job.clientRating || 0);
      const hourlyMaxNum = Number(job.hourlyMax || 0);
      const hourlyMinNum = Number(job.hourlyMin || 0);
      const budgetFixedNum = Number(job.budgetFixed || 0);

      if (ev) {
        // Gasto Histórico del Cliente
        if (clientSpendNum >= 20000) {
          drivers.push({
            title: 'Cliente con alto gasto histórico',
            description: `+$${Math.round(clientSpendNum).toLocaleString()} USD invertidos en Upwork con historial de pago verificado y contratos exitosos.`,
          });
        } else if (clientSpendNum >= 5000) {
          drivers.push({
            title: 'Cliente con inversión probada',
            description: `$${Math.round(clientSpendNum).toLocaleString()} USD gastados en la plataforma, indicando seriedad de contratación.`,
          });
        } else if (clientSpendNum < 500) {
          drags.push({
            title: 'Historial en blanco',
            description: `Cliente nuevo en plataforma ($${Math.round(clientSpendNum)} USD gastados, 0 contrataciones previas registradas).`,
          });
        }

        // Competencia / Ventana de Postulación
        if (job.proposalsCountKnown && job.proposalsCount <= 5) {
          drivers.push({
            title: 'Ventana dorada de postulación',
            description: `Solo ${job.proposalsCount} propuestas enviadas. Ser de los primeros 5 dispara radicalmente la tasa de apertura y entrevista.`,
          });
        } else if (job.proposalsCountKnown && job.proposalsCount > 20) {
          drags.push({
            title: 'Alta competencia saturada',
            description: `Más de ${job.proposalsCount} freelancers han postulado. Requiere un ángulo de diferenciación inmediato en las primeras 2 líneas.`,
          });
        }

        // Coincidencia de Stack / Rol
        if (ev.skillScore >= 75) {
          drivers.push({
            title: 'Coincidencia exacta de stack',
            description: `Rol clasificado como ${ev.normalizedRole} con afinidad técnica del ${ev.skillScore}% respecto a tus keywords y casos de estudio.`,
          });
        } else if (ev.skillScore <= 35) {
          drags.push({
            title: 'Desalineación temática (Off-Niche)',
            description: `Afinidad baja (${ev.skillScore}%). El cliente solicita habilidades comisionistas o fuera de tu stack de valor principal.`,
          });
        }

        // Tarifa / Presupuesto (usando tarifa calibrada del perfil activo)
        const minHourlyCalibrated = Number(activeProfile?.minHourlyRate ?? scrapeConfig?.minHourlyRate ?? 40);
        const minFixedCalibrated = Number(activeProfile?.minBudgetFixed ?? scrapeConfig?.minBudgetFixed ?? 1000);
        if (job.budgetType === BudgetType.HOURLY && hourlyMaxNum >= minHourlyCalibrated && hourlyMaxNum > 0) {
          drivers.push({
            title: 'Tarifa alineada a tu valor',
            description: `Rango $${hourlyMinNum}-$${hourlyMaxNum}/h cumple o supera tu tarifa mínima calibrada ($${minHourlyCalibrated}/h), ofreciendo alto margen.`,
          });
        } else if (job.budgetType === BudgetType.FIXED && budgetFixedNum >= minFixedCalibrated && budgetFixedNum > 0) {
          drivers.push({
            title: 'Presupuesto Fixed-Price saludable',
            description: `Presupuesto asignado de $${budgetFixedNum.toLocaleString()} USD cumple tu mínimo calibrado ($${minFixedCalibrated.toLocaleString()}).`,
          });
        } else if (job.budgetType === BudgetType.HOURLY && hourlyMaxNum < minHourlyCalibrated && hourlyMaxNum > 0) {
          drags.push({
            title: 'Tarifa por debajo de umbral',
            description: `Tarifa máxima declarada de $${hourlyMaxNum}/h inferior a tu tarifa calibrada ($${minHourlyCalibrated}/h).`,
          });
        } else if (job.budgetType === BudgetType.FIXED && budgetFixedNum < minFixedCalibrated && budgetFixedNum > 0) {
          drags.push({
            title: 'Presupuesto por debajo de umbral',
            description: `Presupuesto fijo de $${budgetFixedNum.toLocaleString()} USD inferior a tu mínimo calibrado ($${minFixedCalibrated.toLocaleString()}).`,
          });
        }

        // Reputación
        if (clientRatingNum >= 4.8) {
          drivers.push({
            title: 'Excelente reputación del cliente',
            description: `${clientRatingNum.toFixed(2)} estrellas promedio otorgadas por freelancers anteriores, confirmando un trato profesional.`,
          });
        } else if (clientRatingNum > 0 && clientRatingNum < 4.0) {
          drags.push({
            title: 'Calificaciones mixtas o bajas',
            description: `Promedio de ${clientRatingNum.toFixed(1)}/5.0 estrellas, alertando sobre posibles fricciones en contratos previos.`,
          });
        }

        // Método de pago
        if (job.isPaymentVerified) {
          drivers.push({
            title: 'Método de pago verificado',
            description: 'Fondo financiero verificado en Upwork; liquidez de cobro garantizada sin riesgo de disputa.',
          });
        } else {
          drags.push({
            title: 'Método de pago no verificado',
            description: 'El cliente aún no valida un método de pago oficial (-20 pts de penalización por riesgo de impago).',
          });
        }

        // Mercado Geográfico
        if (isTargetCountry) {
          drivers.push({
            title: 'Mercado geográfico prioritario',
            description: `Cliente radicado en ${job.clientCountry}, mercado objetivo de alta inversión y afinidad cultural (+15 pts).`,
          });
        } else if (isExcludedCountry) {
          drags.push({
            title: 'País en lista de exclusión',
            description: `Cliente ubicado en ${job.clientCountry}, mercado catalogado con alta fricción o bajo ratio de contratación.`,
          });
        }

        // Frescura (calculada con la antigüedad real de postedAt para evitar contradicciones)
        const ageHours = job.postedAtKnown && job.postedAt
          ? Math.max(0, (Date.now() - new Date(job.postedAt).getTime()) / 3600000)
          : null;
        if (ageHours != null ? ageHours < 6 : ev.recencyScore >= 85) {
          drivers.push({
            title: 'Vacante ultra fresca (<6h)',
            description: 'Publicada recientemente; el cliente está activo en plataforma revisando propuestas en tiempo real.',
          });
        } else if (ageHours != null ? ageHours > 24 : ev.recencyScore <= 50) {
          drags.push({
            title: 'Vacante con antigüedad (>24h)',
            description: 'Publicada hace más de 24 horas; ventana inicial de postulación superada.',
          });
        }

        // Techo de seguridad
        if (ev.isCapped && ev.capReason) {
          drags.push({
            title: 'Techo de seguridad activado',
            description: `${ev.capReason}. Postulación bloqueada para proteger tus Connects mensuales.`,
          });
        }
      }

      // 6. Enlace al Documento de Propuesta
      const proposalDocLink = job.proposal?.googleDocUrl 
        || (job.proposal?.publicWalkthroughSlug ? `http://localhost:7001/walkthrough/${job.proposal.publicWalkthroughSlug}` : '');

      return {
        fitScore: ev?.overallScore ?? 0,
        fitLabel,
        jobTitle: job.title,
        jobDescription: job.description,
        budget: budgetStr,
        clientCountry: job.clientCountry || 'Unknown',
        clientRating: Number(job.clientRating || 0),
        clientTotalSpent: Number(job.clientTotalSpend || 0),
        verifiedPayment: job.isPaymentVerified ? 'Yes' : 'No',
        proposalsAlreadyIn: job.proposalsCountKnown ? job.proposalsCount : null,
        postedAt: job.postedAt ? job.postedAt.toISOString() : null,
        contactNameFound: job.proposal?.contactName || 'Hiring Team',
        coverLetter: job.proposal?.coverLetter35Words || '',
        proposalDocLink,
        applyLink: job.jobUrl,
        status: statusStr,
        dateScraped: job.createdAt.toISOString().split('T')[0],
        scoreNotes,
        laneCategory: ev?.strategicLane || 'DISQUALIFIED_NOISE',
        normalizedRole: ev?.normalizedRole || '',
        suggestedProofStory: ev?.suggestedProofStory || '',
        mermaidCode: job.proposal?.mermaidDiagramCode || 'flowchart TD\n  A[Auditoría de Requerimientos] --> B[Figma Tokens & Sistema de Diseño]\n  B --> C[Librería de Componentes Autolayout & Variantes]\n  C --> D[Zero-Friction Developer Handoff]',
        technicalProposal: job.proposal?.technicalProposalBody || '',
        id: job.id,
        // Scorecard Desglosado & Decisional
        skillScore: ev?.skillScore ?? 0,
        aiFeasibilityScore: ev?.aiFeasibilityScore ?? 0,
        clientQualityScore: ev?.clientQualityScore ?? 0,
        clientHireRate: clientTrust?.clientHireRate ?? null,
        clientFeedbackCount: clientTrust?.clientFeedbackCount ?? null,
        clientOpenJobsCount: clientTrust?.clientOpenJobsCount ?? null,
        clientActiveContractsCount: clientTrust?.clientActiveContractsCount ?? null,
        clientTotalHiresCount: clientTrust?.clientTotalHiresCount ?? null,
        paymentVerificationKnown: job.paymentVerificationKnown ?? clientTrust?.paymentVerificationKnown ?? false,
        recencyScore: ev?.recencyScore ?? 0,
        isCapped: ev?.isCapped ?? false,
        capReason: ev?.capReason ?? null,
        drivers,
        drags,
        platform: resolveJobPlatform(job),
        isPriority: Boolean((job.rawApifyPayload as any)?._isPriority),
        companyName: (job.rawApifyPayload as any)?.companyName || null,
        directApplyUrl: (job.rawApifyPayload as any)?.applyUrl || job.jobUrl,
      };
    });

    const nowMs = Date.now();
    const isActiveListing = (item: any) => {
      const inactiveStatus = item.status === 'Skipped' || item.status === 'Applied';
      const ageMs = item.postedAt ? (nowMs - new Date(item.postedAt).getTime()) : 0;
      return !inactiveStatus && ageMs <= 7 * 24 * 3600 * 1000;
    };
    let result = mapped.sort((a, b) => {
      const priorityDiff = Number(Boolean(b.isPriority)) - Number(Boolean(a.isPriority));
      if (priorityDiff !== 0) return priorityDiff;
      const activeDiff = Number(isActiveListing(b)) - Number(isActiveListing(a));
      if (activeDiff !== 0) return activeDiff;
      return (b.fitScore || 0) - (a.fitScore || 0);
    });
    if (platformQuery && platformQuery !== 'ALL') {
      result = result.filter((j) => j.platform === platformQuery);
    }
    return result;
  }

  /**
   * GET /api/scraping/report/csv
   * Descarga el reporte diario en formato CSV compatible con Excel / Google Sheets
   */
  @Get('report/csv')
  async exportCsv(
    @Query('personaName') personaNameQuery?: string,
    @Query('platform') platformQuery?: string,
  ) {
    const report = await this.getDailyReport(personaNameQuery, platformQuery);
    if (report.length === 0) return 'No data available';

    const headers = [
      'Fit Score', 'Fit Label', 'Job Title', 'Budget', 'Client Country', 
      'Client Rating', 'Client Total Spent', 'Verified Payment', 'Proposals Already In', 
      'Contact Name Found', 'Cover Letter', 'Proposal Doc Link', 'Apply Link', 
      'Status', 'Date Scraped', 'Score Notes', 'Lane / Category'
    ];

    const escapeCsv = (str: any) => {
      const val = String(str ?? '').replace(/"/g, '""');
      return `"${val}"`;
    };

    const rows = report.map(r => [
      r.fitScore,
      escapeCsv(r.fitLabel),
      escapeCsv(r.jobTitle),
      escapeCsv(r.budget),
      escapeCsv(r.clientCountry),
      r.clientRating,
      r.clientTotalSpent,
      escapeCsv(r.verifiedPayment),
      r.proposalsAlreadyIn,
      escapeCsv(r.contactNameFound),
      escapeCsv(r.coverLetter),
      escapeCsv(r.proposalDocLink),
      escapeCsv(r.applyLink),
      escapeCsv(r.status),
      escapeCsv(r.dateScraped),
      escapeCsv(r.scoreNotes),
      escapeCsv(r.laneCategory),
    ].join(','));

    return [headers.join(','), ...rows].join('\n');
  }

  /**
   * GET /api/scraping/export/excel
   * Descarga el reporte completo en libro de Excel (.xlsx) con 3 hojas:
   * 1. Pipeline: Todas las vacantes evaluadas con su score y enlaces
   * 2. Today: Vacantes scrapeadas hoy (últimas 24h)
   * 3. Leaderboard: Matriz cuantitativa de Market Radar con 29 columnas
   */
  @Get('export/excel')
  async exportExcel(
    @Query('personaName') personaNameQuery: string | undefined,
    @Query('platform') platformQuery: string | undefined,
    @Res() res: Response,
  ) {
    const tenantId = this.tenantContext.getTenantId();
    const activeProfile = await this.resolveActiveProfile(personaNameQuery);
    const personaName = activeProfile?.personaName || personaNameQuery || 'Armando Russi';

    const [jobs, radarMatrix] = await Promise.all([
      this.getDailyReport(personaNameQuery, platformQuery),
      this.marketRadarMatrix.calculateMatrix(tenantId),
    ]);

    const buffer = await this.excelExportService.generateReportWorkbook(
      jobs as any,
      radarMatrix,
      personaName,
    );

    const safeFilename = `Proposal_Autopilot_Report_${personaName.replace(/[^a-zA-Z0-9_-]/g, '_')}_${new Date().toISOString().split('T')[0]}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.setHeader('Content-Length', buffer.length);
    res.end(buffer);
  }

  /**
   * POST /api/scraping/reprocess
   * Re-procesa todas las vacantes existentes en la base de datos a costo $0 USD,
   * extrayendo sus descripciones reales y métricas completas desde el JSON guardado.
   */
  @Post('reprocess')
  async reprocessExistingJobs(
    @Query('personaName') personaNameQuery?: string,
    @Query('platform') platformQuery?: string,
  ) {
    const tenantId = this.tenantContext.getTenantId();
    let existingJobs = await this.prisma.jobPost.findMany({
      where: {
        tenantId,
        rawApifyPayload: { not: null as any },
      },
    });

    if (platformQuery && platformQuery !== 'ALL') {
      existingJobs = existingJobs.filter(job => resolveJobPlatform(job) === platformQuery);
    }

    this.logger.log(`Iniciando re-procesamiento en frío para ${existingJobs.length} empleos de tenant ${tenantId}`);

    const scrapeConfig = await this.prisma.scrapeConfig.findFirst({ where: { tenantId } });
    const activeProfile = await this.resolveActiveProfile(personaNameQuery);
    const taxonomyRules = await this.marketTaxonomyAssignments.loadActiveRules();
    const taxonomyVersion = Math.max(1, ...taxonomyRules.map((rule) => rule.taxonomyVersion || 1));
    const reprocessBatchId = `reprocess-${randomUUID()}`;
    const primaryAssignments = await this.prisma.jobCategoryAssignment.findMany({
      where: {
        tenantId,
        jobPostId: { in: existingJobs.map((job) => job.id) },
        isPrimary: true,
      },
      select: { jobPostId: true, classifierVersion: true },
    });
    const primaryAssignmentByJobId = new Map(
      primaryAssignments.map((assignment) => [assignment.jobPostId, assignment]),
    );

    this.progressService.emitProgress({
      batchId: reprocessBatchId,
      tenantId,
      step: 'SCORING',
      message: `Reprocesando ${existingJobs.length} empleos y preparando la clasificación de taxonomía...`,
      percentage: 40,
      totalJobs: existingJobs.length,
    });

    let updatedCount = 0;
    let classificationQueued = 0;
    const chunkSize = 25;
    for (let i = 0; i < existingJobs.length; i += chunkSize) {
      const chunk = existingJobs.slice(i, i + chunkSize);
      await Promise.all(chunk.map(async (job) => {
        if (!job.rawApifyPayload) return;

        const rawPayload = job.rawApifyPayload as Record<string, any>;
        const normalized = resolveJobPlatform(job) === 'LINKEDIN'
          ? this.linkedInAdapter.normalizeRaw(rawPayload)
          : this.apifyAdapter.normalizeRaw(rawPayload);

        if (
          needsTaxonomyReprocessing(primaryAssignmentByJobId.get(job.id))
          || job.taxonomyClassificationState === 'PENDING'
          || job.taxonomyClassificationState === 'FAILED'
        ) {
          await this.taxonomyClassificationWork.queueForJob({
            tenantId,
            jobPostId: job.id,
            taxonomyVersion,
            batchId: reprocessBatchId,
            input: {
              title: normalized.title,
              description: normalized.description,
              skills: normalized.skills || [],
            },
            force: true,
          });
          this.taxonomyClassificationEvents.enqueue({
            batchId: reprocessBatchId,
            tenantId,
            jobPostId: job.id,
            totalJobs: existingJobs.length,
          });
          classificationQueued++;
        }

        const hasParsedBudget = normalized.hourlyMin != null || normalized.hourlyMax != null || normalized.budgetFixed != null;
        if (hasParsedBudget && typeof (this.prisma.jobPost as any)?.update === 'function') {
          const budgetChanged =
            job.budgetType !== normalized.budgetType ||
            Number(job.hourlyMin ?? -1) !== Number(normalized.hourlyMin ?? -1) ||
            Number(job.hourlyMax ?? -1) !== Number(normalized.hourlyMax ?? -1) ||
            Number(job.budgetFixed ?? -1) !== Number(normalized.budgetFixed ?? -1);
          if (budgetChanged) {
            await this.prisma.jobPost.update({
              where: { id: job.id },
              data: {
                budgetType: normalized.budgetType,
                budgetFixed: normalized.budgetFixed,
                hourlyMin: normalized.hourlyMin,
                hourlyMax: normalized.hourlyMax,
              },
            });
          }
        }

        // Re-calcular Fit con datos reales y preferencias geográficas
        const evaluation = this.fitCalculator.calculate(
          buildFitCalculationInput({
            job: hasParsedBudget
              ? {
                  ...job,
                  budgetType: normalized.budgetType,
                  budgetFixed: normalized.budgetFixed,
                  hourlyMin: normalized.hourlyMin,
                  hourlyMax: normalized.hourlyMax,
                }
              : job,
            normalized,
            activeProfile,
            scrapeConfig,
          }),
        );

        if (activeProfile) {
          await this.prisma.fitEvaluation.upsert({
            where: {
              uq_job_post_profile: {
                jobPostId: job.id,
                positioningProfileId: activeProfile.id,
              },
            },
            create: {
              jobPostId: job.id,
              positioningProfileId: activeProfile.id,
              overallScore: evaluation.overallScore,
              fitTier: evaluation.fitTier as FitTier,
              strategicLane: evaluation.strategicLane as StrategicLane,
              normalizedRole: evaluation.normalizedRole,
              skillScore: evaluation.skillScore,
              aiFeasibilityScore: evaluation.aiFeasibilityScore,
              clientQualityScore: evaluation.clientQualityScore,
              recencyScore: evaluation.recencyScore,
              isCapped: evaluation.isCapped,
              capReason: evaluation.capReason,
              summaryRationale: evaluation.summaryRationale,
              detectedGaps: evaluation.detectedGaps,
              suggestedProofStory: evaluation.suggestedProofStory,
            },
            update: {
              overallScore: evaluation.overallScore,
              fitTier: evaluation.fitTier as FitTier,
              strategicLane: evaluation.strategicLane as StrategicLane,
              normalizedRole: evaluation.normalizedRole,
              skillScore: evaluation.skillScore,
              aiFeasibilityScore: evaluation.aiFeasibilityScore,
              clientQualityScore: evaluation.clientQualityScore,
              recencyScore: evaluation.recencyScore,
              isCapped: evaluation.isCapped,
              capReason: evaluation.capReason,
              summaryRationale: evaluation.summaryRationale,
              detectedGaps: evaluation.detectedGaps,
              suggestedProofStory: evaluation.suggestedProofStory,
            },
          });
        }

        updatedCount++;
      }));
    }

    // FASE 2: Intervención IA únicamente en el Top 3 Gold vigente de los empleos re-procesados
    const topCandidates = await this.prisma.jobPost.findMany({
      where: {
        tenantId,
        status: { notIn: [JobStatus.SKIPPED, JobStatus.APPLIED] },
        fitEvaluations: {
          some: {
            positioningProfileId: activeProfile?.id,
            fitTier: { not: 'LOW' },
          },
        },
        ...(activeProfile ? { proposals: { none: { positioningProfileId: activeProfile.id } } } : {}),
      },
      include: {
        fitEvaluations: {
          where: activeProfile ? { positioningProfileId: activeProfile.id } : undefined,
          take: 1,
        },
      },
      orderBy: { postedAt: 'desc' },
      take: 100,
    });

    topCandidates.sort((a, b) => (b.fitEvaluations[0]?.overallScore || 0) - (a.fitEvaluations[0]?.overallScore || 0));
    const finalTop3 = topCandidates.slice(0, 3);

    let top3Generated = 0;
    for (const candidate of finalTop3) {
      const fitEval = candidate.fitEvaluations[0];
      if (!fitEval) continue;
      try {
        const matchingStory = activeProfile?.proofStories?.find(s => s.keyCode === fitEval.suggestedProofStory) || activeProfile?.proofStories?.[0];
        const proposalResult = await this.claudeProposal.generate({
          jobTitle: candidate.title,
          jobDescription: candidate.description,
          clientCountry: candidate.clientCountry || undefined,
          proofStoryKey: matchingStory?.keyCode || fitEval.suggestedProofStory || 'SPOTLIGHT_AI',
          proofStoryCompany: matchingStory?.companyOrProduct,
          proofStoryMetric: matchingStory?.impactMetric,
          offerHeadline: activeProfile?.offerHeadline,
          targetAudience: activeProfile?.targetAudience,
          voiceRules: (activeProfile?.voiceRules as string[]) || undefined,
          normalizedRole: fitEval.normalizedRole,
          platform: resolveJobPlatform(candidate),
          companyName: (candidate.rawApifyPayload as any)?.companyName || undefined,
        });

        if (activeProfile) {
          await this.prisma.proposal.upsert({
            where: {
              uq_proposal_job_profile: {
                jobPostId: candidate.id,
                positioningProfileId: activeProfile.id,
              },
            },
            create: {
              jobPostId: candidate.id,
              positioningProfileId: activeProfile.id,
              contactName: proposalResult.contactName,
              coverLetter35Words: proposalResult.coverLetter35Words,
              technicalProposalBody: proposalResult.technicalProposalBody,
              mermaidDiagramCode: proposalResult.mermaidDiagramCode,
              publicWalkthroughSlug: `p-${candidate.id.substring(0, 8)}-${(activeProfile.personaName || 'lead').toLowerCase().replace(/[^a-z0-9]/g, '').substring(0, 4)}`,
            },
            update: {
              contactName: proposalResult.contactName,
              coverLetter35Words: proposalResult.coverLetter35Words,
              technicalProposalBody: proposalResult.technicalProposalBody,
              mermaidDiagramCode: proposalResult.mermaidDiagramCode,
            },
          });
          top3Generated++;
        }
      } catch (err: any) {
        this.logger.warn(`Error generando propuesta IA en reprocess para ${candidate.id}: ${err.message}`);
      }
    }

    this.progressService.emitProgress({
      batchId: reprocessBatchId,
      tenantId,
      step: 'SCORING',
      message: `Clasificación de taxonomía: ${classificationQueued} empleos requieren backfill; esperando resultados...`,
      percentage: 85,
      totalJobs: existingJobs.length,
      classificationStatus: classificationQueued > 0 ? 'QUEUED' : 'COMPLETED',
      classificationQueued,
      classificationCompleted: 0,
      classificationFailed: 0,
    });

    try {
      await this.taxonomyClassificationEvents.drain(reprocessBatchId);
    } catch (error: any) {
      const classificationFailureEvent = this.progressService.getLatestEvent(reprocessBatchId);
      this.progressService.emitProgress({
        batchId: reprocessBatchId,
        tenantId,
        step: 'ERROR',
        message: `Falló el backfill de clasificación de taxonomía: ${error.message || 'error desconocido'}`,
        percentage: 100,
        totalJobs: existingJobs.length,
        classificationQueued,
        classificationCompleted: classificationFailureEvent?.classificationCompleted,
        classificationFailed: classificationFailureEvent?.classificationFailed ?? classificationQueued,
        error: error.message,
      });
      throw error;
    }

    const classificationEvent = this.progressService.getLatestEvent(reprocessBatchId);
    this.progressService.emitProgress({
      batchId: reprocessBatchId,
      tenantId,
      step: 'SCORING',
      message: `Clasificación de taxonomía completada (${classificationQueued} empleos). Reconstruyendo Market Radar...`,
      percentage: 90,
      totalJobs: existingJobs.length,
      classificationStatus: 'COMPLETED',
      classificationQueued,
      classificationCompleted: classificationQueued,
      classificationFailed: classificationEvent?.classificationFailed ?? 0,
    });

    const snapshotResult = await this.marketRadarOperations.rebuildAfterSuccessfulBatch(tenantId);

    this.progressService.emitProgress({
      batchId: reprocessBatchId,
      tenantId,
      step: 'COMPLETED',
      message: `Reprocesamiento completado: ${updatedCount} empleos, ${classificationQueued} clasificaciones y ${snapshotResult.categories} categorías de Radar actualizadas.`,
      percentage: 100,
      totalJobs: existingJobs.length,
      classificationStatus: 'COMPLETED',
      classificationQueued,
      classificationCompleted: classificationQueued,
      classificationFailed: classificationEvent?.classificationFailed ?? 0,
    });

    return {
      success: true,
      batchId: reprocessBatchId,
      reprocessedCount: updatedCount,
      top3GoldGenerated: top3Generated,
      taxonomyClassificationsQueued: classificationQueued,
      radarSnapshot: snapshotResult,
      message: `Se re-evaluaron ${updatedCount} empleos ($0 tokens) para ${activeProfile?.personaName || 'perfil activo'} y la IA redactó el Top ${top3Generated} Gold.`,
    };
  }

  /**
   * Endpoint de pruebas para reiniciar la base de datos a Estado Cero
   */
  @Post('reset')
  async resetDatabase() {
    await this.prisma.$executeRawUnsafe('TRUNCATE TABLE proposals, fit_evaluations, job_posts, batch_runs CASCADE;');
    this.logger.log('Base de datos reseteada a Estado Cero para pruebas E2E');
    return { success: true, message: 'Base de datos limpia: 0 empleos.' };
  }

  /**
   * Endpoint de pruebas para restaurar el Preset de Demostración de Bo
   */
  @Post('restore-preset')
  async restorePreset() {
    const tenantId = this.tenantContext.getTenantId();
    await this.triggerBatch({ maxResults: 30 });
    return { success: true, message: 'Preset restaurado con éxito.' };
  }

}

