import crypto from 'node:crypto';
import sharp from 'sharp';

export const MATERIAL_IMAGE_MAX_BYTES = 4 * 1024 * 1024;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const KEY_PATTERN = new RegExp(`^interior/material-images/${UUID}/${UUID}/${UUID}/${UUID}\\.webp$`);

export class MaterialImageError extends Error {
  constructor(public readonly code: string, public readonly status: number) { super(code); }
}

export function materialImageKey(tenantId: string, projectId: string, materialId: string): string {
  const key = `interior/material-images/${tenantId}/${projectId}/${materialId}/${crypto.randomUUID()}.webp`;
  if (!KEY_PATTERN.test(key)) throw new MaterialImageError('INVALID_IMAGE_SCOPE', 400);
  return key;
}

export function isMaterialImageKey(key: string, tenantId: string, projectId: string, materialId: string): boolean {
  return KEY_PATTERN.test(key) && key.startsWith(`interior/material-images/${tenantId}/${projectId}/${materialId}/`);
}

/** Decode and re-encode to strip metadata and reject MIME spoofing, SVG and image bombs. */
export async function normalizeMaterialImage(buffer: Buffer, mime: string): Promise<Buffer> {
  if (!buffer.length || buffer.length > MATERIAL_IMAGE_MAX_BYTES) throw new MaterialImageError('IMAGE_SIZE_INVALID', 413);
  const expected = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' }[mime];
  if (!expected) throw new MaterialImageError('IMAGE_FORMAT_INVALID', 415);
  try {
    const image = sharp(buffer, { limitInputPixels: 25_000_000, failOn: 'warning' });
    const metadata = await image.metadata();
    if (metadata.format !== expected || (metadata.pages ?? 1) !== 1) throw new Error('INVALID_FORMAT');
    const normalized = await image.rotate().resize({ width: 2560, height: 2560, fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
    if (normalized.length > MATERIAL_IMAGE_MAX_BYTES) throw new MaterialImageError('IMAGE_SIZE_INVALID', 413);
    return normalized;
  } catch (error) {
    if (error instanceof MaterialImageError) throw error;
    throw new MaterialImageError('IMAGE_CONTENT_INVALID', 415);
  }
}

/** Product-local private R2 access. No CDN URL or public-bucket fallback. */
async function privateR2Request(method: 'GET' | 'PUT' | 'DELETE', key: string, buffer?: Buffer): Promise<Response> {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  if (Boolean(process.env.R2_PRIVATE_ACCESS_KEY_ID?.trim()) !== Boolean(process.env.R2_PRIVATE_SECRET_ACCESS_KEY?.trim())) throw new MaterialImageError('R2_PRIVATE_STORAGE_NOT_CONFIGURED', 503);
  const accessKeyId = process.env.R2_PRIVATE_ACCESS_KEY_ID?.trim() || process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_PRIVATE_SECRET_ACCESS_KEY?.trim() || process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.R2_PRIVATE_BUCKET_NAME?.trim();
  if (!accountId || !/^[a-f0-9]{32}$/i.test(accountId) || !accessKeyId || !secretAccessKey
    || !bucket || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)
    || bucket === (process.env.R2_BUCKET_NAME?.trim() || 'bella-production')) {
    throw new MaterialImageError('R2_PRIVATE_STORAGE_NOT_CONFIGURED', 503);
  }
  if (!KEY_PATTERN.test(key)) throw new MaterialImageError('INVALID_IMAGE_KEY', 400);
  const hash = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest('hex');
  const hmac = (secret: string | Buffer, data: string) => crypto.createHmac('sha256', secret).update(data).digest();
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const uri = `/${bucket}/${key}`;
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const payloadHash = hash(buffer ?? '');
  const headers: Record<string, string> = {
    'cache-control': 'private, no-store',
    ...(method === 'PUT' ? { 'content-type': 'image/webp' } : {}),
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  const names = Object.keys(headers).sort();
  const signedHeaders = names.join(';');
  const canonical = `${method}\n${uri}\n\n${names.map(name => `${name}:${headers[name]}\n`).join('')}\n${signedHeaders}\n${payloadHash}`;
  const scope = `${date}/auto/s3/aws4_request`;
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, date), 'auto'), 's3'), 'aws4_request');
  const signature = crypto.createHmac('sha256', signingKey).update(`AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${hash(canonical)}`).digest('hex');
  headers.Authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  try {
    const response = await fetch(`https://${host}${uri}`, {
      method, headers, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30_000),
      ...(buffer ? { body: new Uint8Array(buffer) } : {}),
    });
    if (!response.ok) throw new MaterialImageError(response.status === 404 ? 'IMAGE_NOT_FOUND' : 'R2_IMAGE_REQUEST_FAILED', response.status === 404 ? 404 : 502);
    return response;
  } catch (error) {
    if (error instanceof MaterialImageError) throw error;
    throw new MaterialImageError('R2_IMAGE_REQUEST_FAILED', 502);
  }
}

export async function uploadMaterialImage(key: string, buffer: Buffer): Promise<void> { await privateR2Request('PUT', key, buffer); }
export async function deleteMaterialImage(key: string): Promise<void> { await privateR2Request('DELETE', key); }
export async function readMaterialImage(key: string): Promise<Response> { return privateR2Request('GET', key); }
