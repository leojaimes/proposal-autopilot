import { Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service';
import { buildR2DocumentKey, R2DocumentStorage } from './document-studio/r2-document-storage';

@Injectable()
export class DocumentVersionService {
  private readonly storage: R2DocumentStorage;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() storage?: R2DocumentStorage,
  ) {
    this.storage = storage || new R2DocumentStorage();
  }

  public async saveVersion(input: {
    tenantId: string;
    jobPostId: string;
    positioningProfileId: string;
    docType: string;
    lang: 'en' | 'es';
    title: string;
    sections: Record<string, unknown>;
    pdfBuffer?: Buffer;
  }) {
    const latest = await (this.prisma as any).documentVersion.findFirst({
      where: {
        tenantId: input.tenantId,
        jobPostId: input.jobPostId,
        positioningProfileId: input.positioningProfileId,
        docType: input.docType,
        lang: input.lang,
      },
      orderBy: { version: 'desc' },
      select: { version: true },
    });

    const nextVersion = (latest?.version || 0) + 1;
    let r2PdfKey: string | null = null;

    if (input.pdfBuffer && this.storage.isConfigured()) {
      r2PdfKey = buildR2DocumentKey({
        tenantId: input.tenantId,
        jobId: input.jobPostId,
        profileId: input.positioningProfileId,
        docType: input.docType,
        version: nextVersion,
        lang: input.lang,
        ext: 'pdf',
      });
      await this.storage.putBuffer(r2PdfKey, input.pdfBuffer, 'application/pdf');
    }

    return (this.prisma as any).documentVersion.create({
      data: {
        tenantId: input.tenantId,
        jobPostId: input.jobPostId,
        positioningProfileId: input.positioningProfileId,
        docType: input.docType,
        version: nextVersion,
        lang: input.lang,
        title: input.title,
        sectionsJson: input.sections,
        r2PdfKey,
      },
    });
  }

  public async listVersions(
    tenantId: string,
    jobPostId: string,
    positioningProfileId: string,
    docType: string,
    lang: 'en' | 'es',
  ) {
    return (this.prisma as any).documentVersion.findMany({
      where: { tenantId, jobPostId, positioningProfileId, docType, lang },
      orderBy: { version: 'desc' },
    });
  }

  public async getCachedPdf(
    tenantId: string,
    jobPostId: string,
    positioningProfileId: string,
    docType: string,
    lang: 'en' | 'es',
    version?: number,
  ): Promise<{ record: any; buffer: Buffer } | null> {
    const record = await (this.prisma as any).documentVersion.findFirst({
      where: {
        tenantId,
        jobPostId,
        positioningProfileId,
        docType,
        lang,
        ...(version ? { version } : {}),
      },
      orderBy: { version: 'desc' },
    });
    if (!record?.r2PdfKey || !this.storage.isConfigured()) return null;
    const buffer = await this.storage.getBuffer(record.r2PdfKey);
    return buffer ? { record, buffer } : null;
  }

  public async getOrBackfillVersionPdf(input: {
    tenantId: string;
    jobPostId: string;
    positioningProfileId: string;
    docType: string;
    lang: 'en' | 'es';
    version: number;
    renderFallback: () => Promise<Buffer>;
  }): Promise<{ record: any; buffer: Buffer; cacheStatus: 'HIT' | 'MISS' } | null> {
    const record = await (this.prisma as any).documentVersion.findFirst({
      where: {
        tenantId: input.tenantId,
        jobPostId: input.jobPostId,
        positioningProfileId: input.positioningProfileId,
        docType: input.docType,
        lang: input.lang,
        version: input.version,
      },
    });
    if (!record) return null;

    if (record.r2PdfKey && this.storage.isConfigured()) {
      const cached = await this.storage.getBuffer(record.r2PdfKey);
      if (cached) {
        return { record, buffer: cached, cacheStatus: 'HIT' };
      }
    }

    const buffer = await input.renderFallback();
    if (this.storage.isConfigured()) {
      const key =
        record.r2PdfKey ||
        buildR2DocumentKey({
          tenantId: input.tenantId,
          jobId: input.jobPostId,
          profileId: input.positioningProfileId,
          docType: input.docType,
          version: input.version,
          lang: input.lang,
          ext: 'pdf',
        });
      await this.storage.putBuffer(key, buffer, 'application/pdf');
      await (this.prisma as any).documentVersion.update({
        where: { id: record.id },
        data: { r2PdfKey: key },
      });
      record.r2PdfKey = key;
    }

    return { record, buffer, cacheStatus: 'MISS' };
  }
}
