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

function privateR2Config() {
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
  return { accountId, accessKeyId, secretAccessKey, bucket };
}

const DESIGN_EXTENSIONS = 'webp|pdf|dwg|dxf|doc|docx|zip';
const DESIGN_KEY_PATTERN = new RegExp(`^interior/design-files/${UUID}/${UUID}/${UUID}/${UUID}\\.(${DESIGN_EXTENSIONS})$`);

/** Private transport only accepts one of the two closed Product namespaces. */
async function privateR2Request(method: 'GET' | 'PUT' | 'DELETE', key: string, buffer?: Buffer, designContentType?: string): Promise<Response> {
  const { accountId, accessKeyId, secretAccessKey, bucket } = privateR2Config();
  if (designContentType ? !DESIGN_KEY_PATTERN.test(key) : !KEY_PATTERN.test(key)) throw new MaterialImageError('INVALID_IMAGE_KEY', 400);
  const hash = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest('hex');
  const hmac = (secret: string | Buffer, data: string) => crypto.createHmac('sha256', secret).update(data).digest();
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const uri = `/${bucket}/${key}`;
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const payloadHash = hash(buffer ?? '');
  const headers: Record<string, string> = {
    'cache-control': 'private, no-store',
    ...(method === 'PUT' ? { 'content-type': designContentType ?? 'image/webp' } : {}),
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


export function designFileKey(tenantId: string, projectId: string, revisionId: string, blobId: string, extension: string): string {
  const key = `interior/design-files/${tenantId}/${projectId}/${revisionId}/${blobId}.${extension}`;
  if (!DESIGN_KEY_PATTERN.test(key)) throw new MaterialImageError('INVALID_DESIGN_FILE_SCOPE', 400);
  return key;
}
export async function uploadPrivateDesignFile(key: string, buffer: Buffer, contentType: string): Promise<void> {
  if (!DESIGN_KEY_PATTERN.test(key) || !['image/webp','application/pdf','application/acad','application/dxf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/zip'].includes(contentType)) throw new MaterialImageError('INVALID_DESIGN_FILE_KEY', 400);
  await privateR2Request('PUT', key, buffer, contentType);
}
export async function deletePrivateDesignFile(key: string): Promise<void> {
  if (!DESIGN_KEY_PATTERN.test(key)) throw new MaterialImageError('INVALID_DESIGN_FILE_KEY', 400);
  await privateR2Request('DELETE', key, undefined, 'application/octet-stream');
}

/** Signed GET expires after 60 seconds; only stable authenticated app references are persisted. */
export function presignPrivateDesignFile(key: string, filename: string): string {
  if (!DESIGN_KEY_PATTERN.test(key) || !/^[a-z0-9-]{1,80}\.(webp|pdf|dwg|dxf|doc|docx|zip)$/.test(filename) || !key.endsWith(`.${filename.split('.').pop()}`)) throw new MaterialImageError('INVALID_DESIGN_FILE_KEY', 400);
  const { accountId, accessKeyId, secretAccessKey, bucket } = privateR2Config();
  const hmac = (secret: string | Buffer, value: string) => crypto.createHmac('sha256', secret).update(value).digest();
  const hash = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
  const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const scope = `${date}/auto/s3/aws4_request`;
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const uri = `/${bucket}/${key}`;
  const inline = filename.endsWith('.webp');
  const query = Object.entries({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate, 'X-Amz-Expires': '60', 'X-Amz-SignedHeaders': 'host',
    'response-content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${filename}"`,
    'response-content-type': inline ? 'image/webp' : 'application/octet-stream',
    'response-cache-control': 'private, no-store',
  }).map(([name, value]) => [encode(name), encode(value)]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([name, value]) => `${name}=${value}`).join('&');
  const canonical = `GET\n${uri}\n${query}\nhost:${host}\n\nhost\nUNSIGNED-PAYLOAD`;
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, date), 'auto'), 's3'), 'aws4_request');
  const signature = crypto.createHmac('sha256', signingKey).update(`AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${hash(canonical)}`).digest('hex');
  return `https://${host}${uri}?${query}&X-Amz-Signature=${signature}`;
}
