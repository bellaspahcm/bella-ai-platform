import sharp from 'sharp';
import { deleteMaterialImage, isMaterialImageKey, materialImageKey, normalizeMaterialImage, readMaterialImage, uploadMaterialImage } from '../lib/material-image-storage';

const TENANT = '11111111-1111-4111-8111-111111111111';
const PROJECT = '22222222-2222-4222-8222-222222222222';
const MATERIAL = '33333333-3333-4333-8333-333333333333';

describe('material image binary and R2 boundary', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; jest.restoreAllMocks(); });

  it('decodes a real PNG and emits WebP without carrying the input metadata', async () => {
    const png = await sharp({ create: { width: 20, height: 12, channels: 3, background: '#f8aa00' } }).png().toBuffer();
    const normalized = await normalizeMaterialImage(png, 'image/png');
    const metadata = await sharp(normalized).metadata();
    expect(metadata.format).toBe('webp');
    expect(metadata.width).toBe(20);
    expect(metadata.exif).toBeUndefined();
  });

  it('rejects spoofed MIME, SVG, malformed binary, and oversized files', async () => {
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'red' } }).png().toBuffer();
    await expect(normalizeMaterialImage(png, 'image/jpeg')).rejects.toMatchObject({ status: 415 });
    await expect(normalizeMaterialImage(Buffer.from('<svg/>'), 'image/svg+xml')).rejects.toMatchObject({ status: 415 });
    await expect(normalizeMaterialImage(Buffer.from('not a png'), 'image/png')).rejects.toMatchObject({ status: 415 });
    await expect(normalizeMaterialImage(Buffer.alloc(4 * 1024 * 1024 + 1), 'image/png')).rejects.toMatchObject({ status: 413 });
  });

  it('keys cannot cross tenant, project or material boundaries or contain traversal', () => {
    const key = materialImageKey(TENANT, PROJECT, MATERIAL);
    expect(isMaterialImageKey(key, TENANT, PROJECT, MATERIAL)).toBe(true);
    expect(isMaterialImageKey(key, PROJECT, PROJECT, MATERIAL)).toBe(false);
    expect(isMaterialImageKey(key, TENANT, MATERIAL, MATERIAL)).toBe(false);
    expect(isMaterialImageKey(`${key}/../x`, TENANT, PROJECT, MATERIAL)).toBe(false);
    expect(() => materialImageKey('../tenant', PROJECT, MATERIAL)).toThrow();
  });

  it('fails closed without a separate private bucket and never calls public CDN', async () => {
    process.env.R2_PRIVATE_BUCKET_NAME = '';
    const fetcher = jest.spyOn(global, 'fetch');
    await expect(readMaterialImage(materialImageKey(TENANT, PROJECT, MATERIAL))).rejects.toMatchObject({ status: 503 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('signs private upload/read/delete with the scoped credentials and exposes no raw upstream errors', async () => {
    Object.assign(process.env, { R2_ACCOUNT_ID: 'a'.repeat(32), R2_PRIVATE_BUCKET_NAME: 'bella-materials-private', R2_PRIVATE_ACCESS_KEY_ID: 'private-access', R2_PRIVATE_SECRET_ACCESS_KEY: 'private-secret' });
    const fetcher = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    const key = materialImageKey(TENANT, PROJECT, MATERIAL);
    await uploadMaterialImage(key, Buffer.from('normalized'));
    await readMaterialImage(key);
    await deleteMaterialImage(key);
    expect(fetcher.mock.calls.map(call => call[1]?.method)).toEqual(['PUT', 'GET', 'DELETE']);
    for (const [url, options] of fetcher.mock.calls) {
      expect(String(url)).toContain(`.r2.cloudflarestorage.com/bella-materials-private/${key}`);
      expect(options?.cache).toBe('no-store');
      expect((options?.headers as Record<string, string>).Authorization).toContain('Credential=private-access/');
    }
    fetcher.mockResolvedValue(new Response('sensitive upstream body', { status: 403 }));
    await expect(readMaterialImage(key)).rejects.toThrow('R2_IMAGE_REQUEST_FAILED');
  });
});
