export type PortableDocType = 'technical_proposal' | 'ats_cv' | 'ats_letter';

export interface BrandKit {
  primaryColor: string;
  accentColor: string;
  fontFamily: string;
  logoUrl?: string;
  headerText?: string;
  footerText?: string;
}

export interface DocumentSectionConfig {
  id: string;
  title: string;
  enabled: boolean;
  order: number;
  required?: boolean;
  aiHint?: string;
}

export interface ResolvedDocumentTemplate {
  docType: PortableDocType;
  brandKit: BrandKit;
  sections: DocumentSectionConfig[];
}

export const DEFAULT_BRAND_KIT: BrandKit = {
  primaryColor: '#0F172A',
  accentColor: '#06B6D4',
  fontFamily: 'Inter, Arial, sans-serif',
  headerText: '',
  footerText: '',
};

const DEFAULT_SECTIONS: Record<PortableDocType, DocumentSectionConfig[]> = {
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
};

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

function sanitizeHexColor(value: unknown, fallback: string): string {
  return typeof value === 'string' && HEX_COLOR_RE.test(value.trim()) ? value.trim() : fallback;
}

export function resolveDocumentTemplate(
  brandKitOverrides: Partial<BrandKit> | null | undefined,
  templateOverrides: Record<string, Partial<DocumentSectionConfig>[]> | null | undefined,
  docType: PortableDocType,
): ResolvedDocumentTemplate {
  const defaultList = DEFAULT_SECTIONS[docType];
  if (!defaultList) {
    throw new Error(`Unsupported document type: ${String(docType)}`);
  }

  const customList = Array.isArray(templateOverrides?.[docType]) ? templateOverrides[docType] : [];
  const byId = new Map(customList.filter((c) => c?.id).map((c) => [c.id!, c]));

  const sections = defaultList
    .map((base, idx) => {
      const ov = byId.get(base.id);
      return {
        ...base,
        title: typeof ov?.title === 'string' && ov.title.trim() ? ov.title.trim() : base.title,
        enabled: typeof ov?.enabled === 'boolean' ? ov.enabled : base.enabled,
        order: typeof ov?.order === 'number' && Number.isFinite(ov.order) ? ov.order : base.order,
        _idx: idx,
      };
    })
    .sort((a, b) => a.order - b.order || a._idx - b._idx)
    .map(({ _idx, ...section }) => section);

  const bk = brandKitOverrides || {};
  return {
    docType,
    brandKit: {
      ...DEFAULT_BRAND_KIT,
      ...bk,
      primaryColor: sanitizeHexColor(bk.primaryColor, DEFAULT_BRAND_KIT.primaryColor),
      accentColor: sanitizeHexColor(bk.accentColor, DEFAULT_BRAND_KIT.accentColor),
      fontFamily: typeof bk.fontFamily === 'string' && bk.fontFamily.trim()
        ? bk.fontFamily.trim()
        : DEFAULT_BRAND_KIT.fontFamily,
    },
    sections,
  };
}
