import { Injectable, Logger } from '@nestjs/common';
import { BudgetType } from '@prisma/client';
import { NormalizedJob, JobDataSourcePort } from '../ports/job-data-source.port';
import { ApifyService } from '../apify.service';

@Injectable()
export class ApifyJobAdapter implements JobDataSourcePort {
  readonly providerName = 'APIFY' as const;
  private readonly logger = new Logger(ApifyJobAdapter.name);

  constructor(private readonly apifyService: ApifyService) {}

  async fetchJobs(keywords: string[], maxResults: number = 15): Promise<NormalizedJob[]> {
    const rawItems = await this.apifyService.runUpworkScraper(keywords, maxResults);
    return rawItems.map(item => this.normalizeRaw(item));
  }

  /**
   * Normalizador Defensivo: Extrae los campos reales de Apify sin importar variaciones de esquema.
   */
  normalizeRaw(raw: Record<string, any>): NormalizedJob {
    const externalId = String(raw.upwork_job_id || raw.id || '');
    const jobUrl = raw.link || raw.url || (externalId ? `https://www.upwork.com/jobs/${externalId}` : 'https://www.upwork.com');

    // 1. Descripción Real: Apify entrega 'job_detail'
    const description = (raw.job_detail || raw.description || '').trim();

    // 2. Parseo de Presupuesto
    let budgetType: BudgetType = BudgetType.NOT_SHOWN;
    let budgetFixed: number | null = null;
    let hourlyMin: number | null = null;
    let hourlyMax: number | null = null;

    const bType = String(raw.budget_type || raw.budget?.type || raw.price_type || '').toUpperCase();
    const parseBudgetNumbers = (val: unknown): number[] => {
      if (typeof val === 'number' && Number.isFinite(val)) return [val];
      if (typeof val !== 'string') return [];
      return (val.match(/\d+(?:[.,]\d+)?/g) || [])
        .map((n) => Number(n.replace(/,/g, '')))
        .filter((n) => Number.isFinite(n));
    };
    const stringBudgetNums = typeof raw.budget === 'string' ? parseBudgetNumbers(raw.budget) : [];

    if (bType.includes('FIXED') || typeof raw.budget === 'number' || raw.budget?.amount) {
      budgetType = BudgetType.FIXED;
      budgetFixed = typeof raw.budget === 'number'
        ? raw.budget
        : (raw.budget?.amount ?? raw.price ?? raw.price_max ?? (stringBudgetNums[0] ?? null));
    } else if (
      bType.includes('HOURLY') ||
      raw.budget?.min != null ||
      raw.budget?.max != null ||
      raw.price_min != null ||
      raw.price_max != null ||
      stringBudgetNums.length > 0
    ) {
      budgetType = BudgetType.HOURLY;
      hourlyMin = raw.budget?.min ?? raw.price_min ?? (stringBudgetNums[0] ?? null);
      hourlyMax = raw.budget?.max ?? raw.price_max ?? (stringBudgetNums[1] ?? stringBudgetNums[0] ?? null);
    }

    // 3. Métricas del Comprador (Solvencia y Reputación)
    const buyerStats = raw.buyer?.stats || {};
    const clientRating = Number(buyerStats.score ?? raw.client?.rating ?? raw.buyer_score ?? 0);
    const clientTotalSpend = Number(buyerStats.totalCharges?.amount ?? raw.client?.totalSpent ?? raw.total_spent ?? 0);

    // 4. Ubicación del Cliente Normalizada (Ciudad y País)
    let clientCountry: string | null = raw.buyer?.location?.country || raw.client?.country || raw.client_location || null;
    let clientCity: string | null = raw.buyer?.location?.city || raw.client?.city || raw.buyer_city || null;
    if (raw.nation) {
      // Formato típico en Apify: "India/Hyderabad" -> país "India", ciudad "Hyderabad"
      const parts = String(raw.nation).split('/');
      if (!clientCountry && parts[0]) {
        clientCountry = parts[0].trim();
      }
      if (!clientCity && parts[1]) {
        clientCity = parts[1].trim();
      }
    }
    if (clientCountry) {
      const lower = clientCountry.toLowerCase().trim();
      if (lower === 'us' || lower === 'usa' || lower.includes('united states')) {
        clientCountry = 'United States';
      }
    }
    if (clientCity && clientCountry) {
      if (!clientCity.toLowerCase().includes(clientCountry.toLowerCase())) {
        clientCountry = `${clientCity}, ${clientCountry}`;
      }
    } else if (clientCity && !clientCountry) {
      clientCountry = clientCity;
    }

    // 5. Verificación de Pago y Competencia (Propuestas enviadas)
    const paymentVerificationValue =
      raw.isPaymentMethodVerified ??
      raw.buyer?.isPaymentMethodVerified ??
      raw.isPaymentVerified ??
      raw.buyer_payment_verified;
    const paymentVerificationKnown = paymentVerificationValue != null;
    const isPaymentVerified = Boolean(paymentVerificationValue);

    // Preservar null si Apify no encontró el conteo de aplicantes (no regalar bonos ficticios)
    let proposalsCount: number | null = null;
    if (raw.client_activity?.totalApplicants != null) {
      proposalsCount = Number(raw.client_activity.totalApplicants);
    } else if (raw.proposals?.count != null) {
      proposalsCount = Number(raw.proposals.count);
    } else if (raw.client_total_applicants != null) {
      proposalsCount = Number(raw.client_total_applicants);
    }

    // 6. Hire Rate Histórico y Señales de Confianza del Cliente
    let clientHireRate: number | null = raw.hire_rate != null ? Number(raw.hire_rate) : null;
    if (buyerStats.totalAssignments && buyerStats.totalJobsWithHires) {
      const hires = Number(buyerStats.totalJobsWithHires);
      const total = Number(buyerStats.totalAssignments);
      if (total > 0) {
        clientHireRate = Math.min(100, Math.round((hires / total) * 100));
      }
    }

    const clientFeedbackCount =
      buyerStats.feedbackCount != null ? Number(buyerStats.feedbackCount)
      : raw.clientReviewsAtPosting != null ? Number(raw.clientReviewsAtPosting)
      : null;
    const clientOpenJobsCount =
      raw.buyer?.jobs?.openCount != null ? Number(raw.buyer.jobs.openCount)
      : raw.open_jobs != null ? Number(raw.open_jobs)
      : null;
    const clientActiveContractsCount =
      buyerStats.activeAssignmentsCount != null ? Number(buyerStats.activeAssignmentsCount)
      : null;
    const clientTotalHiresCount =
      buyerStats.totalAssignments != null ? Number(buyerStats.totalAssignments)
      : raw.clientHiresAtPosting != null ? Number(raw.clientHiresAtPosting)
      : null;

    // 7. Habilidades Requeridas
    const skills: string[] = [];
    if (Array.isArray(raw.ontologySkills)) {
      skills.push(...raw.ontologySkills.map((s: any) => s.prefLabel || s.name || String(s)));
    } else if (Array.isArray(raw.skills)) {
      skills.push(...raw.skills.map((s: any) => String(s)));
    }

    // 8. Fecha Real de Publicación (Preservar null si no existe)
    let postedAt: Date | null = null;
    if (raw.publish_time) {
      postedAt = new Date(raw.publish_time);
    } else if (raw.postedDate) {
      postedAt = new Date(raw.postedDate);
    } else if (raw.date_posted) {
      postedAt = new Date(raw.date_posted);
    }

    return {
      externalId,
      title: raw.title || raw.job_title || 'Untitled Upwork Job',
      description,
      jobUrl,
      budgetType,
      budgetFixed,
      hourlyMin,
      hourlyMax,
      clientCountry,
      clientRating,
      clientTotalSpend,
      clientHireRate,
      clientFeedbackCount,
      clientOpenJobsCount,
      clientActiveContractsCount,
      clientTotalHiresCount,
      proposalsCount,
      proposalsCountKnown: proposalsCount != null,
      isPaymentVerified,
      paymentVerificationKnown,
      source: 'UPWORK',
      skills,
      postedAt,
      postedAtKnown: postedAt != null,
      rawPayload: raw,
    };
  }
}
