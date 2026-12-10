import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { TechnicalProposalPdfService } from './technical-proposal-pdf.service';
import { resolveDocumentTemplate } from './document-studio/document-template';

describe('TechnicalProposalPdfService - BrandKit & Sections (Story 2)', () => {
  const service = new TechnicalProposalPdfService();

  it('buildHtmlTemplate_applies_brandKit_primaryColor_accentColor_fontFamily_and_footerText', () => {
    const resolved = resolveDocumentTemplate(
      {
        primaryColor: '#7C3AED',
        accentColor: '#10B981',
        fontFamily: 'Georgia, serif',
        footerText: 'Armando Russi · AI-Native UX Studio',
      },
      {
        technical_proposal: [
          { id: 'roadmap_milestones', enabled: false },
          { id: 'executive_summary', title: 'Resumen Ejecutivo UX' },
        ],
      },
      'technical_proposal',
    );

    const html = service.buildHtmlTemplate({
      jobTitle: 'Product Designer for B2B SaaS',
      contactName: 'Jane Doe',
      coverLetter35Words: 'Short pitch.',
      technicalProposalBody: '## Proposed Architecture\nDetails here.',
      mermaidDiagramCode: 'flowchart TD\n  A-->B',
      resolvedTemplate: resolved,
    } as any);

    assert.ok(html.includes('#7C3AED'), 'HTML should apply brandKit primaryColor');
    assert.ok(html.includes('#10B981'), 'HTML should apply brandKit accentColor');
    assert.ok(html.includes('Georgia, serif'), 'HTML should apply brandKit fontFamily');
    assert.ok(html.includes('Armando Russi · AI-Native UX Studio'), 'HTML should render custom footerText');
    assert.ok(html.includes('Resumen Ejecutivo UX'), 'HTML should use custom section title');
    assert.ok(!html.includes('class="roadmap-section"'), 'HTML should omit disabled roadmap_milestones section');
  });
});
