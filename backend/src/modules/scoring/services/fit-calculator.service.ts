import { Injectable, Logger } from '@nestjs/common';
import { RoleClassifierService } from './role-classifier.service';
import { DeterministicSemanticService, DynamicRoleTaxonomy } from './deterministic-semantic.service';
import { StrategicLane } from '../constants/taxonomy.constants';

export interface FitCalculationInput {
  title: string;
  description: string;
  skills?: string[];
  activeQueries?: string[];
  taxonomy?: DynamicRoleTaxonomy;
  clientCountry?: string;
  clientTotalSpend?: number;
  clientRating?: number;
  clientHireRate?: number | null;
  clientFeedbackCount?: number | null;
  clientOpenJobsCount?: number | null;
  clientActiveContractsCount?: number | null;
  clientTotalHiresCount?: number | null;
  proposalsCount?: number | null;
  totalHired?: number | null;
  positionsToHire?: number | null;
  totalInvitedToInterview?: number | null;
  isPaymentVerified?: boolean;
  paymentVerificationKnown?: boolean;
  source?: 'UPWORK' | 'LINKEDIN';
  isUnavailableListing?: boolean;
  budgetType?: 'FIXED' | 'HOURLY' | 'NOT_SHOWN';
  hourlyMin?: number | null;
  hourlyMax?: number | null;
  budgetFixed?: number | null;
  minHourlyRate?: number | null;
  minBudgetFixed?: number | null;
  postedDate?: Date | string | null;
  excludedCountries?: string[];
  targetCountries?: string[];
  geoFilterMode?: 'WEIGHTED_PREFERENCE' | 'STRICT_EXCLUDE';
  weights?: {
    skill: number;
    ai: number;
    client: number;
    recency: number;
  };
}

export interface FitScoreOutput {
  overallScore: number;
  fitTier: 'HIGH' | 'MEDIUM' | 'LOW';
  strategicLane: StrategicLane;
  normalizedRole: string;
  skillScore: number;
  aiFeasibilityScore: number;
  clientQualityScore: number;
  recencyScore: number;
  isCapped: boolean;
  capReason: string | null;
  eligibilityStatus: 'ELIGIBLE' | 'PENDING' | 'EXCLUDED';
  dataQualityStatus: 'COMPLETE' | 'INCOMPLETE';
  summaryRationale: string;
  detectedGaps: string;
  suggestedProofStory: string | null;
  drivers: string[];
  drags: string[];
}

@Injectable()
export class FitCalculatorService {
  private readonly logger = new Logger(FitCalculatorService.name);

  constructor(
    private readonly roleClassifier: RoleClassifierService,
    private readonly semanticService: DeterministicSemanticService = new DeterministicSemanticService(),
  ) {}

