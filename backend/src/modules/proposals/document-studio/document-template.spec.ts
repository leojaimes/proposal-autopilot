import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { resolveDocumentTemplate } from './document-template';

describe('Document Studio Portable Contract (Story 1)', () => {
  it('resolveDocumentTemplate_returns_default_brandKit_and_sections_for_each_docType_when_no_overrides_exist', () => {
    const technical = resolveDocumentTemplate(undefined, undefined, 'technical_proposal');
    const atsCv = resolveDocumentTemplate(null, null, 'ats_cv');
    const atsLetter = resolveDocumentTemplate(null, null, 'ats_letter');

    assert.equal(technical.docType, 'technical_proposal');
    assert.ok(technical.brandKit.primaryColor.startsWith('#'));
    assert.ok(technical.brandKit.fontFamily.length > 0);
    assert.ok(technical.sections.length >= 3);
    assert.ok(technical.sections.every((s) => s.enabled === true));

    assert.equal(atsCv.docType, 'ats_cv');
    assert.ok(atsCv.sections.some((s) => s.id === 'summary'));
    assert.ok(atsCv.sections.some((s) => s.id === 'experience'));

    assert.equal(atsLetter.docType, 'ats_letter');
    assert.ok(atsLetter.sections.some((s) => s.id === 'paragraphs'));
  });

  it('resolveDocumentTemplate_merges_profile_brandKit_and_preserves_custom_section_order_visibility_and_titles', () => {
    const resolved = resolveDocumentTemplate(
      { primaryColor: '#7C3AED', footerText: 'Armando Russi · UX Studio' },
      {
        ats_cv: [
          { id: 'experience', order: 1 },
          { id: 'summary', title: 'Executive UX Profile', order: 2 },
          { id: 'languages', enabled: false },
        ],
      },
      'ats_cv',
    );

    assert.equal(resolved.brandKit.primaryColor, '#7C3AED');
    assert.equal(resolved.brandKit.accentColor, '#06B6D4');
    assert.equal(resolved.brandKit.footerText, 'Armando Russi · UX Studio');
    assert.equal(resolved.sections[0].id, 'experience');
    assert.equal(resolved.sections[1].id, 'summary');
    assert.equal(resolved.sections[1].title, 'Executive UX Profile');
    assert.equal(resolved.sections.find((s) => s.id === 'languages')?.enabled, false);
    assert.equal(resolved.sections.find((s) => s.id === 'skills_technical')?.enabled, true);
  });

  it('resolveDocumentTemplate_rejects_unknown_docType_and_ignores_invalid_brand_colors', () => {
    assert.throws(
      () => resolveDocumentTemplate(null, null, 'unknown_doc' as any),
      /Unsupported document type/i,
    );

    const sanitized = resolveDocumentTemplate(
      { primaryColor: 'red; position:fixed', accentColor: '#12ZZ99', fontFamily: '   ' },
      null,
      'technical_proposal',
    );

    assert.equal(sanitized.brandKit.primaryColor, '#0F172A');
    assert.equal(sanitized.brandKit.accentColor, '#06B6D4');
    assert.equal(sanitized.brandKit.fontFamily, 'Inter, Arial, sans-serif');
  });
});
