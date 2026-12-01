import crypto from 'node:crypto';
import { MaterialImageError, MATERIAL_IMAGE_MAX_BYTES, normalizeMaterialImage, designFileKey, uploadPrivateDesignFile } from './material-image-storage';
export const DESIGN_FILE_MAX_BYTES = MATERIAL_IMAGE_MAX_BYTES;
export const DESIGN_FILE_BODY_MAX_BYTES = DESIGN_FILE_MAX_BYTES + 64 * 1024;
export const DESIGN_FILE_HEADERS = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Cookie, Authorization' };
export const DESIGN_FILENAME = /^[a-z0-9-]{1,80}\.(webp|pdf|dwg|dxf|doc|docx|zip)$/;

export async function limitedDesignBody(stream: ReadableStream<Uint8Array> | null): Promise<Buffer> {
  if (!stream) throw new MaterialImageError('DESIGN_FILE_REQUIRED', 400);
  const reader = stream.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const next = await reader.read(); if (next.done) break;
      size += next.value.byteLength;
      if (size > DESIGN_FILE_BODY_MAX_BYTES) { await reader.cancel(); throw new MaterialImageError('DESIGN_FILE_TOO_LARGE', 413); }
      chunks.push(next.value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks);
}
function zipEntries(buffer: Buffer): string[] {
  // Validate the central directory without extracting files or expanding a ZIP bomb.
  let end = -1;
  for (let offset = buffer.length - 22; offset >= Math.max(0, buffer.length - 65557); offset--) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) { end = offset; break; }
  }
  if (end < 0 || end + 22 + buffer.readUInt16LE(end + 20) !== buffer.length || buffer.readUInt16LE(end + 4) !== 0 || buffer.readUInt16LE(end + 6) !== 0 || buffer.readUInt16LE(end + 8) !== buffer.readUInt16LE(end + 10)) throw new Error('INVALID_ZIP');
  const count = buffer.readUInt16LE(end + 10); let cursor = buffer.readUInt32LE(end + 16); let expanded = 0;
  if (count < 1 || count > 500 || cursor >= end) throw new Error('INVALID_ZIP');
  const names: string[] = [];
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > end || buffer.readUInt32LE(cursor) !== 0x02014b50 || (buffer.readUInt16LE(cursor + 8) & 1)) throw new Error('INVALID_ZIP');
    expanded += buffer.readUInt32LE(cursor + 24);
    const length = buffer.readUInt16LE(cursor + 28);
    const next = cursor + 46 + length + buffer.readUInt16LE(cursor + 30) + buffer.readUInt16LE(cursor + 32);
    if (next > end || expanded > 100 * 1024 * 1024) throw new Error('INVALID_ZIP');
    const name = buffer.subarray(cursor + 46, cursor + 46 + length).toString('utf8');
    if (name.includes('..') || name.startsWith('/') || name.includes('\\') || /[\x00-\x1f]/.test(name) || /\.(html?|svg|js|exe|com|bat|cmd)$/i.test(name) || /vbaProject\.bin$/i.test(name)) throw new Error('UNSAFE_ZIP');
    names.push(name); cursor = next;
  }
  if (cursor !== end) throw new Error('INVALID_ZIP');
  return names;
}

export async function normalizeDesignFile(buffer: Buffer, originalName: string, mime: string): Promise<{ buffer: Buffer; extension: string; contentType: string; filename: string }> {
  if (!buffer.length || buffer.length > DESIGN_FILE_MAX_BYTES) throw new MaterialImageError('DESIGN_FILE_TOO_LARGE', 413);
  const extension = originalName.split('.').pop()?.toLowerCase() ?? '';
  const slug = originalName.replace(/\.[^.]+$/, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'design-file';
  if (['jpg','jpeg','png','webp'].includes(extension)) {
    const normalized = await normalizeMaterialImage(buffer, mime);
    return { buffer: normalized, extension: 'webp', contentType: 'image/webp', filename: `${slug}.webp` };
  }
  try {
    const head = buffer.subarray(0, 256).toString('ascii');
    const types: Record<string, string> = { pdf: 'application/pdf', dwg: 'application/acad', dxf: 'application/dxf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', zip: 'application/zip' };
    if (!types[extension]) throw new Error('UNSUPPORTED');
    if (extension === 'pdf' && !/^%PDF-1\.[0-9]|^%PDF-2\.0/.test(head)) throw new Error('INVALID_PDF');
    if (extension === 'dwg' && !/^AC10\d{2}/.test(head)) throw new Error('INVALID_DWG');
    if (extension === 'dxf' && !/^AutoCAD Binary DXF\r\n/.test(head) && !/^\s*0\s+SECTION\s+2\s+(HEADER|ENTITIES|TABLES|BLOCKS)/.test(head)) throw new Error('INVALID_DXF');
    if (extension === 'doc' && !buffer.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'))) throw new Error('INVALID_DOC');
    if (extension === 'zip' || extension === 'docx') {
      if (buffer.readUInt32LE(0) !== 0x04034b50) throw new Error('INVALID_ZIP');
      const entries = zipEntries(buffer);
      if (extension === 'docx' && (!entries.includes('[Content_Types].xml') || !entries.includes('word/document.xml'))) throw new Error('INVALID_DOCX');
    }
    return { buffer, extension, contentType: types[extension], filename: `${slug}.${extension}` };
  } catch { throw new MaterialImageError('DESIGN_FILE_CONTENT_INVALID', 415); }
}
export function designFileReference(projectId: string, revisionId: string, blobId: string, filename: string): string {
  if (!DESIGN_FILENAME.test(filename)) throw new MaterialImageError('INVALID_DESIGN_FILENAME', 400);
  return `/api/interior/design/files/${blobId}/${filename}?projectId=${projectId}&revisionId=${revisionId}`;
}
export async function storeDesignFile(tenantId: string, projectId: string, revisionId: string, file: File) {
  const normalized = await normalizeDesignFile(Buffer.from(await file.arrayBuffer()), file.name, file.type);
  const blobId = crypto.randomUUID();
  const key = designFileKey(tenantId, projectId, revisionId, blobId, normalized.extension);
  await uploadPrivateDesignFile(key, normalized.buffer, normalized.contentType);
  return { url: designFileReference(projectId, revisionId, blobId, normalized.filename), fileSize: `${normalized.buffer.length} bytes`, size: normalized.buffer.length, contentType: normalized.contentType };
}
