import test, { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { RoleClassifierService } from './role-classifier.service';
import { FitCalculatorService, FitCalculationInput } from './fit-calculator.service';
import { StrategicLane } from '../constants/taxonomy.constants';

describe('Adversarial & Edge-Case Scoring Engine Suite - Deductive Model', () => {
  const roleClassifier = new RoleClassifierService();
  const fitCalculator = new FitCalculatorService(roleClassifier);

  // Queries activas de calibración del usuario (las 10 de la pantalla del Calibrador)
  const userActiveQueries = [
    'UX research',
    'design system',
    'Figma design system',
    'AI product design',
    'usability testing',
    'AI prototyping',
    'vibe coding',
    'agentic workflow design',
  ];

  // ADV-1: El Asistente de Búsqueda de Empleo (El caso real detectado hoy)
  it('ADV-1: Debe penalizar severamente "Job Application Assistant" como rol incompatible (<= 25 pts)', () => {
    const input: FitCalculationInput = {
      title: 'Job Application Assistant for Technical Product Manager (TPM)',
      description: 'Looking for a detail-oriented Job Application Assistant (Reverse Recruiter) to apply to tech roles on my behalf.',
      activeQueries: userActiveQueries,
      clientCountry: 'United States',
      clientTotalSpend: 25000,
      clientRating: 4.95,
      proposalsCount: 4,
      isPaymentVerified: true,
      postedDate: new Date(),
    };

    const result = fitCalculator.calculate(input);
    assert.equal(result.fitTier, 'LOW', 'Debe ser calificado como LOW FIT');
    assert.ok(result.overallScore <= 25, `El score debe ser <= 25, obtenido: ${result.overallScore}`);
    assert.equal(result.isCapped, true, 'Debe activar techo de seguridad');
    assert.equal(result.suggestedProofStory, null, 'No debe inventar ni forzar historias como PEPPER_AI');
  });

  // ADV-2: El Troyano de Bienes Raíces (Falso positivo anterior)
  it('ADV-2: Debe descalificar "Real Estate Acquisition Manager" sin coincidencias de queries (<= 35 pts)', () => {
    const input: FitCalculationInput = {
      title: 'Real Estate Acquisition Manager - High Paid Commission & Hourly Rate',
      description: 'We are seeking an experienced real estate agent and acquisition manager to close property deals.',
      activeQueries: userActiveQueries,
      clientCountry: 'United States',
      clientTotalSpend: 45000,
      clientRating: 4.98,
      proposalsCount: 2,
      isPaymentVerified: true,
      postedDate: new Date(),
    };

    const result = fitCalculator.calculate(input);
    assert.ok(result.overallScore <= 35, `El score debe ser <= 35, obtenido: ${result.overallScore}`);
    assert.equal(result.fitTier, 'LOW');
  });

  // ADV-3: Coincidencia Flexible de Expresiones (Variación de orden de palabras)
  it('ADV-3: Debe hacer match con "Product Designer (AI & Systems)" variando el orden de "AI product design" (>= 85 pts)', () => {
    const input: FitCalculationInput = {
      title: 'Senior Product Designer (AI & Complex Systems)',
      description: 'Seeking a senior product designer to lead our generative AI interfaces and design system workflows in Figma.',
      activeQueries: userActiveQueries,
      clientCountry: 'United States',
      clientTotalSpend: 35000,
      clientRating: 5.0,
      proposalsCount: 3,
      isPaymentVerified: true,
      postedDate: new Date(),
    };

    const result = fitCalculator.calculate(input);
    assert.equal(result.fitTier, 'HIGH', 'Debe ser HIGH FIT');
    assert.ok(result.overallScore >= 85, `El score debe ser >= 85, obtenido: ${result.overallScore}`);
    assert.equal(result.isCapped, false, 'No debe estar topado');
  });

  // ADV-4: El Millonario Irrelevante (QuickBooks Bookkeeping con $500k de gasto)
  it('ADV-4: Un cliente con $500k de gasto no debe inflar una tarea contable fuera de nicho (<= 40 pts)', () => {
    const input: FitCalculationInput = {
      title: 'QuickBooks Construction Bookkeeping & Tax Prep Cleanup',
      description: 'Need certified CPA / bookkeeper to reconcile 2025 construction expenses in QuickBooks.',
      activeQueries: userActiveQueries,
      clientTotalSpend: 500000, // Medio millón de dólares
      clientRating: 5.0,
      clientCountry: 'United States',
      proposalsCount: 3,
      isPaymentVerified: true,
      postedDate: new Date(),
    };

    const result = fitCalculator.calculate(input);
    assert.ok(result.overallScore <= 40, `El score no debe superar 40 a pesar del gasto, obtenido: ${result.overallScore}`);
    assert.equal(result.fitTier, 'LOW');
  });

  // ADV-5: Datos Faltantes de Apify (Renormalización Dinámica)
  it('ADV-5: No debe regalar bonos ficticios cuando faltan propuestas y fecha de publicación', () => {
    const input: FitCalculationInput = {
      title: 'Senior Figma Design System Lead',
      description: 'Looking for an expert to architect our multi-brand tokenized Figma design system.',
      activeQueries: userActiveQueries,
      proposalsCount: null, // Desconocido
      postedDate: null,     // Desconocido
      clientCountry: 'United States',
      clientTotalSpend: 15000,
      clientRating: 4.9,
      isPaymentVerified: true,
    };

    const result = fitCalculator.calculate(input);
    assert.equal(result.dataQualityStatus, 'INCOMPLETE', 'Debe marcar dataQualityStatus como INCOMPLETE');
    // Sin fecha ni propuestas no puede llegar al 100 perfecto
    assert.ok(result.overallScore < 95, `No debe alcanzar 100 sin datos completos, obtenido: ${result.overallScore}`);
    assert.ok(result.overallScore >= 70, `Aun así debe reconocer el match alto de la query, obtenido: ${result.overallScore}`);
  });

  it('caps filled positions (totalHired >= positionsToHire) and penalizes high interviewing count', () => {
    const filled = fitCalculator.calculate({
      title: 'Senior AI Product Designer',
      description: 'Design system and agentic workflow design in Figma.',
      activeQueries: userActiveQueries,
      clientCountry: 'United States',
      clientTotalSpend: 50000,
      clientRating: 4.9,
      proposalsCount: 3,
      totalHired: 1,
      positionsToHire: 1,
      isPaymentVerified: true,
      postedDate: new Date(),
    });
    assert.ok(filled.overallScore <= 20);
    assert.equal(filled.isCapped, true);
    assert.match(filled.capReason || '', /FILLED_POSITION/);

    const interviewing = fitCalculator.calculate({
      title: 'Senior AI Product Designer',
      description: 'Design system and agentic workflow design in Figma.',
      activeQueries: userActiveQueries,
      clientCountry: 'United States',
      clientTotalSpend: 50000,
      clientRating: 4.9,
      clientHireRate: 80,
      proposalsCount: 4,
      totalInvitedToInterview: 6,
      isPaymentVerified: true,
      postedDate: new Date(),
    });
    assert.ok(interviewing.drags.some((d) => d.includes('entrevistando a 6')));
    assert.ok(interviewing.drivers.some((d) => d.includes('80%')));
  });

  // ADV-6: Penalización por Saturación de Mercado (> 50 propuestas)
  it('ADV-6: Una vacante con > 50 propuestas debe sufrir una penalización severa de competencia', () => {
    const inputHot: FitCalculationInput = {
      title: 'AI Product Design Lead',
      description: 'Build agentic AI workflows in Figma.',
      activeQueries: userActiveQueries,
      proposalsCount: 3,
      postedDate: new Date(),
      clientTotalSpend: 20000,
      clientRating: 5.0,
      isPaymentVerified: true,
    };

    const inputSaturated: FitCalculationInput = {
      ...inputHot,
      proposalsCount: 55, // Saturado
    };

    const scoreHot = fitCalculator.calculate(inputHot).overallScore;
    const scoreSaturated = fitCalculator.calculate(inputSaturated).overallScore;

    assert.ok(scoreHot - scoreSaturated >= 20, `La vacante saturada debe perder al menos 20 puntos por competencia. Hot: ${scoreHot}, Saturated: ${scoreSaturated}`);
  });

  // ADV-7: Cero Penalización al Fit por Fecha (La fecha es puramente recencyScore para desempate)
  it('ADV-7: Una vacante antigua con match perfecto conserva su afinidad (overallScore) pero refleja menor recencyScore', () => {
    const now = new Date();
    const fiveDaysAgo = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000);
    const oneHourAgo = new Date(now.getTime() - 1 * 60 * 60 * 1000);

    const inputFresh: FitCalculationInput = {
      title: 'UX Research and Usability Testing Specialist',
      description: 'Conduct user research and usability testing interviews.',
      activeQueries: userActiveQueries,
      postedDate: oneHourAgo,
      proposalsCount: 5,
      clientTotalSpend: 10000,
      clientRating: 5.0,
      isPaymentVerified: true,
    };

    const inputOld: FitCalculationInput = {
      ...inputFresh,
      postedDate: fiveDaysAgo,
    };

    const freshResult = fitCalculator.calculate(inputFresh);
    const oldResult = fitCalculator.calculate(inputOld);

    // La vacante fresca debe tener 100 en overallScore
    assert.strictEqual(freshResult.overallScore, 100);
    // La vacante de hace 5 días debe sufrir penalización severa por recencia (< 60 pts)
    assert.ok(oldResult.overallScore < 60, `La vacante de 5 días debe tener deducción severa por decaimiento, obtenido: ${oldResult.overallScore}`);
    assert.ok(freshResult.overallScore > oldResult.overallScore);
    assert.ok(freshResult.recencyScore > oldResult.recencyScore, `La fresca (${freshResult.recencyScore}) debe tener mayor recencyScore que la antigua (${oldResult.recencyScore})`);
  });

  // ADV-8: Cliente Nuevo ($0 gastado) con Pago Verificado (No debe ser aplastado injustamente)
  it('ADV-8: Un cliente nuevo ($0 gastado) pero verificado y con rol afín debe mantenerse en MEDIUM o HIGH razonable', () => {
    const input: FitCalculationInput = {
      title: 'Agentic Workflow Design for SaaS Platform',
      description: 'Design autonomous AI agent workflows for our new SaaS platform.',
      activeQueries: userActiveQueries,
      clientTotalSpend: 0, // Cliente nuevo
      clientRating: 0,
      isPaymentVerified: true, // Pero con tarjeta verificada
      proposalsCount: 4,
      postedDate: new Date(),
    };

    const result = fitCalculator.calculate(input);
    assert.ok(result.overallScore >= 65, `Cliente nuevo verificado debe mantenerse >= 65, obtenido: ${result.overallScore}`);
  });

  // ADV-9: Vacante en Industria Tradicional pero con Software/Diseño Real
  it('ADV-9: "Build a Real Estate CRM & Design System" no debe ser confundido con agente de bienes raíces', () => {
    const input: FitCalculationInput = {
      title: 'Build a Real Estate CRM and Figma Design System',
      description: 'We are a property agency hiring a designer to build our custom CRM portal and Figma design system.',
      activeQueries: userActiveQueries,
      clientCountry: 'United States',
      clientTotalSpend: 30000,
      clientRating: 4.9,
      proposalsCount: 5,
      isPaymentVerified: true,
      postedDate: new Date(),
    };

    const result = fitCalculator.calculate(input);
    assert.equal(result.fitTier, 'HIGH', 'Debe ser HIGH FIT por coincidencia de design system');
    assert.ok(result.overallScore >= 80, `Score debe ser >= 80, obtenido: ${result.overallScore}`);
  });

  // ADV-10: Exclusión Geográfica
  it('ADV-10: Un país en la lista de exclusión debe ser topado a <= 15', () => {
    const input: FitCalculationInput = {
      title: 'Senior AI Product Designer',
      description: 'Design generative AI interfaces.',
      activeQueries: userActiveQueries,
      clientCountry: 'Russia',
      excludedCountries: ['Russia', 'Belarus'],
      clientTotalSpend: 50000,
      clientRating: 5.0,
      proposalsCount: 2,
      isPaymentVerified: true,
      postedDate: new Date(),
    };

    const result = fitCalculator.calculate(input);
    assert.equal(result.eligibilityStatus, 'EXCLUDED');
    assert.ok(result.overallScore <= 15, `Score de país excluido debe ser <= 15, obtenido: ${result.overallScore}`);
  });

  // ADV-11: La Vacante Dorada (Golden Lead) alcanza 100 Puntos
  it('ADV-11: Una vacante con match perfecto, cliente solvente, recién publicada y pocas propuestas debe alcanzar 100', () => {
    const input: FitCalculationInput = {
      title: 'Senior AI Product Design & Agentic Workflow Design Lead',
      description: 'Lead AI product design, Figma design system and agentic workflows for our Series A startup.',
      activeQueries: userActiveQueries,
      clientCountry: 'United States',
      clientTotalSpend: 85000,
      clientRating: 5.0,
      proposalsCount: 2,
      isPaymentVerified: true,
      postedDate: new Date(), // Menos de 1 hora
    };

    const result = fitCalculator.calculate(input);
    assert.equal(result.fitTier, 'HIGH');
    assert.equal(result.overallScore, 100, `El Golden Lead debe alcanzar 100 perfecto, obtenido: ${result.overallScore}`);
    assert.equal(result.isCapped, false);
  });

  // ADV-12: El Desarrollador Full Stack con mención a Agentic Workflows (El caso reportado por Leonardo)
  it('ADV-12: Debe descalificar "Full Stack Developer: Agentic Workflows, APIs, React" por ser rol de ingeniería de software (<= 25 pts)', () => {
    const input: FitCalculationInput = {
      title: 'Full Stack Developer: Agentic Workflows, APIs, React',
      description: 'Senior Full Stack Developer / Technical Lead / Scrum Master. Looking for a developer with experience in databases, APIs, React, and agentic workflows.',
      activeQueries: userActiveQueries,
      clientCountry: 'United States',
      clientTotalSpend: 77813,
      clientRating: 4.9,
      proposalsCount: 0,
      isPaymentVerified: true,
      postedDate: new Date(),
    };

    const result = fitCalculator.calculate(input);
    assert.equal(result.fitTier, 'LOW', 'Debe ser categorizado como LOW FIT');
    assert.ok(result.overallScore <= 25, `El score debe ser <= 25, obtenido: ${result.overallScore}`);
    assert.equal(result.isCapped, true, 'Debe activar techo de seguridad');
    assert.equal(result.strategicLane, StrategicLane.DISQUALIFIED_NOISE);
  });

  it('aplica los pesos configurados del perfil al ranking', () => {
    const input: FitCalculationInput = {
      title: 'Product Designer for AI workflow',
      description: 'Need a Figma design system and AI product design support.',
      skills: ['Figma', 'Design Systems', 'AI'],
      activeQueries: userActiveQueries,
      proposalsCount: 55,
      isPaymentVerified: true,
      clientTotalSpend: 25000,
      clientRating: 5,
      postedDate: new Date(),
    };

    const defaultRanking = fitCalculator.calculate(input);
    const competitionPrioritized = fitCalculator.calculate({
      ...input,
      weights: { skill: 10, ai: 70, client: 10, recency: 10 },
    });

    assert.ok(
      competitionPrioritized.overallScore < defaultRanking.overallScore,
      'Dar mayor peso a viabilidad/competencia debe bajar una vacante saturada',
    );
  });

  // ADV-13: Ubicaciones Objetivo (targetCountries/targetLocations)
  it('ADV-13: Un empleo fuera de las ubicaciones objetivo (targetCountries) debe ser topado a <= 15 y marcado como EXCLUDED', () => {
    const input: FitCalculationInput = {
      title: 'Senior AI Product Designer',
      description: 'Design generative AI interfaces.',
      activeQueries: userActiveQueries,
      clientCountry: 'United States',
      targetCountries: ['Colombia', 'Mexico'],
      clientTotalSpend: 50000,
      clientRating: 5.0,
      proposalsCount: 2,
      isPaymentVerified: true,
      postedDate: new Date(),
    };

    const result = fitCalculator.calculate(input);
    assert.equal(result.eligibilityStatus, 'EXCLUDED');
    assert.ok(result.overallScore <= 15, `Score de país no objetivo debe ser <= 15, obtenido: ${result.overallScore}`);
    assert.equal(result.isCapped, true);
    assert.ok(result.capReason?.includes('GEO MISMATCH'), `capReason debe indicar GEO MISMATCH, obtenido: ${result.capReason}`);
  });

  // ADV-14: Coincidencia por Ciudad y País (ej. Bogotá, Colombia)
  it('ADV-14: Debe hacer match geográfico válido si la vacante coincide por país o por ciudad específica (ej. "Bogotá, Colombia" con target "Bogota" o "Colombia")', () => {
    const inputCity: FitCalculationInput = {
      title: 'Senior AI Product Design & Agentic Workflow Design Lead',
      description: 'Lead AI product design, Figma design system and agentic workflows for our Series A startup.',
      activeQueries: userActiveQueries,
      clientCountry: 'Bogotá, Colombia',
      targetCountries: ['Bogota', 'Mexico'],
      clientTotalSpend: 85000,
      clientRating: 5.0,
      proposalsCount: 2,
      isPaymentVerified: true,
      postedDate: new Date(),
    };

    const resultCity = fitCalculator.calculate(inputCity);
    assert.equal(resultCity.eligibilityStatus, 'ELIGIBLE');
    assert.equal(resultCity.isCapped, false);
    assert.ok(resultCity.overallScore >= 90, `Score con ciudad objetivo debe ser alto, obtenido: ${resultCity.overallScore}`);
  });

  it('caps overallScore with EXPIRED_LISTING when isUnavailableListing is true', () => {
    const result = fitCalculator.calculate({
      title: 'Senior AI Product Design & Agentic Workflow Design Lead',
      description: 'Lead AI product design, Figma design system and agentic workflows for our Series A startup.',
      activeQueries: userActiveQueries,
      clientCountry: 'United States',
      clientTotalSpend: 85000,
      clientRating: 5.0,
      proposalsCount: 4,
      isPaymentVerified: true,
      postedDate: new Date(),
      isUnavailableListing: true,
    });

    assert.equal(result.isCapped, true);
    assert.equal(result.fitTier, 'LOW');
    assert.ok(result.overallScore <= 20, `Score esperado <= 20, obtenido: ${result.overallScore}`);
    assert.ok(result.capReason?.includes('EXPIRED_LISTING'));
  });

  it('scores unverified client at 10%, verified new client ($0 / 0 hires) at 40%, and Login required at 50%', () => {
    const base = {
      title: 'Agentic Workflow Design for SaaS Platform',
      description: 'Design autonomous AI agent workflows.',
      activeQueries: userActiveQueries,
      proposalsCount: 4,
      postedDate: new Date(),
    };

    const unverified = fitCalculator.calculate({
      ...base,
      clientTotalSpend: 0,
      isPaymentVerified: false,
      paymentVerificationKnown: true,
    });
    assert.equal(unverified.clientQualityScore, 10);

    const newVerified = fitCalculator.calculate({
      ...base,
      clientTotalSpend: 0,
      clientTotalHiresCount: 0,
      isPaymentVerified: true,
      paymentVerificationKnown: true,
    });
    assert.equal(newVerified.clientQualityScore, 40);
    assert.ok(newVerified.drags.some(d => d.includes('40%') || d.includes('sin historial')));

    const loginRequired = fitCalculator.calculate({
      ...base,
      clientTotalSpend: 0,
      isPaymentVerified: false,
      paymentVerificationKnown: false,
    });
    assert.equal(loginRequired.clientQualityScore, 50);
    assert.ok(loginRequired.drags.some(d => d.includes('Login required')));
  });

  it('scores proven high-trust client ($100k+, 4.99★ with 56 reviews, 67% hireRate, 5 open vs 129 hires / 33 active) at 100% with explicit drivers', () => {
    const result = fitCalculator.calculate({
      title: 'AI Product Design for SaaS Platform',
      description: 'AI product design and Figma design system.',
      activeQueries: userActiveQueries,
      clientCountry: 'United States',
      clientTotalSpend: 211236.47,
      clientRating: 4.99,
      clientFeedbackCount: 56,
      clientHireRate: 67,
      clientOpenJobsCount: 5,
      clientActiveContractsCount: 33,
      clientTotalHiresCount: 129,
      isPaymentVerified: true,
      paymentVerificationKnown: true,
      proposalsCount: 4,
      postedDate: new Date(),
    });

    assert.equal(result.clientQualityScore, 100);
    assert.ok(result.drivers.some(d => d.includes('56 reseñas')));
    assert.ok(result.drivers.some(d => d.includes('67%')));
    assert.ok(result.drivers.some(d => d.includes('129') && d.includes('33')));
  });

  it('penalizes window-shopper client (<25% hireRate or >=5 open jobs with <=1 hire) regardless of prior spend', () => {
    const result = fitCalculator.calculate({
      title: 'AI Product Design for SaaS Platform',
      description: 'AI product design and Figma design system.',
      activeQueries: userActiveQueries,
      clientCountry: 'United States',
      clientTotalSpend: 50000,
      clientRating: 4.6,
      clientFeedbackCount: 6,
      clientHireRate: 15,
      clientOpenJobsCount: 8,
      clientActiveContractsCount: 0,
      clientTotalHiresCount: 1,
      isPaymentVerified: true,
      paymentVerificationKnown: true,
      proposalsCount: 4,
      postedDate: new Date(),
    });

    assert.ok(result.clientQualityScore <= 35, `Expected <= 35 for window-shopper, got ${result.clientQualityScore}`);
    assert.ok(result.drags.some(d => d.includes('15%')));
    assert.ok(result.drags.some(d => d.includes('8 vacantes abiertas')));
  });

  it('caps severely below-minimum declared rates, deducts moderately below, and ignores undeclared budgets', () => {
    const common = {
      title: 'Senior AI Product Design & Agentic Workflow Design Lead',
      description: 'Lead AI product design and Figma design system.',
      activeQueries: userActiveQueries,
      clientCountry: 'United States',
      clientTotalSpend: 211236,
      clientRating: 4.99,
      clientFeedbackCount: 56,
      clientHireRate: 67,
      clientOpenJobsCount: 5,
      clientActiveContractsCount: 33,
      clientTotalHiresCount: 129,
      isPaymentVerified: true,
      paymentVerificationKnown: true,
      proposalsCount: 4,
      postedDate: new Date(),
      minHourlyRate: 125,
      minBudgetFixed: 5000,
    };

    const severeHourly = fitCalculator.calculate({
      ...common,
      budgetType: 'HOURLY',
      hourlyMin: 10,
      hourlyMax: 30,
    });
    assert.equal(severeHourly.isCapped, true);
    assert.ok(severeHourly.overallScore <= 35);
    assert.ok(severeHourly.capReason?.includes('RATE_BELOW_MIN'));

    const moderateHourly = fitCalculator.calculate({
      ...common,
      budgetType: 'HOURLY',
      hourlyMin: 60,
      hourlyMax: 85,
    });
    assert.equal(moderateHourly.isCapped, false);
    assert.equal(moderateHourly.overallScore, 85);
    assert.ok(moderateHourly.drags.some(d => d.includes('$85/h') && d.includes('$125/h')));

    const undeclared = fitCalculator.calculate({
      ...common,
      budgetType: 'HOURLY',
      hourlyMin: null,
      hourlyMax: null,
    });
    assert.equal(undeclared.isCapped, false);
    assert.equal(undeclared.overallScore, 100);
  });
});