  /**
   * Cálculo Determinista Deductivo (Arranca en el potencial del rol y descuenta por fricciones).
   * Cero suposiciones en código: se guía por activeQueries del Calibrador de la base de datos.
   */
  calculate(input: FitCalculationInput): FitScoreOutput {
    const drivers: string[] = [];
    const drags: string[] = [];

    // 1. Evaluación de Coincidencia contra las Expresiones Activas del Calibrador y la Taxonomía Dinámica
    const match = this.roleClassifier.evaluateMatch(
      input.title,
      input.description,
      input.skills || [],
      input.activeQueries || [],
      input.taxonomy,
    );

    const baseFitScore = match.baseFitScore;
    if (match.matchLevel === 'DIRECT_MATCH') {
      drivers.push(match.reason);
    } else if (match.matchLevel === 'PARTIAL_MATCH') {
      drivers.push(match.reason);
    } else {
      drags.push(match.reason);
    }

    let deductions = 0;

    // 2. Fricción por Competencia (Propuestas Enviadas)
    let aiFeasibilityScore = 80;
    if (input.proposalsCount != null) {
      const count = input.proposalsCount;
      if (count <= 5) {
        drivers.push(`Baja competencia: ${count} propuestas (primeros en aplicar)`);
        aiFeasibilityScore = 100;
      } else if (count <= 15) {
        deductions += 5;
        drags.push(`Competencia moderada: ${count} propuestas (-5 pts)`);
        aiFeasibilityScore = 85;
      } else if (count <= 50) {
        deductions += 15;
        drags.push(`Competencia alta: ${count} propuestas (-15 pts)`);
        aiFeasibilityScore = 55;
      } else {
        deductions += 30;
        drags.push(`Mercado saturado: ${count} propuestas (-30 pts)`);
        aiFeasibilityScore = 20;
      }
    }

    // 3. Fricción por Solvencia y Reputación del Cliente (0-100)
    const clientEval = this.evaluateClientQuality(input);
    const clientQualityScore = clientEval.score;
    deductions += clientEval.deductions;
    drivers.push(...clientEval.drivers);
    drags.push(...clientEval.drags);

    if (input.totalInvitedToInterview != null && input.totalInvitedToInterview >= 5) {
      deductions += 10;
      drags.push(`Cliente ya entrevistando a ${input.totalInvitedToInterview} candidatos (-10 pts)`);
    }

    // 4. Frescura de Publicación y Decaimiento Exponencial Continuo
    let recencyScore = 85;
    let recencyDeduction = 0;
    if (input.postedDate != null) {
      const postedTime = new Date(input.postedDate).getTime();
      const diffHours = Math.max(0, (Date.now() - postedTime) / (1000 * 3600));

      if (diffHours < 3) {
        drivers.push(`Publicación muy reciente (< 3h: ${diffHours.toFixed(1)}h, ventaja primer postor)`);
        recencyScore = 100;
        recencyDeduction = 0;
      } else if (diffHours <= 8) {
        drivers.push(`Publicación fresca (${diffHours.toFixed(1)}h, ventana activa)`);
        recencyScore = 90;
        recencyDeduction = 5;
      } else if (diffHours <= 24) {
        recencyScore = 75;
        recencyDeduction = 15;
        drags.push(`Publicación de hoy (${Math.round(diffHours)}h transcurridas, -15 pts)`);
      } else if (diffHours <= 48) {
        recencyScore = 45;
        recencyDeduction = 30;
        drags.push(`Publicación de ayer (${Math.round(diffHours)}h, ventana tardía, -30 pts)`);
      } else if (diffHours <= 168) {
        recencyScore = 20;
        recencyDeduction = 50;
        drags.push(`Ventana caducada (${Math.round(diffHours / 24)} días, baja probabilidad de apertura, -50 pts)`);
      } else {
        recencyScore = 5;
        recencyDeduction = 70;
        drags.push(`Vacante histórica/expirada (${Math.round(diffHours / 24)} días, postulación inviable, -70 pts)`);
      }
    }
    deductions += recencyDeduction;

    // 4.1 Tarifa / Presupuesto declarado frente al mínimo calibrado del perfil
    const budgetEval = this.evaluateBudgetFit(input);
    deductions += budgetEval.deductions;
    drivers.push(...budgetEval.drivers);
    drags.push(...budgetEval.drags);

    // 5. Cálculo nominal deductivo con ajuste de pesos de perfil. Los pesos por
    // defecto no alteran el comportamiento histórico; los personalizados cambian
    // la prioridad relativa de skill, viabilidad, cliente y recency.
    const defaultComposite = (baseFitScore * 40 + aiFeasibilityScore * 25 + clientQualityScore * 20 + recencyScore * 15) / 100;
    const configuredWeights = input.weights || { skill: 40, ai: 25, client: 20, recency: 15 };
    const totalWeight = configuredWeights.skill + configuredWeights.ai + configuredWeights.client + configuredWeights.recency;
    const weightedComposite = totalWeight > 0
      ? (baseFitScore * configuredWeights.skill + aiFeasibilityScore * configuredWeights.ai + clientQualityScore * configuredWeights.client + recencyScore * configuredWeights.recency) / totalWeight
      : defaultComposite;
    const weightAdjustment = Math.round(weightedComposite - defaultComposite);
    let overallScore = Math.max(15, Math.min(100, baseFitScore - deductions + weightAdjustment));

    // 5.1 Eje Bi-Axial de Afinidad Semántica (Multiplicador de Relevancia de Rol)
    if (input.taxonomy) {
      const affinity = this.semanticService.evaluateAffinity(
        input.title,
        input.description,
        input.skills || [],
        input.taxonomy
      );

      if (affinity.matchedLane === 'EXCLUDED') {
        overallScore = Math.min(15, overallScore);
        drags.push(affinity.reason);
      } else if (affinity.matchedLane === 'CORE') {
        drivers.push(`Afinidad de Rol: CORE (${affinity.affinityScore}%)`);
      } else if (affinity.matchedLane === 'HYBRID') {
        overallScore = Math.max(15, Math.round(overallScore * 0.95));
        drivers.push(`Afinidad de Rol: HYBRID (${affinity.affinityScore}%)`);
      } else if (affinity.matchedLane === 'TANGENTIAL') {
        overallScore = Math.max(15, Math.round(overallScore * 0.85));
        drags.push(`Afinidad de Rol tangencial: TANGENTIAL (${affinity.affinityScore}%)`);
      } else if (match.matchLevel === 'OFF_NICHE') {
        overallScore = Math.max(15, Math.round(overallScore * 0.70));
        drags.push(affinity.reason);
      }
    }

    // 6. Calidad de Datos
    const dataQualityStatus: 'COMPLETE' | 'INCOMPLETE' =
      (input.proposalsCount != null && input.postedDate != null) ? 'COMPLETE' : 'INCOMPLETE';

    if (dataQualityStatus === 'INCOMPLETE' && overallScore > 90) {
      overallScore = 88; // No regalar 100 perfecto si faltan propuestas o fecha
      drags.push('Datos incompletos de Apify: fecha o propuestas no reportadas');
    }

    // 7. Filtro Geográfico y Techos de Seguridad (Caps)
    let eligibilityStatus: 'ELIGIBLE' | 'PENDING' | 'EXCLUDED' = 'ELIGIBLE';
    let isCapped = false;
    let capReason: string | null = null;

    const normalizeGeo = (s: string) =>
      s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

    const excluded = (input.excludedCountries || []).map(normalizeGeo).filter(Boolean);
    const targets = (input.targetCountries || []).map(normalizeGeo).filter(Boolean);
    const countryClean = input.clientCountry ? normalizeGeo(input.clientCountry) : '';

    if (countryClean) {
      if (excluded.some(ex => countryClean.includes(ex) || ex.includes(countryClean))) {
        overallScore = Math.min(15, overallScore);
        eligibilityStatus = 'EXCLUDED';
        isCapped = true;
        capReason = `GEO EXCLUDED: Fuera de países permitidos (${input.clientCountry})`;
        drags.push(capReason);
      } else if (targets.length > 0) {
        const matchesTarget = targets.some(tg => countryClean.includes(tg) || tg.includes(countryClean));
        if (!matchesTarget) {
          if (input.geoFilterMode === 'WEIGHTED_PREFERENCE') {
            // WEIGHTED_PREFERENCE: deducción leve sin destruir la vacante
            overallScore = Math.max(15, overallScore - 10);
            drags.push(`Ubicación secundaria: (${input.clientCountry}) fuera de foco primario (-10 pts)`);
          } else {
            // STRICT_EXCLUDE o por defecto: exclusión y cap a 15
            overallScore = Math.min(15, overallScore);
            eligibilityStatus = 'EXCLUDED';
            isCapped = true;
            capReason = `GEO MISMATCH: Ubicación (${input.clientCountry}) no coincide con los países o ciudades objetivo (${input.targetCountries?.join(', ')})`;
            drags.push(capReason);
          }
        } else {
          drivers.push(`Ubicación Objetivo: Coincide con ${input.clientCountry}`);
        }
      }
    }

    if (match.isIncompatible) {
      overallScore = Math.min(25, overallScore);
      isCapped = true;
      capReason = capReason || 'INCOMPATIBLE: Rol de asistencia o soporte ajeno al perfil';
    } else if (match.isDisqualified) {
      overallScore = Math.min(25, overallScore);
      isCapped = true;
      capReason = capReason || 'DISQUALIFIED: Rol incompatible con el perfil activo';
    } else if (match.matchLevel === 'OFF_NICHE') {
      overallScore = Math.min(35, overallScore);
      isCapped = true;
      capReason = capReason || 'OFF_NICHE: Sin coincidencia con las expresiones activas del motor';
    }

    // 7.1 Techo Estricto por Antigüedad / TTL de la Vacante, No Disponible o Posición Cubierta
    if (input.isUnavailableListing) {
      overallScore = Math.min(20, overallScore);
      isCapped = true;
      capReason = capReason || 'EXPIRED_LISTING: Vacante ya no disponible públicamente en Upwork';
      drags.push(capReason);
    }

    if (
      input.totalHired != null &&
      input.positionsToHire != null &&
      input.positionsToHire > 0 &&
      input.totalHired >= input.positionsToHire
    ) {
      overallScore = Math.min(20, overallScore);
      isCapped = true;
      capReason = capReason || `FILLED_POSITION: Vacante ya cubierta (${input.totalHired}/${input.positionsToHire} contratados)`;
      drags.push(capReason);
    }

    if (input.postedDate != null) {
      const postedTime = new Date(input.postedDate).getTime();
      const diffHours = Math.max(0, (Date.now() - postedTime) / (1000 * 3600));
      if (diffHours > 168) { // Más de 7 días (como las vacantes históricas de 15 días)
        overallScore = Math.min(25, overallScore);
        isCapped = true;
        capReason = capReason || `EXPIRED_LISTING: Vacante histórica publicada hace ${Math.round(diffHours / 24)} días (Connects protegidos)`;
      } else if (diffHours > 48 && (input.proposalsCount ?? 0) > 15) {
        overallScore = Math.min(35, overallScore);
        isCapped = true;
        capReason = capReason || `EXPIRED_WINDOW: Más de 48h con alta competencia (${input.proposalsCount} bids)`;
      }
    }

    if (input.taxonomy) {
      const affinity = this.semanticService.evaluateAffinity(
        input.title,
        input.description,
        input.skills || [],
        input.taxonomy
      );
      if (affinity.matchedLane === 'EXCLUDED') {
        overallScore = Math.min(15, overallScore);
        isCapped = true;
        capReason = capReason || affinity.reason;
      }
    }

    if (budgetEval.capReason) {
      overallScore = Math.min(35, overallScore);
      isCapped = true;
      capReason = capReason || budgetEval.capReason;
    }

    const fitTier: 'HIGH' | 'MEDIUM' | 'LOW' =
      overallScore >= 75 ? 'HIGH' : overallScore >= 45 ? 'MEDIUM' : 'LOW';

    return {
      overallScore,
      fitTier,
      strategicLane: match.lane,
      normalizedRole: match.normalizedRole,
      skillScore: baseFitScore,
      aiFeasibilityScore,
      clientQualityScore,
      recencyScore,
      isCapped,
      capReason,
      eligibilityStatus,
      dataQualityStatus,
      summaryRationale: `Base ${baseFitScore} - Deducciones ${deductions} + Ajuste de pesos ${weightAdjustment} pts (${dataQualityStatus})`,
      detectedGaps: match.isDisqualified ? match.reason : 'Revisar detalles en la descripción del cliente',
      suggestedProofStory: null, // Cero nombres inventados
      drivers,
      drags,
    };
  }

