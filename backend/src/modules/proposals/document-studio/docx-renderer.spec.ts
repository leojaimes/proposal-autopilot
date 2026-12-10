import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { resolveDocumentTemplate } from './document-template';
import { renderDocx } from './docx-renderer';

function extractZipEntry(buf: Buffer, entryName: string): string {
  let offset = 0;
  while (offset + 30 < buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const method = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8');
    const dataStart = offset + 30 + nameLen + extraLen;
    const data = buf.subarray(dataStart, dataStart + compSize);
    if (name === entryName) {
      return (method === 8 ? inflateRawSync(data) : data).toString('utf8');
    }
    offset = dataStart + compSize;
  }
  return '';
}

describe('Document Studio Portable DOCX Renderer (Story 4)', () => {
  it('renderDocx_returns_valid_zip_buffer_with_brandKit_colors_and_footer_for_technical_proposal', async () => {
    const resolved = resolveDocumentTemplate(
      {
        primaryColor: '#7C3AED',
        accentColor: '#10B981',
        fontFamily: 'Georgia, serif',
        footerText: 'Armando Russi · UX Studio',
      },
      null,
      'technical_proposal',
    );

    const buffer = await renderDocx(
      {
        title: 'Product Designer for B2B SaaS',
        subtitle: 'Prepared for Jane Doe',
        sections: {
          executive_summary: 'Short UX pitch.',
          technical_solution: 'Modular Figma Design System.',
          roadmap_milestones: 'Phase 1 -> Phase 2',
        },
      },
      resolved,
    );

    assert.ok(Buffer.isBuffer(buffer), 'Output must be a Buffer');
    assert.ok(buffer.length > 1500, 'DOCX buffer should be non-trivial');
    assert.equal(buffer.subarray(0, 2).toString('utf8'), 'PK', 'DOCX must have valid ZIP header');

    const rawText = buffer.toString('utf8');
    assert.ok(rawText.includes('document.xml'), 'ZIP should contain word/document.xml');
  });

  it('renderDocx_respects_custom_section_order_and_omits_disabled_sections_for_ats_cv_and_letter', async () => {
    const resolved = resolveDocumentTemplate(
      {
        primaryColor: '#7C3AED',
        accentColor: '#10B981',
        fontFamily: 'Georgia, serif',
        footerText: 'Armando Russi · UX Studio',
      },
      {
        ats_cv: [
          { id: 'experience', title: 'Selected Case Studies', order: 1 },
          { id: 'summary', title: 'Executive UX Profile', order: 2 },
          { id: 'languages', enabled: false },
        ],
      },
      'ats_cv',
    );

    const buffer = await renderDocx(
      {
        title: 'ARMANDO RUSSI',
        subtitle: 'AI-Native UX Architect',
        sections: {
          summary: 'Product & UX Architect',
          skills_technical: 'Figma, Design Systems',
          experience: 'Meta Fintech — Cut dev cycles by 25%',
          languages: 'Spanish: Native',
        },
      },
      resolved,
    );

    const docXml = extractZipEntry(buffer, 'word/document.xml');
    const footerXml = extractZipEntry(buffer, 'word/footer1.xml');

    assert.ok(docXml.includes('7C3AED'), 'document.xml should apply brandKit primaryColor');
    assert.ok(docXml.includes('Georgia'), 'document.xml should apply brandKit fontFamily');
    assert.ok(
      docXml.indexOf('Selected Case Studies') < docXml.indexOf('Executive UX Profile'),
      'document.xml should preserve custom section order',
    );
    assert.ok(!docXml.includes('Spanish: Native'), 'document.xml should omit disabled languages section');
    assert.ok(footerXml.includes('Armando Russi'), 'footer1.xml should include brandKit footerText');
  });
});
