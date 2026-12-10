import {
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  Packer,
  PageNumber,
  Paragraph,
  TextRun,
} from 'docx';
import { ResolvedDocumentTemplate } from './document-template';

export interface PortableDocumentContent {
  title: string;
  subtitle?: string;
  sections: Record<string, string | string[]>;
}

function stripHash(hex: string): string {
  return hex.replace(/^#/, '').toUpperCase();
}

function primaryFontName(fontFamily: string): string {
  return (fontFamily || 'Inter').split(',')[0].replace(/['"]/g, '').trim() || 'Inter';
}

export async function renderDocx(
  content: PortableDocumentContent,
  template: ResolvedDocumentTemplate,
): Promise<Buffer> {
  const { brandKit, sections } = template;
  const primaryHex = stripHash(brandKit.primaryColor);
  const accentHex = stripHash(brandKit.accentColor);
  const fontName = primaryFontName(brandKit.fontFamily);

  const children: Paragraph[] = [
    new Paragraph({
      heading: HeadingLevel.TITLE,
      spacing: { after: 120 },
      border: {
        bottom: { color: primaryHex, size: 12, style: BorderStyle.SINGLE, space: 6 },
      },
      children: [
        new TextRun({ text: content.title, bold: true, color: primaryHex, font: fontName, size: 32 }),
      ],
    }),
  ];

  if (content.subtitle) {
    children.push(
      new Paragraph({
        spacing: { after: 220 },
        children: [
          new TextRun({ text: content.subtitle, color: '475569', font: fontName, size: 20 }),
        ],
      }),
    );
  }

  for (const sec of sections) {
    if (!sec.enabled) continue;
    const raw = content.sections[sec.id];
    const lines = Array.isArray(raw) ? raw : String(raw || '').split(/\r?\n/);
    const nonEmpty = lines.map((l) => l.trim()).filter(Boolean);
    if (nonEmpty.length === 0) continue;

    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 200, after: 80 },
        border: {
          bottom: { color: accentHex, size: 6, style: BorderStyle.SINGLE, space: 3 },
        },
        children: [
          new TextRun({ text: sec.title, bold: true, color: primaryHex, font: fontName, size: 22 }),
        ],
      }),
    );

    for (const line of nonEmpty) {
      children.push(
        new Paragraph({
          spacing: { after: 100 },
          children: [
            new TextRun({ text: line, color: '1E293B', font: fontName, size: 20 }),
          ],
        }),
      );
    }
  }

  const doc = new Document({
    sections: [
      {
        headers: brandKit.headerText
          ? {
              default: new Header({
                children: [
                  new Paragraph({
                    children: [new TextRun({ text: brandKit.headerText, color: '64748B', font: fontName, size: 16 })],
                  }),
                ],
              }),
            }
          : undefined,
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                children: [
                  new TextRun({
                    text: `${brandKit.footerText || ''}   Page `,
                    color: '64748B',
                    font: fontName,
                    size: 16,
                  }),
                  new TextRun({ children: [PageNumber.CURRENT], color: '64748B', font: fontName, size: 16 }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}
