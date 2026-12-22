import { APP_CONFIG } from '../../shared/config.js';

export type DetectedImageType = 'image/jpeg' | 'image/png' | 'image/webp';

/** Validate image magic bytes (never trust client Content-Type or filename extension). */
export function detectImageType(buf: Buffer): DetectedImageType | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Strip EXIF/APP1-APP15/COM metadata segments from JPEG (removes GPS location, camera, timestamps).
 * Keeps APP0 (JFIF) and all image scan data intact.
 */
export function stripJpegMetadata(buf: Buffer): Buffer {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return buf;
  const chunks: Buffer[] = [buf.subarray(0, 2)]; // SOI
  let i = 2;
  while (i < buf.length - 1) {
    if (buf[i] !== 0xff) break;
    const marker = buf[i + 1];
    // SOS (Start of Scan): copy remainder directly
    if (marker === 0xda) {
      chunks.push(buf.subarray(i));
      return Buffer.concat(chunks);
    }
    // Standalone markers (RST0-RST7, EOI, TEM)
    if (marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      chunks.push(buf.subarray(i, i + 2));
      i += 2;
      continue;
    }
    if (i + 4 > buf.length) break;
    const segLen = buf.readUInt16BE(i + 2);
    if (segLen < 2 || i + 2 + segLen > buf.length) break;
    // Strip APP1..APP15 (0xE1..0xEF includes EXIF/GPS/XMP/IPTC) and COM (0xFE)
    const shouldStrip = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!shouldStrip) {
      chunks.push(buf.subarray(i, i + 2 + segLen));
    }
    i += 2 + segLen;
  }
  return Buffer.concat(chunks);
}

/** Strip PNG metadata chunks (eXIf, tEXt, zTXt, iTXt, tIME). */
export function stripPngMetadata(buf: Buffer): Buffer {
  if (buf.length < 8) return buf;
  const stripTypes = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);
  const chunks: Buffer[] = [buf.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= buf.length) {
    const length = buf.readUInt32BE(i);
    const type = buf.subarray(i + 4, i + 8).toString('ascii');
    const total = 12 + length;
    if (i + total > buf.length) break;
    if (!stripTypes.has(type)) {
      chunks.push(buf.subarray(i, i + total));
    }
    i += total;
    if (type === 'IEND') break;
  }
  return Buffer.concat(chunks);
}

/** Strip WebP EXIF/XMP chunks and update RIFF header size. */
export function stripWebpMetadata(buf: Buffer): Buffer {
  if (buf.length < 12) return buf;
  const stripTypes = new Set(['EXIF', 'XMP ']);
  const parts: Buffer[] = [Buffer.from('WEBP')];
  let i = 12;
  while (i + 8 <= buf.length) {
    const type = buf.subarray(i, i + 4).toString('ascii');
    const size = buf.readUInt32LE(i + 4);
    const padded = size + (size % 2);
    const total = 8 + padded;
    if (i + total > buf.length) break;
    if (!stripTypes.has(type)) {
      parts.push(buf.subarray(i, i + total));
    }
    i += total;
  }
  const body = Buffer.concat(parts);
  const header = Buffer.alloc(8);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

export function sanitizeUploadedImage(buf: Buffer): { buffer: Buffer; mime: DetectedImageType; ext: string } {
  if (buf.length === 0) throw new Error('Empty image upload');
  if (buf.length > APP_CONFIG.maxPhotoBytes) {
    throw new Error(`Image exceeds maximum allowed size (${APP_CONFIG.maxPhotoBytes / 1024 / 1024} MB)`);
  }
  const mime = detectImageType(buf);
  if (!mime) {
    throw new Error('Unsupported file format. Only JPEG, PNG, and WebP images are allowed.');
  }
  if (mime === 'image/jpeg') return { buffer: stripJpegMetadata(buf), mime, ext: 'jpg' };
  if (mime === 'image/png') return { buffer: stripPngMetadata(buf), mime, ext: 'png' };
  return { buffer: stripWebpMetadata(buf), mime, ext: 'webp' };
}
