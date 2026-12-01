import sharp from 'sharp';
import { normalizeDesignFile } from '../lib/design-file-storage';
import { designFileKey, uploadPrivateDesignFile, presignPrivateDesignFile, deletePrivateDesignFile } from '../lib/material-image-storage';
const tenant = '10000000-0000-4000-8000-000000000001';
const project = '20000000-0000-4000-8000-000000000001';
const revision = '30000000-0000-4000-8000-000000000001';
const blob = '40000000-0000-4000-8000-000000000001';
describe('private design binary and R2 boundary', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; jest.restoreAllMocks(); });
  it('decodes real images, strips metadata, and emits a safe WebP name', async () => {
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'red' } }).png().toBuffer();
    const normalized = await normalizeDesignFile(png, '../unsafe image.png', 'image/png');
    expect(normalized.filename).toBe('unsafe-image.webp');
    expect((await sharp(normalized.buffer).metadata()).format).toBe('webp');
  });
  it.each([
    ['fake.pdf', 'text/html', '<html>'], ['fake.dwg', '', 'not DWG'], ['fake.dxf', '', 'not DXF'],
    ['fake.doc', '', '<html>'], ['fake.docx', '', 'PK malformed'], ['fake.zip', '', 'PK malformed'],
    ['active.svg', 'image/svg+xml', '<svg/>'], ['page.html', 'text/html', '<html/>'], ['unknown.cad', '', 'unknown'],
  ])('rejects unsupported/spoofed bytes for %s', async (name, mime, bytes) => {
    await expect(normalizeDesignFile(Buffer.from(bytes), name, mime)).rejects.toMatchObject({ status: 415 });
  });
  it.each([['file.pdf', '%PDF-1.7\n%%EOF', 'application/pdf'], ['file.dwg', 'AC1027realbinary', 'application/acad'], ['file.dxf', '0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nEOF', 'application/dxf']])('preserves signature-validated documents as attachments: %s', async (name, bytes, type) => {
    expect((await normalizeDesignFile(Buffer.from(bytes), name, '')).contentType).toBe(type);
  });
  it('rejects oversized input before decoding', async () => {
    await expect(normalizeDesignFile(Buffer.alloc(4 * 1024 * 1024 + 1), 'big.pdf', 'application/pdf')).rejects.toMatchObject({ status: 413 });
  });
  it('restricts design keys and refuses traversal or material namespace reuse', async () => {
    const fetcher = jest.spyOn(global, 'fetch');
    expect(() => designFileKey('../tenant', project, revision, blob, 'pdf')).toThrow();
    expect(() => presignPrivateDesignFile(`interior/material-images/${tenant}/${project}/${revision}/${blob}.webp`, 'file.webp')).toThrow();
    expect(() => presignPrivateDesignFile(designFileKey(tenant, project, revision, blob, 'pdf'), 'bad\r\nname.pdf')).toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('fails closed with missing private config without public fallback', async () => {
    process.env.R2_PRIVATE_BUCKET_NAME = '';
    const key = designFileKey(tenant, project, revision, blob, 'pdf');
    const fetcher = jest.spyOn(global, 'fetch');
    await expect(uploadPrivateDesignFile(key, Buffer.from('%PDF-1.7'), 'application/pdf')).rejects.toMatchObject({ status: 503 });
    expect(() => presignPrivateDesignFile(key, 'file.pdf')).toThrow('R2_PRIVATE_STORAGE_NOT_CONFIGURED');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('signs only private short-lived GETs and forces doc attachment and octet-stream', async () => {
    Object.assign(process.env, { R2_ACCOUNT_ID: 'a'.repeat(32), R2_PRIVATE_BUCKET_NAME: 'bella-design-private', R2_PRIVATE_ACCESS_KEY_ID: 'private-access', R2_PRIVATE_SECRET_ACCESS_KEY: 'private-secret' });
    const key = designFileKey(tenant, project, revision, blob, 'pdf');
    const fetcher = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    await uploadPrivateDesignFile(key, Buffer.from('%PDF-1.7'), 'application/pdf');
    const url = new URL(presignPrivateDesignFile(key, 'file.pdf'));
    expect(url.pathname).toBe(`/bella-design-private/${key}`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('60');
    expect(url.searchParams.get('response-content-disposition')).toBe('attachment; filename="file.pdf"');
    expect(url.searchParams.get('response-content-type')).toBe('application/octet-stream');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[a-f0-9]{64}$/);
    await deletePrivateDesignFile(key);
    expect(fetcher.mock.calls.map(call => call[1]?.method)).toEqual(['PUT','DELETE']);
    expect((fetcher.mock.calls[0][1]?.headers as Record<string,string>)['content-type']).toBe('application/pdf');
    fetcher.mockResolvedValue(new Response('sensitive upstream error', { status: 403 }));
    await expect(uploadPrivateDesignFile(key, Buffer.from('real'), 'application/pdf')).rejects.toThrow('R2_IMAGE_REQUEST_FAILED');
  });
});
