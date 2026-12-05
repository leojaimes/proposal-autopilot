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
  proposalsCount?: number | null;
  totalHired?: number | null;
  positionsToHire?: number | null;
  totalInvitedToInterview?: number | null;
  isPaymentVerified?: boolean;
  isUnavailableListing?: boolean;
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

    // 3. Fricción por Solvencia y Reputación del Cliente
    let clientQualityScore = 70;
    if (input.isPaymentVerified === false) {
      deductions += 20;
      drags.push('Método de pago no verificado (-20 pts)');
      clientQualityScore = 30;
    } else {
      drivers.push('Método de pago verificado');
      clientQualityScore = 85;
    }

    const spend = input.clientTotalSpend ?? 0;
    const rating = input.clientRating ?? 0;

    if (spend >= 10000) {
      drivers.push(`Cliente solvente ($${Math.round(spend).toLocaleString()} gastados)`);
      clientQualityScore = Math.min(100, clientQualityScore + 15);
    } else if (spend === 0) {
      if (input.isPaymentVerified && rating >= 4.5) {
        deductions += 5;
        drags.push('Cliente nuevo con pago verificado (-5 pts)');
      } else {
        deductions += 15;
        drags.push('Cliente sin historial previo de contratación (-15 pts)');
      }
    } else if (spend < 1000) {
      deductions += 5;
      drags.push('Gasto histórico bajo (< $1,000, -5 pts)');
    }

    if (rating > 0 && rating < 4.5) {
      deductions += 10;
      drags.push(`Rating del cliente bajo (${rating.toFixed(1)} estrellas, -10 pts)`);
    }

    if (input.clientHireRate != null) {
      if (input.clientHireRate >= 60) {
        drivers.push(`Tasa de contratación alta (${input.clientHireRate}%)`);
        clientQualityScore = Math.min(100, clientQualityScore + 5);
      } else if (input.clientHireRate < 20 && spend < 1000) {
        deductions += 5;
        drags.push(`Tasa de contratación baja (${input.clientHireRate}%, -5 pts)`);
      }
    }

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
}