  private evaluateClientQuality(input: FitCalculationInput): {
    score: number;
    deductions: number;
    drivers: string[];
    drags: string[];
  } {
    const drivers: string[] = [];
    const drags: string[] = [];
    let deductions = 0;

    if (input.source === 'LINKEDIN') {
      return { score: 70, deductions: 0, drivers, drags };
    }

    if (input.paymentVerificationKnown === false) {
      drags.push('Datos del cliente ocultos en Upwork (Login required)');
      return { score: 50, deductions: 0, drivers, drags };
    }

    if (input.isPaymentVerified === false) {
      drags.push('Método de pago no verificado (-20 pts)');
      return { score: 10, deductions: 20, drivers, drags };
    }

    const spend = input.clientTotalSpend ?? 0;
    const rating = input.clientRating ?? 0;
    const hires = input.clientTotalHiresCount ?? input.totalHired ?? null;

    // Cliente nuevo ($0 gastados y sin contrataciones previas): cautela (40%), nunca 85%
    if (spend === 0 && (hires == null || hires === 0)) {
      if (rating >= 4.5) {
        deductions += 5;
        drags.push('Pago verificado sin historial previo de contratación (cautela 40%, -5 pts)');
      } else {
        deductions += 15;
        drags.push('Cliente nuevo sin contrataciones previas (cautela 40%, -15 pts)');
      }
      return { score: 40, deductions, drivers, drags };
    }

    // Bloque 1: Prueba de pago + historial de gasto (máx. 50 pts)
    drivers.push('Método de pago verificado');
    let score = 25;
    if (spend >= 100000) {
      score = 50;
      drivers.push(`Cliente solvente ($${Math.round(spend).toLocaleString()} gastados)`);
    } else if (spend >= 10000) {
      score = 45;
      drivers.push(`Cliente solvente ($${Math.round(spend).toLocaleString()} gastados)`);
    } else if (spend >= 1000) {
      score = 35;
    } else {
      deductions += 5;
      drags.push('Gasto histórico bajo (< $1,000, -5 pts)');
    }

    // Bloque 2: Reputación respaldada por volumen (máx. 20 pts)
    const reviews = input.clientFeedbackCount;
    if (rating >= 4.8) {
      const pts = reviews != null && reviews === 0 ? 0 : reviews != null && reviews >= 5 ? 20 : 12;
      score += pts;
      if (pts > 0) {
        drivers.push(
          reviews != null
            ? `Reputación ${rating.toFixed(2)}★ (${reviews} reseñas)`
            : `Reputación ${rating.toFixed(1)}★`,
        );
      }
    } else if (rating >= 4.5) {
      score += 12;
      drivers.push(
        reviews != null
          ? `Reputación ${rating.toFixed(2)}★ (${reviews} reseñas)`
          : `Reputación ${rating.toFixed(1)}★`,
      );
    } else if (rating > 0) {
      const penalty = rating < 4.0 ? 20 : 10;
      deductions += penalty;
      drags.push(`Rating del cliente bajo (${rating.toFixed(1)} estrellas, -${penalty} pts)`);
    }

    // Bloque 3a: Tasa de contratación (máx. 20 pts)
    if (input.clientHireRate != null) {
      if (input.clientHireRate >= 60) {
        score += 20;
        drivers.push(`Tasa de contratación alta (${input.clientHireRate}%)`);
      } else if (input.clientHireRate >= 40) {
        score += 12;
        drivers.push(`Tasa de contratación moderada (${input.clientHireRate}%)`);
      } else if (input.clientHireRate >= 25) {
        score += 5;
      } else {
        score -= 15;
        deductions += 10;
        drags.push(`Tasa de contratación baja (${input.clientHireRate}%, -10 pts)`);
      }
    }

    // Bloque 3b: Vacantes abiertas vs contrataciones / contratos activos (máx. 10 pts)
    const openJobs = input.clientOpenJobsCount;
    const activeContracts = input.clientActiveContractsCount ?? 0;
    const totalHires = hires ?? 0;
    if (openJobs != null) {
      if (openJobs >= 5 && totalHires <= 1 && activeContracts === 0) {
        score -= 15;
        deductions += 10;
        drags.push(`${openJobs} vacantes abiertas con ${totalHires} contrataciones (-10 pts)`);
      } else if ((totalHires >= 3 || activeContracts > 0) && (openJobs <= 3 || openJobs / Math.max(1, totalHires) <= 0.25)) {
        score += 10;
        drivers.push(`${totalHires} contrataciones · ${activeContracts} activos · ${openJobs} abiertas`);
      }
    }

    return {
      score: Math.max(0, Math.min(100, score)),
      deductions,
      drivers,
      drags,
    };
  }

