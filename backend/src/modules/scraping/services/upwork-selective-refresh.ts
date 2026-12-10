export interface RefreshCandidateRecord {
  id: string;
  externalUpworkId: string;
  status: string;
  fitTier: string;
  overallScore?: number | null;
  proposalsCount?: number | null;
  postedAt?: Date | string | null;
  postedAtKnown?: boolean;
  rawApifyPayload?: Record<string, any> | null;
  [key: string]: any;
}

export interface SelectRefreshCandidatesOptions {
  now?: Date;
  excludeExternalIds?: Set<string>;
  maxCandidates?: number;
  maxPostedAgeHours?: number;
  minSinceLastObservedHours?: number;
}

function parseObservedMs(rawPayload: Record<string, any> | null | undefined): number {
  const rawObs = rawPayload?._lastObservedAt;
  if (typeof rawObs !== 'string' || !rawObs.trim()) return 0;
  const parsed = Date.parse(rawObs);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Selecciona hasta N vacantes Upwork vigentes (<=48h, HIGH/MEDIUM, no descartadas) prioritarias por estancamiento y decisión. */
export function selectUpworkRefreshCandidates<T extends RefreshCandidateRecord>(
  candidates: T[],
  options: SelectRefreshCandidatesOptions = {},
): T[] {
  const nowMs = (options.now ?? new Date()).getTime();
  const maxPostedMs = (options.maxPostedAgeHours ?? 48) * 3600_000;
  const minObsMs = (options.minSinceLastObservedHours ?? 3) * 3600_000;
  const limit = Math.min(10, Math.max(0, options.maxCandidates ?? 10));
  const exclude = options.excludeExternalIds ?? new Set<string>();

  return (candidates || [])
    .filter((job) => {
      const ext = String(job.externalUpworkId || '');
      if (!/^\d{18,19}$/.test(ext) || exclude.has(ext)) return false;
      if (job.status !== 'NEEDS_REVIEW' && job.status !== 'APPROVED') return false;
      if (job.fitTier !== 'HIGH' && job.fitTier !== 'MEDIUM') return false;
      if (!job.postedAt || job.postedAtKnown === false) return false;
      const postedMs = new Date(job.postedAt).getTime();
      if (!Number.isFinite(postedMs) || nowMs - postedMs > maxPostedMs) return false;
      const obsMs = parseObservedMs(job.rawApifyPayload);
      return !(obsMs > 0 && obsMs <= nowMs && nowMs - obsMs < minObsMs);
    })
    .sort((a, b) => {
      const aObs = parseObservedMs(a.rawApifyPayload);
      const bObs = parseObservedMs(b.rawApifyPayload);
      if (aObs !== bObs) return aObs - bObs;
      return Number(b.overallScore || 0) - Number(a.overallScore || 0);
    })
    .slice(0, limit);
}

/** Empareja ítems devueltos por Apify solo contra candidatas solicitadas, ignorando duplicados o IDs ajenos. */
export function matchRefreshItemsToCandidates<T extends RefreshCandidateRecord>(
  candidates: T[],
  rawItems: Array<Record<string, any>>,
): Array<{ candidate: T; rawItem: Record<string, any> }> {
  const byId = new Map((candidates || []).map(c => [String(c.externalUpworkId), c]));
  const seen = new Set<string>();
  const matched: Array<{ candidate: T; rawItem: Record<string, any> }> = [];
  for (const rawItem of rawItems || []) {
    const extId = String(rawItem?.upwork_job_id || rawItem?.id || '').trim();
    const candidate = byId.get(extId);
    if (!candidate || seen.has(extId)) continue;
    seen.add(extId);
    matched.push({ candidate, rawItem });
  }
  return matched;
}

/** Construye la actualización segura de una vacante tras el refresco por ID, preservando datos previos ante "not found" o datos restringidos. */
export function buildRefreshMergeOutcome(
  existing: Record<string, any>,
  rawItem: Record<string, any> | null | undefined,
  options: { observedAtIso?: string; normalized?: Record<string, any> } = {},
) {
  const observedAtIso = options.observedAtIso ?? new Date().toISOString();
  const typeLower = String(rawItem?.type || '').trim().toLowerCase();
  const hasTitle = Boolean(String(rawItem?.title || rawItem?.job_title || '').trim());
  const hasDesc = Boolean(String(rawItem?.job_detail || rawItem?.description || '').trim());

  if (!rawItem || typeLower === 'not found' || (!hasTitle && !hasDesc)) {
    return {
      kind: 'UNAVAILABLE' as const,
      isUnavailableListing: true,
      jobUpdateData: {
        rawApifyPayload: {
          ...(existing?.rawApifyPayload || {}),
          _listingUnavailable: true,
          _lastObservedAt: observedAtIso,
          _refreshCheckType: rawItem?.type || 'blank_shell',
        },
      },
    };
  }

  const n = options.normalized;
  const keepProposals = !n?.proposalsCountKnown && Boolean(existing?.proposalsCountKnown);
  const keepPostedAt = !n?.postedAtKnown && Boolean(existing?.postedAtKnown);
  const keepPayment = !n?.paymentVerificationKnown && Boolean(existing?.paymentVerificationKnown);

  return {
    kind: 'OBSERVED' as const,
    isUnavailableListing: false,
    jobUpdateData: {
      ...(n ? {
        title: n.title,
        description: n.description,
        budgetType: n.budgetType,
        budgetFixed: n.budgetFixed,
        hourlyMin: n.hourlyMin,
        hourlyMax: n.hourlyMax,
        clientCountry: n.clientCountry,
        clientRating: n.clientRating,
        clientTotalSpend: n.clientTotalSpend,
        proposalsCount: keepProposals ? existing.proposalsCount : (n.proposalsCount ?? 0),
        proposalsCountKnown: keepProposals ? true : Boolean(n.proposalsCountKnown),
        isPaymentVerified: keepPayment ? Boolean(existing.isPaymentVerified) : Boolean(n.isPaymentVerified),
        paymentVerificationKnown: keepPayment ? true : Boolean(n.paymentVerificationKnown),
        postedAt: keepPostedAt ? existing.postedAt : (n.postedAt || existing.postedAt || new Date()),
        postedAtKnown: keepPostedAt ? true : Boolean(n.postedAtKnown),
      } : {}),
      rawApifyPayload: {
        ...(existing?.rawApifyPayload || {}),
        ...rawItem,
        _platform: existing?.rawApifyPayload?._platform || 'UPWORK',
        applyUrl: existing?.rawApifyPayload?.applyUrl || n?.jobUrl || rawItem?.link,
        _listingUnavailable: false,
        _lastObservedAt: observedAtIso,
      },
    },
  };
}

/** Extrae el ID numérico de 18-19 dígitos de una URL de vacante de Upwork (~02...). */
export function extractUpworkNumericJobIdFromUrl(url: string): string | null {
  try {
    const parsed = new URL(String(url || '').trim());
    if (parsed.hostname !== 'upwork.com' && !parsed.hostname.endsWith('.upwork.com')) return null;
    const match = parsed.pathname.match(/~0?2(\d{18,19})(?:\/|$)/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}
