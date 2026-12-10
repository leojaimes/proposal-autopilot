import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

export interface R2KeyParams {
  project?: string;
  tenantId: string;
  jobId: string;
  profileId: string;
  docType: string;
  version: number;
  lang: 'en' | 'es';
  ext: 'pdf' | 'docx';
}

export function buildR2DocumentKey(params: R2KeyParams): string {
  const project = (params.project || 'proposal-autopilot').replace(/^\/+|\/+$/g, '');
  return `${project}/tenants/${params.tenantId}/jobs/${params.jobId}/${params.profileId}/${params.docType}/v${params.version}_${params.lang}.${params.ext}`;
}

export class R2DocumentStorage {
  private readonly client: S3Client | null;
  private readonly bucket: string;

  constructor(
    config: {
      endpoint?: string;
      accessKeyId?: string;
      secretAccessKey?: string;
      bucketName?: string;
    } = {},
  ) {
    const endpoint = config.endpoint || process.env.R2_ENDPOINT || '';
    const accessKeyId = config.accessKeyId || process.env.R2_ACCESS_KEY_ID || '';
    const secretAccessKey = config.secretAccessKey || process.env.R2_SECRET_ACCESS_KEY || '';
    this.bucket = config.bucketName || process.env.R2_BUCKET_NAME || '';

    this.client =
      endpoint && accessKeyId && secretAccessKey && this.bucket
        ? new S3Client({
            region: 'auto',
            endpoint,
            credentials: { accessKeyId, secretAccessKey },
          })
        : null;
  }

  public isConfigured(): boolean {
    return Boolean(this.client && this.bucket);
  }

  public async putBuffer(key: string, body: Buffer, contentType: string): Promise<void> {
    if (!this.client) return;
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }),
    );
  }

  public async getBuffer(key: string): Promise<Buffer | null> {
    if (!this.client) return null;
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      const bytes = await res.Body?.transformToByteArray();
      return bytes ? Buffer.from(bytes) : null;
    } catch {
      return null;
    }
  }
}