  private evaluateBudgetFit(input: FitCalculationInput): {
    deductions: number;
    capReason: string | null;
    drivers: string[];
    drags: string[];
  } {
    const drivers: string[] = [];
    const drags: string[] = [];
    const minHourly = input.minHourlyRate != null ? Number(input.minHourlyRate) : 0;
    const minFixed = input.minBudgetFixed != null ? Number(input.minBudgetFixed) : 0;

    if (input.budgetType === 'HOURLY' && input.hourlyMax != null && input.hourlyMax > 0 && minHourly > 0) {
      const maxRate = Number(input.hourlyMax);
      if (maxRate < minHourly * 0.5) {
        const reason = `RATE_BELOW_MIN: Tarifa máxima ($${maxRate}/h) muy por debajo de tu mínimo calibrado ($${minHourly}/h)`;
        drags.push(reason);
        return { deductions: 25, capReason: reason, drivers, drags };
      }
      if (maxRate < minHourly) {
        drags.push(`Tarifa máxima ($${maxRate}/h) por debajo de tu mínimo calibrado ($${minHourly}/h, -15 pts)`);
        return { deductions: 15, capReason: null, drivers, drags };
      }
      drivers.push(`Tarifa horaria ($${maxRate}/h) alineada con tu mínimo ($${minHourly}/h)`);
      return { deductions: 0, capReason: null, drivers, drags };
    }

    if (input.budgetType === 'FIXED' && input.budgetFixed != null && input.budgetFixed > 0 && minFixed > 0) {
      const fixed = Number(input.budgetFixed);
      if (fixed < minFixed * 0.5) {
        const reason = `RATE_BELOW_MIN: Presupuesto fijo ($${Math.round(fixed).toLocaleString()}) muy por debajo de tu mínimo calibrado ($${Math.round(minFixed).toLocaleString()})`;
        drags.push(reason);
        return { deductions: 25, capReason: reason, drivers, drags };
      }
      if (fixed < minFixed) {
        drags.push(`Presupuesto fijo ($${Math.round(fixed).toLocaleString()}) inferior a tu mínimo ($${Math.round(minFixed).toLocaleString()}, -15 pts)`);
        return { deductions: 15, capReason: null, drivers, drags };
      }
      drivers.push(`Presupuesto fijo ($${Math.round(fixed).toLocaleString()}) alineado con tu mínimo`);
    }

    return { deductions: 0, capReason: null, drivers, drags };
  }
}
