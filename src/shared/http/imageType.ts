/** The image formats we take, recognised from the file's first bytes (phones don't always send a correct type). */
export type ImageType = 'jpeg' | 'png' | 'webp' | 'gif' | 'heic';

export function detectImageType(buffer: Buffer | Uint8Array): ImageType | null {
  const b = Buffer.from(buffer.buffer, buffer.byteOffset, Math.min(buffer.byteLength, 32));
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.length >= 6 && (b.toString('latin1', 0, 6) === 'GIF87a' || b.toString('latin1', 0, 6) === 'GIF89a')) return 'gif';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  // HEIC/HEIF (iPhone and some Android cameras): an ISO box "ftyp" followed by a HEIF brand.
  if (b.length >= 12 && b.toString('latin1', 4, 8) === 'ftyp') {
    const brand = b.toString('latin1', 8, 12);
    if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'avif'].includes(brand)) return 'heic';
  }
  return null;
}

export function isPdf(buffer: Buffer | Uint8Array): boolean {
  return Buffer.from(buffer.buffer, buffer.byteOffset, Math.min(buffer.byteLength, 5)).toString('latin1') === '%PDF-';
}
